import pg from "pg";
import type { Logger } from "pino";
import { isVitest, type PoolSettings } from "../config";
import { TestDatabaseGuardError } from "../config/test-database";
import { PoolBusyError } from "../errors/platform-errors";

// Phase 0 spec §3.5 (runtime role self-check, R2-10, R3-03, R3-12), §4.6 (RP-03).
//
// One pool per role, each built from an explicit settings object: `host`, `port`,
// `user`, `password`, `database`, `ssl` and `application_name` are all set, and
// `connectionString` is never used, so node-postgres never fills a field from PG*
// variables or ~/.pgpass.
//
// The pool itself is private. The only way to reach the database is `withClient(fn)`,
// which verifies each new pooled connection with ONE statement before `fn` runs
// (node-postgres does not await `pool.on('connect')` handlers, so a check attached
// there could run after the caller's first query). Modules have no pool at all.

/** The longest lock or statement timeout a unit may set (PA-03), and so the longest in use. */
export const MAX_TIMEOUT_MS = 60000;

/**
 * How long a runtime pool's client waits for the server's answer to one statement before it gives the
 * connection up as dead (a socket that fails silently otherwise waits for ever). One full wait for a
 * lock and then one full statement's run, each at the largest timeout the platform accepts, so that
 * the server's own timeouts answer first. pg starts this timer when `query()` is called, not when the
 * statement is sent: time queued behind another statement on the same client counts too.
 */
export const CLIENT_QUERY_TIMEOUT_MS = 2 * MAX_TIMEOUT_MS;

/** What node-postgres rejects a statement with when `query_timeout` passes. */
export const READ_TIMEOUT_MESSAGE = "Query read timeout";

/**
 * Clients given up after a read timeout. Their connection may still be busy, so they are destroyed
 * on release, never returned to the pool.
 */
const timedOut = new WeakMap<pg.PoolClient, Error>();

type Query = (...args: unknown[]) => unknown;

/**
 * Closes the socket the moment a statement times out: whatever is queued behind it (a ROLLBACK, the
 * pre-COMMIT check) then fails at once instead of waiting out a timeout of its own. Installed once,
 * on a new client.
 *
 * It covers the promise form and a trailing callback. A submittable, and a callback inside the config
 * object, are refused: nothing uses them (Drizzle sends a config object and awaits the promise). The
 * method underneath is looked up at each call, so that what replaces `pg.Client.prototype.query` is
 * still gone through.
 */
function destroyOnReadTimeout(client: pg.PoolClient): void {
  const noted = (error: unknown) => {
    if (!(error instanceof Error) || error.message !== READ_TIMEOUT_MESSAGE) return;
    timedOut.set(client, error);
    (client as unknown as { connection: { stream: { destroy(): void } } }).connection.stream.destroy();
  };
  (client as unknown as { query: Query }).query = (...args) => {
    const first = args[0] as { submit?: unknown; callback?: unknown } | null | undefined;
    if (typeof first?.submit === "function" || typeof first?.callback === "function") {
      throw new Error("A pooled client's query takes no submittable and no callback inside its config object");
    }
    const callback = args[args.length - 1];
    if (typeof callback === "function") {
      args[args.length - 1] = (error: unknown, result: unknown) => {
        noted(error);
        (callback as Query)(error, result);
      };
    }
    const result = (Object.getPrototypeOf(client) as { query: Query }).query.apply(client, args);
    if (!(result instanceof Promise)) return result;
    return result.then(undefined, (error: unknown) => {
      noted(error);
      throw error;
    });
  };
}

/**
 * An error carrying this symbol tells `withClient` to destroy the client instead of returning
 * it to the pool. The unit of work sets it when it cannot leave the connection in a known
 * state, for example when ROLLBACK itself fails.
 */
export const DESTROY_CLIENT = Symbol.for("ledger.destroyClient");

function shouldDestroy(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as Record<symbol, unknown>)[DESTROY_CLIENT] === true;
}

/** What the runtime role self-check refused, in words that name the failed condition. */
export type RoleCheckFailure =
  | "platform tables missing"
  | "unexpected role"
  | "is superuser"
  | "bypasses row security"
  | "owns platform schema"
  | "unexpected memberships"
  | "can backdate audit"
  | "can change audit"
  | "can rewrite envelope"
  | "can update outbox"
  | "unexpected database"
  | "not a test database";

/** The kinds of object whose ownership the self-check refuses. */
export type OwnedKind = "schema" | "relation" | "function" | "type";

