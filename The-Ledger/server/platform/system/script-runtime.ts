import type { Logger } from "pino";
import { loadScriptConfig, type Env, type LoadOptions } from "../config";
import { createExecutionContext, toCompanyId, type ExecutionContext } from "../context/execution-context";
import { brandScriptContext } from "../context/script-brand";
import { createRuntimePool, type DbPool } from "../db/client";
import { installDefaultRunner } from "../db/default-runner";
import { adoptUnit, type RunOptions, type UnitOfWork, type UnitOfWorkRunner } from "../db/unit-of-work";
import { buildRegistries } from "../registry/build-registries";
import { RegistryError } from "../registry/registry-error";
import type { ModuleRegistration } from "../registry/types";
import { createScriptLogger } from "./script-logger";

// PA-03, Phase 1 spec section 5.7: what an operator script (the tenant CLI) opens to do its work.
// It takes the registrations of the modules it serves and nothing else, so it can write only the
// audit entry types and events THOSE modules register. It connects as ledger_app, checked by the
// runtime role self-check, and reads only what loadScriptConfig reads.

/** Every script unit waits at most this long for a lock unless the caller says otherwise (never for ever). */
export const SCRIPT_LOCK_TIMEOUT_MS = 5000;

export type ScriptUnitOptions = Pick<RunOptions, "lockTimeoutMs" | "statementTimeoutMs">;

export interface ScriptRuntime {
  /** Runs a unit of work bound to `module`, under this runtime's catalogues. */
  runInTransactionAs<T>(
    module: string,
    context: ExecutionContext,
    work: (uow: UnitOfWork) => Promise<T>,
    options?: ScriptUnitOptions,
  ): Promise<T>;
  /**
   * A view of `uow` bound to `module`, as `deps.adopt` gives a module (PA2-08): same transaction,
   * same context. Only a module this runtime was opened with; anything else is a RegistryError.
   */
  adopt(uow: UnitOfWork, module: string): UnitOfWork;
  /**
   * A `system` context for this script (no human, no causation), marked as a script runtime's own
   * (`isScriptRuntimeContext`). Scripts use this, not `createSystemContext`.
   */
  createContext(companyId: string, component: string): ExecutionContext;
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
 * The registry's runner, with the script's default lock timeout on every unit. A caller's own
 * lockTimeoutMs raises or lowers it; it cannot switch it off (undefined keeps the default).
 */
function withScriptDefaults(runner: UnitOfWorkRunner): UnitOfWorkRunner {
  const run: UnitOfWorkRunner["run"] = (module, context, work, options) =>
    runner.run(module, context, work, { ...options, lockTimeoutMs: options?.lockTimeoutMs === undefined ? SCRIPT_LOCK_TIMEOUT_MS : options.lockTimeoutMs });
  return { run, forModule: (module) => (context, work) => run(module, context, work) };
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
  const logger = options.logger ?? createScriptLogger(config.logLevel);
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
    const runner = withScriptDefaults(registries.runner);
    (options.installRunner ?? installDefaultRunner)(runner);

    const openPool = pool;
    const opened = new Set(modules.map((module) => module.name));
    let closed: Promise<void> | undefined;
    return Object.freeze({
      runInTransactionAs: <T>(
        module: string,
        context: ExecutionContext,
        work: (uow: UnitOfWork) => Promise<T>,
        unitOptions?: ScriptUnitOptions,
      ) => runner.run(module, context, work, unitOptions),
      adopt: (uow: UnitOfWork, module: string) => {
        if (!opened.has(module)) throw new RegistryError(`The script runtime was not opened with the module "${module}"`);
        return adoptUnit(uow, module);
      },
      createContext: (companyId: string, component: string) =>
        brandScriptContext(
          createExecutionContext({ companyId: toCompanyId(companyId), actor: { kind: "system", component } }),
        ),
      dbRole: openPool.role,
      logger,
      close: () => (closed ??= openPool.end()),
    });
  } catch (error) {
    await pool?.end().catch(() => undefined);
    throw error;
  }
}
