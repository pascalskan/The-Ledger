import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUnitOfWorkRunner } from "../db/unit-of-work";
import { createLogger } from "../logging/logger";
import { buildRegistries } from "../registry/build-registries";
import { tenantStatusPort, type TenantStatusPort } from "../registry/platform-ports";
import { bind } from "../registry/ports";
import { createTestPools, type TestPools } from "../testing";
import { createTenantStatusLookup } from "./tenant-status-lookup";

// PA-02: the minimal unit of a cache miss, against the test database as ledger_app.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

const logger = createLogger({ service: "api", level: "fatal", destination: { write: () => undefined } });
const lookupWith = (port: TenantStatusPort | undefined) =>
  createTenantStatusLookup(
    port === undefined
      ? // start-up refuses this (A4c): the lookup still fails closed on its own
        { runner: createUnitOfWorkRunner({ pool: pools.app }), platformPorts: { tenantStatus: () => undefined } }
      : buildRegistries({
          modules: [{ name: "tenant", providesPorts: [bind(tenantStatusPort, () => port)] }],
          process: "api",
          pool: pools.app,
          logger,
          nodeEnv: "test",
        }),
  );

describe("the status lookup", () => {
  it("runs one unit for the company as ledger_app, as the system component, with a 2 s statement timeout", async () => {
    const companyId = randomUUID();
    let seen: unknown;
    const lookup = lookupWith({
      async getStatus(uow) {
        const row = (await uow.tx.execute(
          sql`SELECT current_user::text AS role, current_setting('app.company_id') AS company, current_setting('statement_timeout') AS timeout`,
        )).rows[0];
        seen = { ...row, actor: uow.context.actor };
        return "suspended";
      },
    });
    expect(await lookup(companyId)).toBe("suspended");
    expect(seen).toEqual({ role: "ledger_app", company: companyId, timeout: "2s", actor: { kind: "system", component: "platform.tenantStatus" } });
  });

  it("a query past the statement timeout rejects (57014)", async () => {
    const lookup = lookupWith({
      async getStatus(uow) {
        await uow.tx.execute(sql`SELECT pg_sleep(4)`);
        return "active";
      },
    });
    await expect(lookup(randomUUID())).rejects.toMatchObject({ code: "57014" });
  });

  it("returns null for no company, and fails closed on an unknown status or an unbound port", async () => {
    expect(await lookupWith({ getStatus: async () => null })(randomUUID())).toBeNull();
    await expect(lookupWith({ getStatus: async () => "paused" as never })(randomUUID())).rejects.toThrow("unknown status");
    await expect(lookupWith(undefined)(randomUUID())).rejects.toThrow("platform.tenantStatus");
  });
});