/** Thrown by `withClient` when the self-check refuses a connection. No statement of the caller's ran. */
export class RuntimeRoleError extends Error {
  readonly condition: RoleCheckFailure;
  readonly role: string;
  /**
   * For "unexpected memberships": the roles the connecting role is a member of other than
   * ledger_runtime, sorted. Role names are not secrets; no URL or password is ever included.
   */
  readonly unexpectedRoles: readonly string[];
  /** For "owns platform schema": the kind of one object found. Never its name. */
  readonly ownedKind?: OwnedKind;

  constructor(
    condition: RoleCheckFailure,
    role: string,
    detail?: string,
    unexpectedRoles: readonly string[] = [],
    ownedKind?: OwnedKind,
  ) {
    const extra = unexpectedRoles.length > 0 ? ` - unexpected role${unexpectedRoles.length > 1 ? "s" : ""}: ${unexpectedRoles.join(", ")}` : "";
    super(`Database connection refused: ${condition} (role ${role})${extra}${detail ? `: ${detail}` : ""}`);
    this.name = "RuntimeRoleError";
    this.condition = condition;
    this.role = role;
    this.unexpectedRoles = [...unexpectedRoles].sort();
    this.ownedKind = ownedKind;
  }
}

/**
 * The one statement run as a new connection's first statement.
 *
 * `owned_kind` is set when the role, or a role it is a member of (ledger_runtime included), owns a
 * schema, relation, function, type or domain outside the system schemas (`pg_*`,
 * `information_schema`): an owner can drop the triggers that protect an object, replace a function,
 * drop a type and with it the columns that use it, or grant itself any right. Array types and
 * composite types are left out of the type branch: an array follows its element type, and a
 * composite type (a table's row type included) is counted as its relation. It names only the kind.
 * Owning the database needs no branch: that is membership of pg_database_owner, refused below. The backslash is doubled for TypeScript; the server sees `pg\_%`.
 */
export const ROLE_CHECK_SQL = `
SELECT current_user::text AS current_user,
       current_database()::text AS current_database,
       r.rolsuper, r.rolbypassrls,
       (SELECT o.kind
          FROM (SELECT 'schema' AS kind, nspowner AS owner, oid AS namespace FROM pg_namespace
                 UNION ALL SELECT 'relation', relowner, relnamespace FROM pg_class
                 UNION ALL SELECT 'function', proowner, pronamespace FROM pg_proc
                 UNION ALL SELECT 'type', typowner, typnamespace FROM pg_type
                            WHERE typtype <> 'c' AND NOT (typtype = 'b' AND typcategory = 'A')) o
          JOIN pg_namespace n ON n.oid = o.namespace
         WHERE o.owner IN (SELECT b.oid FROM pg_roles b WHERE pg_has_role(r.oid, b.oid, 'MEMBER'))
           AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%'
         LIMIT 1)                                                                AS owned_kind,
       ARRAY(SELECT b.rolname::text FROM pg_roles b
              WHERE b.oid <> r.oid AND pg_has_role(r.oid, b.oid, 'MEMBER')
              ORDER BY 1)                                                       AS member_of,
       has_column_privilege('audit.audit_entries', 'occurred_at', 'INSERT')    AS can_backdate_audit,
       has_table_privilege('audit.audit_entries', 'UPDATE')
         OR has_table_privilege('audit.audit_entries', 'DELETE')                AS can_change_audit,
       has_column_privilege('intelligence.event_outbox', 'payload', 'UPDATE')  AS can_rewrite_envelope,
       has_any_column_privilege('intelligence.event_outbox', 'UPDATE')         AS can_update_outbox
  FROM pg_roles r WHERE r.rolname = current_user`;

interface RoleCheckRow {
  current_user: string;
  current_database: string;
  rolsuper: boolean;
  rolbypassrls: boolean;
  owned_kind: OwnedKind | null;
  member_of: string[];
  can_backdate_audit: boolean;
  can_change_audit: boolean;
  can_rewrite_envelope: boolean;
  can_update_outbox: boolean;
}

/** The roles a connecting role is a member of other than ledger_runtime, sorted (for the refusal's message and log line). */
export function unexpectedMemberships(row: Pick<RoleCheckRow, "member_of">): string[] {
  return row.member_of.filter((name) => name !== "ledger_runtime").sort();
}

