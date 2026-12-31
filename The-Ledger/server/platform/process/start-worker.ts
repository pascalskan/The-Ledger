import type { Logger } from "pino";
import {
  loadWorkerConfig,
  hardenEnvironment,
  scrubOwnerVariables,
  type Env,
  type LoadOptions,
  type WorkerConfig,
} from "../config";
import { createRuntimePool, type DbPool } from "../db/client";
import { installDefaultRunner } from "../db/default-runner";
import type { UnitOfWorkRunner } from "../db/unit-of-work";
import { ConfigError } from "../errors/config-error";
import { createOutboxWorker, newInstanceId, type OutboxWorker } from "../events/outbox-worker";
import { createLogger } from "../logging/logger";
import { installCrashHandlers, type RegisterCrashHandlers } from "./crash-handlers";
import { configuredEmailTransport } from "../email/configured-transport";
import type { EmailTransport } from "../email/transport";
import { buildRegistries, type Registries } from "../registry/build-registries";
import { RegistryError } from "../registry/registry-error";
import { createTaskLoop, type TaskLoop } from "../tasks/task-loop";
import type { ModuleRegistration } from "../registry/types";

// PS-03, Phase 0 spec §4.5: the worker process start-up sequence.
//
// `server/worker.ts` is a thin call to this function with the module registry (see
// start-api.ts for why the modules and `exit` are parameters). Order:
// 1. load the worker configuration (the worker has no frontend-only mode), then scrub the
//    owner's variables (RB2-02);
// 2. create the logger (service "worker") and the ledger_worker pool (no connection yet);
// 3. check the catalogues, wire the ports (human-only ports are not available to
//    subscribers) and build the subscriber registry; any registry error stops the worker with
//    one FATAL line before it claims an event;
// 4. create the outbox worker with an instance ID `<hostname>:<pid>:<8 random hex>` and the loop of
//    periodic tasks (Phase 6 §4.1), and start both;
// 5. on SIGINT or SIGTERM: stop both at once (finish the event and the task step in hand, start
//    nothing new), close the pool, exit 0. Only the task step has a bound; full graceful shutdown
//    with timeouts is Phase 9.

export interface StartWorkerOptions {
  readonly modules: readonly ModuleRegistration[];
  /** Default: what the configuration names (D-57), else no provider. Tests inject their own. */
  readonly emailTransport?: EmailTransport;
  readonly env?: Env;
  readonly loadOptions?: LoadOptions;
  readonly exit?: (code: number) => void;
  readonly logger?: Logger;
  /** Default: the process-wide `installDefaultRunner`. */
  readonly installRunner?: (runner: UnitOfWorkRunner) => void;
  /** Default: the real process events. Injectable so the handlers can be invoked in a test. */
  readonly registerCrashHandlers?: RegisterCrashHandlers;
  /** Default true: handle SIGINT and SIGTERM. */
  readonly handleSignals?: boolean;
  /** Default: `process.once` for SIGINT and SIGTERM. Injectable so the shutdown path can be tested in-process. */
  readonly registerShutdown?: (shutdown: () => void) => void;
  /** Default true: start both loops. Tests that drive `runOnce()` themselves pass false. */
  readonly startLoop?: boolean;
  /** Tests only: how long stop() waits for the task step in hand. */
  readonly taskStopTimeoutMs?: number;
}

export interface RunningWorker {
  readonly config: WorkerConfig;
  readonly registries: Registries;
  readonly worker: OutboxWorker;
  readonly tasks: TaskLoop;
  /** Stops the loops and closes the pool. */
  stop(): Promise<void>;
}

export async function startWorker(options: StartWorkerOptions): Promise<RunningWorker | undefined> {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const earlyLogger = options.logger ?? createLogger({ service: "worker" });

  let config: WorkerConfig;
  try {
    config = loadWorkerConfig(options.env, options.loadOptions);
  } catch (error) {
    if (error instanceof ConfigError) {
      earlyLogger.fatal({ variables: error.variables }, error.message);
      exit(1);
      return undefined;
    }
    throw error;
  }
  scrubOwnerVariables(options.env as Record<string, string | undefined> | undefined);
  hardenEnvironment(options.env as Record<string, string | undefined> | undefined);

  const logger = options.logger ?? createLogger({ service: "worker", level: config.logLevel });
  installCrashHandlers(logger, exit, options.registerCrashHandlers);
  for (const warning of config.warnings) logger.warn(warning);

  let pool: DbPool | undefined;
  try {
    pool = createRuntimePool({
      settings: config.database,
      logger,
      expectedRole: "ledger_worker",
      exitOnRefusal: config.nodeEnv === "production",
      // The outbox loop handles one event at a time and can use two (a subscriber's unit and a step
      // run beside it); the task loop holds one at a time (Phase 6 §4.1).
      max: 3,
    });
    const registries = buildRegistries({
      modules: options.modules,
      process: "worker",
      pool,
      logger,
      nodeEnv: config.nodeEnv,
      appOrigin: config.appOrigin,
      emailTransport: options.emailTransport ?? configuredEmailTransport(config, logger),
    });
    (options.installRunner ?? installDefaultRunner)(registries.runner);

    const worker = createOutboxWorker({
      pool,
      runner: registries.runner,
      subscribers: registries.subscribers,
      settings: config.outbox,
      logger,
      instanceId: newInstanceId(),
    });
    const tasks = createTaskLoop({
      tasks: registries.workerTasks,
      pool,
      runner: registries.runner,
      logger,
      ...(options.taskStopTimeoutMs === undefined ? {} : { stopTimeoutMs: options.taskStopTimeoutMs }),
    });
    if (options.startLoop !== false) {
      worker.start();
      tasks.start();
      logger.info(
        { instanceId: worker.instanceId, subscribers: registries.subscribers.size, tasks: registries.workerTasks.length },
        "worker started",
      );
    }

    const openPool = pool;
    const running: RunningWorker = {
      config,
      registries,
      worker,
      tasks,
      async stop() {
        // Both at once: neither loop starts new work while the other finishes.
        const [, { finished }] = await Promise.all([worker.stop(), tasks.stop()]);
        const closed = openPool.end();
        if (finished) await closed;
        // A task given up on may hold a connection for ever, which end() would wait for.
        else void closed.catch((error: unknown) => logger.error({ err: error }, "Could not close the pool"));
      },
    };
    if (options.handleSignals !== false) {
      const shutdown = () => {
        void running.stop().then(
          () => {
            logger.info({ instanceId: worker.instanceId }, "worker stopped");
            exit(0);
          },
          () => exit(1),
        );
      };
      (options.registerShutdown ?? ((handler) => {
        process.once("SIGINT", handler);
        process.once("SIGTERM", handler);
      }))(shutdown);
    }
    return running;
  } catch (error) {
    await pool?.end().catch(() => undefined);
    if (error instanceof RegistryError) logger.fatal({ err: error }, error.message);
    else logger.fatal({ err: error }, "Worker failed to start");
    exit(1);
    return undefined;
  }
}
