import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import type { Logger } from "pino";
import { createAuditWriter, type AuditWriter } from "../audit/audit-writer";
import { EMPTY_CATALOGUE, type TypeCatalogue } from "../audit/catalogue";
import {
  assertLiveContext,
  expireContext,
  type ExecutionContext,
} from "../context/execution-context";
import {
  AuditWriteFailedError,
  ForgedContextError,
  HumanActorRequiredError,
  NestedUnitOfWorkError,
  OutboxWriteFailedError,
  UnitOfWorkAbortedError,
  UnitOfWorkClosedError,
  UnitOfWorkIntegrityError,
} from "../errors/platform-errors";
import { createOutboxWriter, type OutboxWriter } from "../events/outbox-writer";
import { isUuid } from "../context/uuid";
import { markForClientDestruction, MAX_TIMEOUT_MS, noteDriverError, withTransaction, type DbPool } from "./client";
import { poisonUnit, type GuardedState, type UnitPoison, type UnitState } from "./unit-state";
import "./drizzle-compat";
import { assertNoTransactionControl } from "./statement-guard";

// PS-12, Phase 0 spec §4.4: the Unit of Work.
//
// `runInTransaction` opens ONE transaction (READ COMMITTED), sets `app.company_id`
// (transaction-local, for Phase 9's row level security), runs the work, and commits or
// rolls back. A failed audit or outbox write poisons the unit: it then cannot commit, even
// if the work caught the error and returned normally. A closed unit refuses all use. There
// is no nesting and no savepoint. Just before COMMIT one statement checks that the unit is
// still the same transaction, run by the same role, for the same company.

/**
 * The transaction handle passed to repositories: an ALLOWLISTED facade over Drizzle's
 * builders, not Drizzle's database object. It has no `transaction()` (that would be a
 * savepoint, R2-06), and no `$client`, `session`, `_` or `query`, which reach the raw connection.
 */
export type DbTransaction = Pick<
  NodePgDatabase<Record<string, never>>,
  | "select"
  | "selectDistinct"
  | "selectDistinctOn"
  | "insert"
  | "update"
  | "delete"
  | "execute"
  | "with"
  | "$with"
  | "$count"
  | "refreshMaterializedView"
> & {
  transaction(...args: unknown[]): Promise<never>;
};

export interface UnitOfWork {
  readonly context: ExecutionContext;
  /** Passed to repositories; never used by the Application Layer for SQL. */
  readonly tx: DbTransaction;
  /** The only way to write audit entries. */
  readonly audit: AuditWriter;
  /** The only way to write outbox events. */
  readonly events: OutboxWriter;
}

export interface UnitOfWorkRunnerOptions {
  /** The API's `ledger_app` pool or the worker's `ledger_worker` pool. */
  readonly pool: DbPool;
  readonly auditCatalogue?: TypeCatalogue;
  readonly eventCatalogue?: TypeCatalogue;
  /** Used to report an integrity failure at ERROR. */
  readonly logger?: Logger;
  /**
   * The lock timeout every unit of this runner carries unless the caller (a platform caller only)
   * passes its own (PA-07: the API process). Undefined: none, as in the worker.
   */
  readonly defaultLockTimeoutMs?: number;
}

export interface RunOptions {
  /** Subscriber contexts die when their unit closes (spec §4.1). */
  readonly expireContextWhenClosed?: boolean;
  /**
   * Platform callers only (PA-03, Phase 1 section 5.7): appended to the unit's opening statement as
   * set_config('lock_timeout' | 'statement_timeout', <ms>, true). A safe integer from 1 to 60 000
   * (0 is refused: PostgreSQL reads it as "no timeout"). Never on the module-facing
   * runInTransaction, which takes no options.
   */
  readonly lockTimeoutMs?: number;
  readonly statementTimeoutMs?: number;
}

export { MAX_TIMEOUT_MS };

