import { DrizzleQueryError } from "drizzle-orm/errors";
import { PgPreparedQuery } from "drizzle-orm/pg-core";

// drizzle-orm 0.45 wraps every error a statement raises in DrizzleQueryError ("Failed query: <sql>",
// the original as `cause`). The platform's contracts name the ORIGINAL errors: a module catches
// UnitOfWorkClosedError or UnitOfWorkIntegrityError, the error serializer reads a PostgreSQL error's
// SQLSTATE, the outbox worker classifies driver errors. So the wrapper is taken off again where it is
// made: queryWithCache rethrows the cause, which is what 0.39 did (phase-0-deps-1). The patch is
// applied once, when this module is first imported; it touches nothing else.
//
// RE-CHECK THIS FILE ON EVERY drizzle-orm UPGRADE: drizzle-compat.db.test.ts fails if the method is
// renamed or the wrapper changes.

type QueryWithCache = (this: unknown, ...args: unknown[]) => Promise<unknown>;

const prototype = PgPreparedQuery.prototype as unknown as { queryWithCache: QueryWithCache };
const PATCHED = Symbol.for("ledger.drizzleUnwrapPatched");

if (!(prototype.queryWithCache as unknown as Record<symbol, unknown>)[PATCHED]) {
  const original = prototype.queryWithCache;
  const patched: QueryWithCache = async function (this: unknown, ...args: unknown[]) {
    try {
      return await original.apply(this, args);
    } catch (error) {
      if (error instanceof DrizzleQueryError && error.cause !== undefined) throw error.cause;
      throw error;
    }
  };
  (patched as unknown as Record<symbol, unknown>)[PATCHED] = true;
  prototype.queryWithCache = patched;
}

export {};