/** Applies the acceptance rules to the check's row. Returns the first failed condition, or undefined. */
export function evaluateRoleCheck(
  row: RoleCheckRow,
  expected: { role: string; database: string; forbidOutboxUpdate: boolean; testDatabaseOnly: boolean },
): RoleCheckFailure | undefined {
  if (row.current_user !== expected.role) return "unexpected role";
  if (row.rolsuper) return "is superuser";
  if (row.rolbypassrls) return "bypasses row security";
  // Exactly { ledger_runtime }: pg_has_role(..., 'MEMBER') follows memberships recursively, so a
  // role that is also a member of the owner, pg_write_all_data or any other role is refused.
  if (row.member_of.length !== 1 || row.member_of[0] !== "ledger_runtime") {
    return "unexpected memberships";
  }
  // After the membership rule, so membership of an owning role is still reported with its name.
  // The condition's wording predates the rule: it covers any application object, not only a schema.
  if (row.owned_kind !== null) return "owns platform schema";
  if (row.can_backdate_audit) return "can backdate audit";
  if (row.can_change_audit) return "can change audit";
  if (row.can_rewrite_envelope) return "can rewrite envelope";
  if (expected.forbidOutboxUpdate && row.can_update_outbox) return "can update outbox";
  if (row.current_database !== expected.database) return "unexpected database";
  if (expected.testDatabaseOnly && !row.current_database.endsWith("_test")) return "not a test database";
  return undefined;
}

export interface DbPool {
  /** The role this pool is for. */
  readonly role: string;
  /**
   * Runs `fn` on a pooled client. A new client is verified first (runtime pools). If the
   * check refuses it, the client is destroyed and `RuntimeRoleError` is thrown before `fn` runs.
   */
  withClient<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T>;
  /** Closes the pool. */
  end(): Promise<void>;
}

export interface CreatePoolOptions {
  readonly settings: PoolSettings;
  readonly logger: Logger;
  /** Default 10. */
  readonly max?: number;
  /**
   * When true (production), a refused connection is logged at FATAL and the process
   * exits with code 1. Otherwise the failing request or health check fails (503 or 500).
   */
  readonly exitOnRefusal?: boolean;
}

export interface CreateRuntimePoolOptions extends CreatePoolOptions {
  /** Tests only. Default: CLIENT_QUERY_TIMEOUT_MS. */
  readonly queryTimeoutMs?: number;
  /** `ledger_app` for the API pool, `ledger_worker` for the worker pool. */
  readonly expectedRole: string;
}

/** `queryTimeoutMs` marks a runtime pool; the owner's, which migrates, has no limit. */
function buildPool(settings: PoolSettings, max: number | undefined, queryTimeoutMs?: number): pg.Pool {
  // Every field is set explicitly. Never `connectionString` (RP-03).
  return new pg.Pool({
    host: settings.host,
    port: settings.port,
    user: settings.user,
    password: settings.password,
    database: settings.database,
    ssl: settings.ssl === false ? false : { ...settings.ssl },
    application_name: settings.application_name,
    max: max ?? 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    ...(queryTimeoutMs === undefined ? {} : { keepAlive: true, query_timeout: queryTimeoutMs }),
  });
}

/**
 * The pool's checkout. A wait that ran out while every connection was in use is a busy service
 * (PoolBusyError, with pg-pool's own error as its cause). It is told by the pool's state and not by
 * the error's text: a connection attempt that fails or times out leaves its place unused, so a
 * database that cannot be reached is passed on as it came.
 */
function checkoutOf(pool: pg.Pool): () => Promise<pg.PoolClient> {
  let inUse = 0;
  pool.on("acquire", () => (inUse += 1));
  pool.on("release", () => (inUse -= 1));
  return async () => {
    try {
      return await pool.connect();
    } catch (error) {
      if (inUse >= pool.options.max! && !pool.ending) throw new PoolBusyError({ cause: error });
      throw error;
    }
  };
}

/** Under Vitest a pool may only name a `_test` database. Refused before connecting. */
function refuseNonTestDatabaseUnderVitest(settings: PoolSettings): void {
  if (isVitest() && !settings.database.endsWith("_test")) {
    throw new TestDatabaseGuardError(
      "database-name",
      "pool",
      "under Vitest a pool may only be created for a database whose name ends in _test",
    );
  }
}

/**
 * pg-pool removes its idle 'error' listener when it hands a client out, and `withClient` is the
 * only holder of a checked-out client. Without a listener of its own, a connection loss or a
 * backend FATAL while a unit runs would be an uncaught exception that kills the process. This
 * listens for the duration of the checkout, logs a WARN (the role and the serializer's safe
 * form of the error), and remembers the failure so the client is destroyed on release instead
 * of going back to the pool. The in-flight query rejects by itself.
 */