/** The opening statement's extra columns for the given timeouts; throws before any connection if one is invalid. */
function timeoutColumns(options: RunOptions): string {
  let columns = "";
  for (const [setting, value] of [
    ["lock_timeout", options.lockTimeoutMs],
    ["statement_timeout", options.statementTimeoutMs],
  ] as const) {
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > MAX_TIMEOUT_MS) {
      throw new RangeError(`${setting} must be a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS}`);
    }
    // A validated safe integer, so it can be inlined into the simple query.
    columns += `, set_config('${setting}', '${String(value)}', true)`;
  }
  return columns;
}

export type RunInTransaction = <T>(
  context: ExecutionContext,
  work: (uow: UnitOfWork) => Promise<T>,
) => Promise<T>;

export interface UnitOfWorkRunner {
  /** Runs a unit bound to `module`. */
  run<T>(
    module: string,
    context: unknown,
    work: (uow: UnitOfWork) => Promise<T>,
    options?: RunOptions,
  ): Promise<T>;
  /** `runInTransaction` bound to one module's registration name (R3-10): what `ModuleDeps` carries. */
  forModule(module: string): RunInTransaction;
}

/** The unit active in the current async context, if any. */
const activeUnit = new AsyncLocalStorage<GuardedState>();

/** Views are mapped back to their shared state, for `adoptUnit`. */
const viewStates = new WeakMap<object, { state: UnitState; tx: DbTransaction }>();

/** The stand-in prototype of the guarded client: it is not a pg Client or Pool, and has no methods. */
class GuardedClient {}

/**
 * The client the unit's SQL runs on, seen through a proxy that exposes ONE thing: `query`.
 * After the unit closes, `query` throws UnitOfWorkClosedError, so a stale reference can never
 * run on a connection that has since been returned to the pool and given to someone else.
 * Everything else is hidden, however a module reaches the proxy (a query builder's private
 * `session`, for example): no `release` (which would hand the connection to another request
 * inside this transaction), no `end`, and no `password`, `connectionParameters` or
 * `connection`. The platform's own BEGIN, COMMIT and ROLLBACK use the raw client.
 */
function guardClient(client: pg.PoolClient, state: () => GuardedState): pg.PoolClient {
  const query = (...args: unknown[]) => {
    const unit = state();
    if (unit.closed) throw new UnitOfWorkClosedError();
    // THE statement check, once, for every route to the connection (tx.execute, a query builder, a
    // builder's private session): a refusal poisons the unit. A query config is copied once,
    // so what is checked is what is sent (a getter cannot answer differently the second time);
    // an object that brings its own `submit` (a pg Submittable) writes to the connection itself
    // and is refused, and so is a config whose text is not a string.
    const first = args[0];
    if (typeof first === "string") {
      refuseTransactionControl(unit, first);
    } else if (typeof first === "object" && first !== null) {
      if (typeof (first as { submit?: unknown }).submit === "function") {
        refuseUnit(unit, new UnitOfWorkIntegrityError("a query object with its own submit is not allowed inside a unit of work"));
      }
      const config = { ...(first as Record<string, unknown>) };
      if (typeof config.text !== "string") {
        refuseUnit(unit, new UnitOfWorkIntegrityError("a query without a text string is not allowed inside a unit of work"));
      }
      refuseTransactionControl(unit, config.text as string);
      args[0] = config;
    } else {
      refuseUnit(unit, new UnitOfWorkIntegrityError("a query must be a string or a config object"));
    }
    const result = (client.query as (...a: unknown[]) => unknown)(...args);
    // Remember which errors the driver raised, so the outbox worker can tell a real database
    // failure inside a subscriber's callback from an error the subscriber made up.
    if (typeof (result as { then?: unknown } | null)?.then === "function") {
      return (result as Promise<unknown>).then(undefined, (error: unknown) => {
        noteDriverError(error);
        throw error;
      });
    }
    return result;
  };
  return new Proxy(client, {
    // `constructor` is what Drizzle reads to tell a client from a config object.
    get: (_target, property) => (property === "query" ? query : property === "constructor" ? GuardedClient : undefined),
    has: () => false,
    ownKeys: () => [],
    getOwnPropertyDescriptor: () => undefined,
    getPrototypeOf: () => GuardedClient.prototype,
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
  });
}

