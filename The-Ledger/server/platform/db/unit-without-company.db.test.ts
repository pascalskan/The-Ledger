import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSystemContext, createTestPools, type TestPools } from "../testing";
import type { DbPool } from "./client";
import { NestedUnitOfWorkError } from "../errors/platform-errors";
import { createUnitOfWorkRunner, runUnitWithoutCompany, type DbTransaction } from "./unit-of-work";

// G2-14 and Phase 0 §4.11.3: the unit with no company, and the protections it shares with run().

let pools: TestPools;
beforeAll(async () => {
  pools = createTestPools();
  await pools.owner.withClient(async (client) => {
    await client.query("CREATE SCHEMA IF NOT EXISTS uow_probe");
    await client.query("CREATE TABLE IF NOT EXISTS uow_probe.probe_state (id uuid PRIMARY KEY, company_id uuid NOT NULL, value text)");
    await client.query("GRANT USAGE ON SCHEMA uow_probe TO ledger_runtime");
    await client.query("GRANT SELECT, INSERT ON uow_probe.probe_state TO ledger_runtime");
    // the same definitions as unit-of-work-integrity.db.test.ts
    await client.query(`CREATE OR REPLACE FUNCTION uow_probe.change_company() RETURNS void LANGUAGE sql AS $$ SELECT set_config('app.company_id', 'someone-else', true) $$`);
    await client.query(`CREATE OR REPLACE FUNCTION uow_probe.change_role() RETURNS void LANGUAGE sql AS $$ SELECT set_config('role', 'ledger_runtime', true) $$`);
    await client.query("GRANT EXECUTE ON FUNCTION uow_probe.change_company(), uow_probe.change_role() TO ledger_runtime");
  });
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

const rowsFor = (value: string) =>
  pools.owner.withClient(async (c) => (await c.query("SELECT 1 FROM uow_probe.probe_state WHERE value = $1", [value])).rowCount);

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

  it("commits what it wrote; a refused or caught statement leaves nothing behind", async () => {
    const insert = (tx: DbTransaction, value: string) =>
      tx.execute(sql`INSERT INTO uow_probe.probe_state (id, company_id, value) VALUES (${randomUUID()}, ${randomUUID()}, ${value})`);
    const [kept, refused, failed] = [randomUUID(), randomUUID(), randomUUID()];

    await unit((tx) => insert(tx, kept));
    expect(await rowsFor(kept)).toBe(1);

    await expect(
      unit(async (tx) => {
        await insert(tx, refused);
        await tx.execute(sql.raw("COMMIT")).catch(() => undefined); // refused, and swallowed
      }),
    ).rejects.toMatchObject({ name: "UnitOfWorkIntegrityError" });
    expect(await rowsFor(refused)).toBe(0);

    await expect(
      unit(async (tx) => {
        await insert(tx, failed);
        await tx.execute(sql`SELECT 1 / 0`).catch(() => undefined);
      }),
    ).rejects.toMatchObject({ name: "UnitOfWorkAbortedError" });
    expect(await rowsFor(failed)).toBe(0);
  });

  it.each([
    ["a changed company setting", "uow_probe.change_company()", "the company setting changed"],
    ["a changed role", "uow_probe.change_role()", "the database role changed"],
  ])("does not commit after %s, which the statement check cannot see", async (_label, call, condition) => {
    const value = randomUUID();
    await expect(
      unit(async (tx) => {
        await tx.execute(sql`INSERT INTO uow_probe.probe_state (id, company_id, value) VALUES (${randomUUID()}, ${randomUUID()}, ${value})`);
        await tx.execute(sql.raw(`SELECT ${call}`));
      }),
    ).rejects.toMatchObject({ name: "UnitOfWorkIntegrityError", message: expect.stringContaining(condition) });
    expect(await rowsFor(value)).toBe(0);
  });

  it("does not report success when it is no longer the same transaction", async () => {
    // Nothing sent through the unit can end its transaction, so the pool's client does it here.
    const pool: DbPool = {
      ...pools.app,
      withClient: (work) =>
        pools.app.withClient((client) =>
          work(
            new Proxy(client, {
              get(target, property) {
                const member = Reflect.get(target, property, target) as unknown;
                if (typeof member !== "function") return member;
                if (property !== "query") return member.bind(target);
                return async (...args: unknown[]) => {
                  if (String(args[0]).includes("AS company")) await target.query("COMMIT; BEGIN");
                  return (member as (...a: unknown[]) => unknown).apply(target, args);
                };
              },
            }),
          ),
        ),
    };
    await expect(runUnitWithoutCompany({ pool }, async () => "x")).rejects.toMatchObject({
      name: "UnitOfWorkIntegrityError",
      message: expect.stringContaining("the transaction changed"),
    });
  });
});
