import pino, { type Logger } from "pino";
import { loadScriptConfig, type Env, type LoadOptions } from "../config";
import type { ExecutionContext } from "../context/execution-context";
import { createRuntimePool, type DbPool } from "../db/client";
import { installDefaultRunner } from "../db/default-runner";
import type { UnitOfWork, UnitOfWorkRunner } from "../db/unit-of-work";
import { createLogger } from "../logging/logger";
import { buildRegistries } from "../registry/build-registries";
import type { ModuleRegistration } from "../registry/types";

// PA-03, Phase 1 spec section 5.7: what an operator script (the tenant CLI) opens to do its work.
// It takes the registrations of the modules it serves and nothing else, so it can write only the
// audit entry types and events THOSE modules register. It connects as ledger_app, checked by the
// runtime role self-check, and reads only what loadScriptConfig reads.

export interface ScriptRuntime {
  /** Runs a unit of work bound to `module`, under this runtime's catalogues. */
  runInTransactionAs<T>(
    module: string,
    context: ExecutionContext,
    work: (uow: UnitOfWork) => Promise<T>,
  ): Promise<T>;
  /** The database role the units run as (verified on connection). */
  readonly dbRole: string;
  /** Writes to stderr, so a script's stdout carries only its result. */
  readonly logger: Logger;
  /** Ends the pool, so the process can exit. */
  close(): Promise<void>;
}

export interface OpenScriptRuntimeOptions {
  /** Default: `installDefaultRunner`, which installs once per process. For tests only. */
  readonly installRunner?: (runner: UnitOfWorkRunner) => void;
  /** Default: a logger on stderr at the configured level. For tests only. */
  readonly logger?: Logger;
  readonly loadOptions?: LoadOptions;
}

/**
 * Loads the configuration, builds and checks the registrations (the 'script' registry build: no
 * ports are wired and no factory is called), opens the ledger_app pool, proves the connection (so a
 * refused URL or role fails here, before anything is written) and installs the runner once. Throws
 * ConfigError, RegistryError or RuntimeRoleError; the pool is closed again on any failure.
 */
export async function openScriptRuntime(
  modules: readonly ModuleRegistration[],
  env: Env,
  options: OpenScriptRuntimeOptions = {},
): Promise<ScriptRuntime> {
  const config = loadScriptConfig(env, options.loadOptions);
  const logger =
    options.logger ??
    createLogger({ service: "script", level: config.logLevel, destination: pino.destination(2) });
  for (const warning of config.warnings) logger.warn(warning);

  let pool: DbPool | undefined;
  try {
    // A script does one thing at a time: one connection for the unit, one to spare.
    pool = createRuntimePool({ settings: config.database, logger, expectedRole: "ledger_app", max: 2 });
    const registries = buildRegistries({
      modules,
      process: "script",
      pool,
      logger,
      nodeEnv: config.nodeEnv,
    });
    await pool.withClient(async () => undefined);
    (options.installRunner ?? installDefaultRunner)(registries.runner);

    const openPool = pool;
    let closed: Promise<void> | undefined;
    return Object.freeze({
      runInTransactionAs: <T>(module: string, context: ExecutionContext, work: (uow: UnitOfWork) => Promise<T>) =>
        registries.runner.run(module, context, work),
      dbRole: openPool.role,
      logger,
      close: () => (closed ??= openPool.end()),
    });
  } catch (error) {
    await pool?.end().catch(() => undefined);
    throw error;
  }
}