/** Poisons the unit, so that even a swallowed refusal cannot commit, and throws. */
function refuseUnit(unit: GuardedState, error: UnitOfWorkIntegrityError): never {
  poisonUnit(unit, "integrity", error);
  throw error;
}

/** Refuses transaction-control SQL (see statement-guard.ts). */
function refuseTransactionControl(unit: GuardedState, text: string): void {
  try {
    assertNoTransactionControl(text);
  } catch (error) {
    if (error instanceof UnitOfWorkIntegrityError) refuseUnit(unit, error);
    throw error;
  }
}

export { assertNoTransactionControl };

const ALLOWED_TX_MEMBERS = [
  "select",
  "selectDistinct",
  "selectDistinctOn",
  "insert",
  "update",
  "delete",
  "execute",
  "with",
  "$with",
  "$count",
  "refreshMaterializedView",
] as const;

function createTransactionHandle(state: GuardedState): DbTransaction {
  const database = drizzle(state.client) as unknown as Record<string, (...args: unknown[]) => unknown>;
  const facade: Record<string, unknown> = {};
  // Every statement, execute included, is checked once, in the guarded client that all of them
  // pass through (guardClient), which also poisons the unit on a refusal.
  for (const member of ALLOWED_TX_MEMBERS) {
    facade[member] = (...args: unknown[]) => {
      if (state.closed) throw new UnitOfWorkClosedError();
      return database[member]!(...args);
    };
  }
  // Drizzle's transaction() issues a savepoint when called inside a transaction.
  facade.transaction = async () => {
    throw new NestedUnitOfWorkError();
  };
  return Object.freeze(facade) as unknown as DbTransaction;
}

function createView(state: UnitState, module: string, tx: DbTransaction): UnitOfWork {
  const view: UnitOfWork = Object.freeze({
    context: state.context,
    tx,
    audit: createAuditWriter(state, module),
    events: createOutboxWriter(state, module),
  });
  viewStates.set(view, { state, tx });
  return view;
}

/**
 * Returns a view of the SAME unit (same transaction, context and poison state) bound to
 * another module (R3-10). A module's public function that writes, and is called with
 * another module's `uow`, calls `deps.adopt(uow)` first; without it, the callee's writes
 * are refused as another module's. The port wrapper adopts automatically (PS-16).
 */
export function adoptUnit(uow: UnitOfWork, module: string): UnitOfWork {
  const shared = viewStates.get(uow);
  if (shared === undefined) throw new ForgedContextError("The unit of work was not created by the platform");
  return createView(shared.state, module, shared.tx);
}

/** Platform-internal: the shared state of a unit, or undefined if `uow` was not created by the platform. */
export function unitStateOf(uow: UnitOfWork): UnitState | undefined {
  return viewStates.get(uow)?.state;
}

/** The error `runInTransaction` rejects with when the unit was poisoned but the work returned normally. */
function poisonError(poison: UnitPoison): Error {
  switch (poison.kind) {
    case "audit":
      return new AuditWriteFailedError("The unit of work was rolled back because an audit write failed", {
        cause: poison.cause,
      });
    case "outbox":
      return new OutboxWriteFailedError("The unit of work was rolled back because an event write failed", {
        cause: poison.cause,
      });
    case "human":
      return new HumanActorRequiredError("The unit of work was rolled back because a human-only call was refused", {
        cause: poison.cause,
      });
    case "forbidden":
      // The refusal itself, so that the answer stays 403.
      return poison.cause as Error;
    case "integrity":
      return poison.cause instanceof UnitOfWorkIntegrityError
        ? poison.cause
        : new UnitOfWorkIntegrityError("a statement changed the transaction", { cause: poison.cause });
  }
}

