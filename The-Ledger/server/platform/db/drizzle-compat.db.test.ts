import { randomUUID } from "node:crypto";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { PgPreparedQuery } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createExecutionContext,
  createTestPools,
  createUnitOfWorkRunner,
  toCompanyId,
  type TestPools,
} from "../testing";
import "./unit-of-work";

// phase-0-deps-1: re-check db/drizzle-compat.ts on every drizzle-orm upgrade. These tests fail
// loudly if an upgrade renames the patched method or changes the wrapper, instead of letting
// callers silently start receiving DrizzleQueryError again.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

describe("drizzle-compat", () => {
  it("(a) importing the unit of work leaves the patch marker on PgPreparedQuery.queryWithCache", () => {
    const method = (PgPreparedQuery.prototype as unknown as { queryWithCache: unknown }).queryWithCache;
    expect(typeof method).toBe("function");
    expect((method as Record<symbol, unknown>)[Symbol.for("ledger.drizzleUnwrapPatched")]).toBe(true);
  });

  it("(b) a statement error through uow.tx reaches the caller as the original pg DatabaseError, not a DrizzleQueryError", async () => {
    const run = createUnitOfWorkRunner({ pool: pools.app }).forModule("alpha");
    const context = createExecutionContext({
      companyId: toCompanyId(randomUUID()),
      actor: { kind: "user", userId: randomUUID(), role: "ceo" },
    });
    const error = await run(context, (uow) => uow.tx.execute(sql`SELECT ${"not-a-uuid"}::uuid`)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(pg.DatabaseError);
    expect(error).not.toBeInstanceOf(DrizzleQueryError);
    expect((error as { code?: string }).code).toBe("22P02");
  });
});
