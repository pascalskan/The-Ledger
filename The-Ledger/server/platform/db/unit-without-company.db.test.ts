import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSystemContext, createTestPools, type TestPools } from "../testing";
import { NestedUnitOfWorkError } from "../errors/platform-errors";
import { createUnitOfWorkRunner, runUnitWithoutCompany, type DbTransaction } from "./unit-of-work";

// G2-14 and Phase 0 §4.11.3: the unit with no company, and the protections it shares with run().

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

const unit = <T>(work: (tx: DbTransaction) => Promise<T>, lockTimeoutMs?: number) =>
  runUnitWithoutCompany({ pool: pools.app, ...(lockTimeoutMs === undefined ? {} : { defaultLockTimeoutMs: lockTimeoutMs }) }, work);

const companyUnit = <T>(work: () => Promise<T>) =>
  createUnitOfWorkRunner({
    pool: pools.app,
    auditCatalogue: new Map(),
    eventCatalogue: new Map(),
  }).forModule("alpha")(createSystemContext(randomUUID(), "script"), work);

const first = async (tx: DbTransaction, query: ReturnType<typeof sql>) => (await tx.execute(query)).rows[0] as Record<string, string>;

describe("a unit with no company", () => {
  it("runs as the pool role with no company set, under the given lock timeout", async () => {
    const seen = await unit(
      (tx) => first(tx, sql`SELECT current_user AS role, coalesce(current_setting('app.company_id', true), '') AS company, current_setting('lock_timeout') AS lock`),
      1234,
    );
    expect(seen).toEqual({ role: "ledger_app", company: "", lock: "1234ms" });
  });

  it("gives the guarded tx and nothing else, refused once the work settles", async () => {
    let held!: DbTransaction;
    await unit(async (tx) => {
      held = tx;
    });
    expect(() => held.execute(sql`SELECT 1`)).toThrow();
  });

  it("cannot be opened inside a unit, nor a unit inside it; each alone succeeds", async () => {
    await expect(companyUnit(() => unit(async () => "inner"))).rejects.toThrow(NestedUnitOfWorkError);
    await expect(unit(() => companyUnit(async () => "inner"))).rejects.toThrow(NestedUnitOfWorkError);
    await expect(unit(() => unit(async () => "inner"))).rejects.toThrow(NestedUnitOfWorkError);
    await expect(unit(async () => "alone")).resolves.toBe("alone");
    await expect(companyUnit(async () => "alone")).resolves.toBe("alone");
  });

  it("does not commit when transaction control is issued through it, even if the work catches the refusal", async () => {
    await expect(
      unit(async (tx) => {
        try {
          await tx.execute(sql`COMMIT`);
        } catch {
          // caught: the unit is poisoned all the same
        }
      }),
    ).rejects.toThrow();
  });

  it.each([
    ["a changed role", sql`SET LOCAL ROLE NONE; SET LOCAL ROLE ledger_app`],
    ["a company set by hand", sql`SELECT set_config('app.company_id', ${randomUUID()}, true)`],
  ])("does not commit after %s", async (_label, statement) => {
    await expect(
      unit(async (tx) => {
        await tx.execute(statement);
      }),
    ).rejects.toThrow();
  });

  it("answers an error, never a silent rollback, when the work caught a failed statement", async () => {
    await expect(
      unit(async (tx) => {
        await tx.execute(sql`SELECT 1 / 0`).catch(() => undefined);
      }),
    ).rejects.toMatchObject({ name: "UnitOfWorkAbortedError" });
  });
});