/**
 * One guarded transaction on `rawClient`, for a unit with a company and a unit without one: the
 * closing of the handle before COMMIT or ROLLBACK, the poisoned unit, the pre-COMMIT check and the
 * refusal of a COMMIT that rolled back.
 */
function guardedTransaction<T>(input: {
  readonly rawClient: pg.PoolClient;
  readonly state: GuardedState;
  /** The opening statement; its second result's first row is the transaction's start time. */
  readonly open: string;
  /** What `app.company_id` must be before COMMIT; null for a unit with no company (unset). */
  readonly companyId: string | null;
  readonly role: string;
  readonly logger: Logger | undefined;
  readonly module: string;
  readonly work: () => Promise<T>;
}): Promise<T> {
  const { rawClient, state, companyId, logger, module, work } = input;
  // The transaction identity captured by the opening statement, handed to the integrity check.
  const identity: { startedAt?: string | undefined } = {};
  return withTransaction(
    rawClient,
    async (opened) => {
      const startedAt = (opened as ReadonlyArray<pg.QueryResult<{ started: string }>>)[1]?.rows[0]?.started;
      let value: T;
      // Judged the moment the work settles, even if the call would have finished before COMMIT.
      let unsettled = 0;
      try {
        value = await activeUnit.run(state, work);
      } finally {
        // The unit ends the moment the work settles, on success AND on failure, BEFORE the
        // COMMIT or ROLLBACK is sent. Until then a late or un-awaited append, record or tx call
        // (a timer, a stray Promise.all) would pass every closed check during that round trip
        // and run in autocommit once the transaction ends - an audit row for rolled-back work.
        // The platform's own COMMIT and ROLLBACK go through rawClient, not the guarded client.
        unsettled = state.unsettled;
        state.closed = true;
      }
      if (state.poison !== undefined) throw poisonError(state.poison);
      if (unsettled > 0) throw new UnitOfWorkIntegrityError("a call of lockAndConfirm had not finished");
      identity.startedAt = startedAt;
      return value;
    },
    {
      open: input.open,
      // Pre-COMMIT integrity check (one statement): it is still the SAME transaction, run by the
      // pool role, for this company. A COMMIT, ROLLBACK, BEGIN, SET ROLE or set_config issued
      // through the unit by any route changes at least one of these.
      beforeCommit: async () => {
        let check: { rows: { started: string; role: string; company: string | null }[] };
        try {
          check = await rawClient.query(
            "SELECT transaction_timestamp()::text AS started, current_user::text AS role, current_setting('app.company_id', true) AS company",
          );
        } catch (error) {
          // 25P02: an earlier statement failed and the work caught the error. The transaction is
          // aborted and could only ever roll back; say so (the same as a COMMIT that reports ROLLBACK).
          if ((error as { code?: unknown }).code === "25P02") throw new UnitOfWorkAbortedError({ cause: error });
          throw error;
        }
        const seen = check.rows[0];
        const startedAt = identity.startedAt;
        const changed =
          seen === undefined || startedAt === undefined || seen.started !== startedAt
            ? "the transaction changed"
            : seen.role !== input.role
              ? "the database role changed"
              : (companyId === null ? (seen.company ?? "") !== "" : seen.company !== companyId)
                ? "the company setting changed"
                : undefined;
        if (changed !== undefined) {
          logger?.error({ condition: changed, module }, "Unit of work integrity check failed; the connection is destroyed");
          // Rolled back by withTransaction if the connection is still in a transaction; destroyed either way.
          throw markForClientDestruction(new UnitOfWorkIntegrityError(changed));
        }
      },
      // COMMIT of a transaction the database has already aborted reports ROLLBACK without
      // raising an error (an earlier failed statement was caught by the work).
      afterCommit: (result) => {
        if (result.command === "ROLLBACK") throw new UnitOfWorkAbortedError();
      },
    },
  ).finally(() => {
    state.closed = true;
  });
}