function watchClient(client: pg.PoolClient, logger: Logger, role: string) {
  let failure: Error | undefined;
  const onError = (error: Error) => {
    failure ??= error;
    logger.warn({ err: error, role }, "Database client failed while checked out");
  };
  client.on("error", onError);
  return {
    failure: () => failure,
    stop: () => void client.off("error", onError),
  };
}

/**
 * Marks an error so `withClient` destroys the client it was thrown from. A primitive or a
 * frozen error cannot carry the mark, so it is wrapped (the original stays as the cause).
 */
export function markForClientDestruction(error: unknown): unknown {
  if (typeof error === "object" && error !== null && Object.isExtensible(error)) {
    (error as Record<symbol, unknown>)[DESTROY_CLIENT] = true;
    return error;
  }
  const wrapped = new Error("The operation failed and left the connection in an unknown state", { cause: error });
  (wrapped as unknown as Record<symbol, unknown>)[DESTROY_CLIENT] = true;
  return wrapped;
}

export interface TransactionOptions {
  /** The opening statement(s). Default "BEGIN". The raw result is passed to the work. */
  readonly open?: string;
  /** Runs after the work and before COMMIT. Throwing rolls the transaction back. */
  readonly beforeCommit?: () => Promise<void>;
  /** Runs after COMMIT has returned. Throwing here does NOT roll back (the transaction has ended). */
  readonly afterCommit?: (result: pg.QueryResult) => void;
}

/**
 * Runs `work` in one transaction on `client`: the opening statement, the work, `beforeCommit`,
 * COMMIT; any failure before COMMIT returns sends ROLLBACK. When ROLLBACK itself fails the
 * connection is in an unknown state, so the ORIGINAL error is rethrown marked for destruction
 * (`withClient` then discards the client rather than returning it to the pool). Destroy-on-failure
 * lives here, once, for the unit of work and the outbox worker (review round 3, minor 6).
 */
export async function withTransaction<T>(
  client: pg.PoolClient,
  work: (opened: unknown) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  let committed = false;
  try {
    const opened: unknown = await client.query(options.open ?? "BEGIN");
    const value = await work(opened);
    await options.beforeCommit?.();
    const result = await client.query("COMMIT");
    committed = true;
    options.afterCommit?.(result);
    return value;
  } catch (error) {
    if (committed) throw error;
    try {
      await client.query("ROLLBACK");
    } catch {
      throw markForClientDestruction(error);
    }
    throw error;
  }
}

/**
 * The tail of every checkout: run `fn` on the client, then release it. A client that reported an
 * error while checked out, or whose work failed in a way that marks it for destruction, is
 * destroyed rather than returned to the pool.
 */
async function runOnClient<T>(
  client: pg.PoolClient,
  watch: { stop(): void; failure(): Error | undefined },
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  let destroy: Error | undefined;
  try {
    return await fn(client);
  } catch (error) {
    if (shouldDestroy(error)) destroy = error as Error;
    throw error;
  } finally {
    watch.stop();
    client.release(destroy ?? watch.failure() ?? timedOut.get(client));
  }
}

/**
 * Errors the DRIVER raised for a statement a unit's work ran (through the guarded client). A
 * subscriber's own callback can throw anything, a fake 57P01 included; only an error that is, or
 * wraps, one of these is a real database failure that happened inside the callback.
 */
const driverErrors = new WeakSet<object>();

export function noteDriverError(error: unknown): void {
  if (typeof error === "object" && error !== null) driverErrors.add(error);
}

/** True when `error`, or a cause up to three levels down, was raised by the driver for a unit's statement. */
export function isDriverError(error: unknown, depth = 0): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (driverErrors.has(error)) return true;
  return depth < 3 && "cause" in error && isDriverError((error as { cause?: unknown }).cause, depth + 1);
}

function attachPoolErrorLogging(pool: pg.Pool, logger: Logger, role: string): void {
  // An idle client can fail (for example when the server restarts). Without a listener the
  // process would crash on the unhandled 'error' event.
  pool.on("error", (error) => {
    logger.warn({ err: error, role }, "Idle database client failed");
  });
}

/**
 * Creates the pool for a runtime role (`ledger_app` or `ledger_worker`). Every new
 * connection is verified by the self-check before the caller's first statement.
 */
