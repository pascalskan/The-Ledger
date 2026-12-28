import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, type TestPools } from "./index";

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

const stored = async (...companyIds: string[]) =>
  pools.owner.withClient(async (client) =>
    (
      await client.query("SELECT company_id FROM tenant.companies WHERE company_id = ANY($1::uuid[])", [companyIds])
    ).rows.map((row) => row.company_id as string),
  );

describe("the owner pool's transaction helper", () => {
  it("commits what the work did when it returns, and nothing of it when it throws", async () => {
    const [kept, dropped] = [randomUUID(), randomUUID()];
    const add = (companyId: string, fails: boolean) =>
      pools.owner.inTransaction(async (client) => {
        await client.query("INSERT INTO tenant.companies (company_id, name) VALUES ($1, 'Helper test')", [companyId]);
        if (fails) throw new Error("planted");
        return companyId;
      });
    expect(await add(kept, false)).toBe(kept);
    await expect(add(dropped, true)).rejects.toThrow("planted");
    expect(await stored(kept, dropped)).toEqual([kept]);
  });
});