/**
 * A unit with NO company, for `deps.auth` alone (Phase 0 §4.11.3): no context, audit, events or
 * `adopt`, only the guarded `tx`. It cannot be opened inside a unit, nor a unit inside it.
 */
export async function runUnitWithoutCompany<T>(
  options: Pick<UnitOfWorkRunnerOptions, "pool" | "logger" | "defaultLockTimeoutMs">,
  work: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  const timeouts = timeoutColumns(
    options.defaultLockTimeoutMs === undefined ? {} : { lockTimeoutMs: options.defaultLockTimeoutMs },
  );
  const active = activeUnit.getStore();
  if (active !== undefined && !active.closed) throw new NestedUnitOfWorkError();

  return options.pool.withClient(async (rawClient) => {
    const state: GuardedState = { client: guardClient(rawClient, () => state), closed: false, poison: undefined, unsettled: 0 };
    return guardedTransaction({
      rawClient,
      state,
      open: `BEGIN ISOLATION LEVEL READ COMMITTED; SELECT transaction_timestamp()::text AS started${timeouts}`,
      companyId: null,
      role: options.pool.role,
      logger: options.logger,
      module: "platform",
      work: () => work(createTransactionHandle(state)),
    });
  });
}

export function createUnitOfWorkRunner(options: UnitOfWorkRunnerOptions): UnitOfWorkRunner {
  const { pool, logger } = options;
  const auditCatalogue = options.auditCatalogue ?? EMPTY_CATALOGUE;
  const eventCatalogue = options.eventCatalogue ?? EMPTY_CATALOGUE;

  async function run<T>(
    module: string,
    context: unknown,
    work: (uow: UnitOfWork) => Promise<T>,
    runOptions: RunOptions = {},
  ): Promise<T> {
    // Checks before the transaction opens: no SQL, and no connection, if any fails.
    assertLiveContext(context);
    if (!isUuid(context.companyId)) throw new ForgedContextError("The execution context's company ID is not a UUID");
    const lockTimeoutMs =
      runOptions.lockTimeoutMs === undefined ? options.defaultLockTimeoutMs : runOptions.lockTimeoutMs;
    const timeouts = timeoutColumns(
      lockTimeoutMs === undefined ? runOptions : { ...runOptions, lockTimeoutMs },
    );
    const active = activeUnit.getStore();
    if (active !== undefined && !active.closed) throw new NestedUnitOfWorkError();

    return pool.withClient(async (rawClient) => {
      const state: UnitState = {
        context,
        client: guardClient(rawClient, () => state),
        auditCatalogue,
        eventCatalogue,
        closed: false,
        poison: undefined,
        unsettled: 0,
      };
      // ONE simple-protocol round trip opens the transaction, sets the tenant and captures the
      // transaction identity for the pre-COMMIT check. The company ID is inlined (a simple
      // query takes no parameters) after the strict UUID check above, so it cannot carry SQL.
      // Lock and statement timeouts (Phase 1) join this same statement, after `started`, which is
      // read by position.
      return guardedTransaction({
        rawClient,
        state,
        open: `BEGIN ISOLATION LEVEL READ COMMITTED; SELECT set_config('app.company_id', '${context.companyId}', true), transaction_timestamp()::text AS started${timeouts}`,
        companyId: context.companyId,
        role: pool.role,
        logger,
        module,
        work: () => work(createView(state, module, createTransactionHandle(state))),
      }).finally(() => {
        if (runOptions.expireContextWhenClosed === true) expireContext(context);
      });
    });
  }

  return {
    run,
    forModule: (module) => (context, work) => run(module, context, work),
  };
}