export function createRuntimePool(options: CreateRuntimePoolOptions): DbPool {
  const { settings, logger, expectedRole } = options;
  refuseNonTestDatabaseUnderVitest(settings);
  const pool = buildPool(settings, options.max, options.queryTimeoutMs ?? CLIENT_QUERY_TIMEOUT_MS);
  attachPoolErrorLogging(pool, logger, expectedRole);
  const checkout = checkoutOf(pool);

  const verified = new WeakSet<pg.PoolClient>();
  const testDatabaseOnly = isVitest();

  async function verify(client: pg.PoolClient): Promise<void> {
    let row: RoleCheckRow | undefined;
    try {
      const result = await client.query<RoleCheckRow>(ROLE_CHECK_SQL);
      row = result.rows[0];
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      // The check reads the platform tables. An unmigrated database has none.
      if (code === "42P01" || code === "3F000") {
        throw new RuntimeRoleError("platform tables missing", expectedRole);
      }
      // Looking the tables up by name needs USAGE on their schemas, which only
      // ledger_runtime grants: a login role outside it is refused by the statement itself.
      if (code === "42501") {
        throw new RuntimeRoleError("unexpected memberships", expectedRole);
      }
      throw error;
    }
    const failure =
      row === undefined
        ? ("unexpected role" as const)
        : evaluateRoleCheck(row, {
            role: expectedRole,
            database: settings.database,
            forbidOutboxUpdate: expectedRole === "ledger_app",
            testDatabaseOnly,
          });
    if (failure !== undefined) {
      // Role names only (the connecting role and, for a membership refusal, the unexpected ones);
      // never the URL, password or host.
      throw new RuntimeRoleError(
        failure,
        row?.current_user ?? expectedRole,
        undefined,
        failure === "unexpected memberships" && row !== undefined ? unexpectedMemberships(row) : [],
        failure === "owns platform schema" ? (row?.owned_kind ?? undefined) : undefined,
      );
    }
  }

  return {
    role: expectedRole,
    async withClient<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
      const client = await checkout();
      const watch = watchClient(client, logger, expectedRole);
      let refusal: Error | undefined;
      if (!verified.has(client)) {
        destroyOnReadTimeout(client);
        try {
          await verify(client);
          verified.add(client);
        } catch (error) {
          refusal = error instanceof Error ? error : new Error("role check failed");
        }
      }
      if (refusal !== undefined) {
        // release(err) destroys the client instead of returning it to the pool.
        watch.stop();
        client.release(refusal);
        if (refusal instanceof RuntimeRoleError) {
          const named = {
            ...(refusal.unexpectedRoles.length > 0 ? { unexpectedRoles: refusal.unexpectedRoles } : {}),
            ...(refusal.ownedKind !== undefined ? { ownedKind: refusal.ownedKind } : {}),
          };
          logger.error(
            { condition: refusal.condition, role: refusal.role, ...named },
            "Database connection refused by the runtime role self-check",
          );
          if (options.exitOnRefusal === true) {
            logger.fatal(
              { condition: refusal.condition, role: refusal.role, ...named },
              "Refusing to run with an unexpected database role",
            );
            process.exit(1);
          }
        }
        throw refusal;
      }
      return runOnClient(client, watch, fn);
    },
    end: () => pool.end(),
  };
}

/**
 * Creates a pool for the OWNER (migration) role. For `npm run db:migrate` and the test
 * harness only; no runtime code may use it (§3.5). It runs no role self-check, because
 * the owner is the one role the self-check refuses. Under Vitest the connected database
 * must still end in `_test`.
 */
export function createOwnerPool(options: CreatePoolOptions): DbPool {
  const { settings, logger } = options;
  refuseNonTestDatabaseUnderVitest(settings);
  const pool = buildPool(settings, options.max ?? 4);
  attachPoolErrorLogging(pool, logger, settings.user);
  const checkout = checkoutOf(pool);
  const testDatabaseOnly = isVitest();
  const checked = new WeakSet<pg.PoolClient>();

  return {
    role: settings.user,
    async withClient<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
      const client = await checkout();
      const watch = watchClient(client, logger, settings.user);
      if (!checked.has(client)) {
        try {
          const result = await client.query<{ db: string }>("SELECT current_database()::text AS db");
          const db = result.rows[0]?.db;
          if (db !== settings.database) throw new RuntimeRoleError("unexpected database", settings.user);
          if (testDatabaseOnly && !db.endsWith("_test")) {
            throw new RuntimeRoleError("not a test database", settings.user);
          }
          checked.add(client);
        } catch (error) {
          watch.stop();
          client.release(error instanceof Error ? error : new Error("database check failed"));
          throw error;
        }
      }
      return runOnClient(client, watch, fn);
    },
    end: () => pool.end(),
  };
}
