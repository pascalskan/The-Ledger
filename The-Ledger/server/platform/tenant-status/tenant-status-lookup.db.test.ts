import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger } from "../logging/logger";
import { buildRegistries } from "../registry/build-registries";
import { tenantStatusPort, userAuthorityPort, type TenantStatusPort } from "../registry/platform-ports";
import { stubStatusPort, stubUserAuthority } from "../testing/stub-tenant-module";
import { bind } from "../registry/ports";
import { createTestPools, type TestPools } from "../testing";
import { createTenantStandingLookup, createTenantStatusLookup } from "./tenant-status-lookup";

// PA-02: the minimal unit of a cache miss, against the test database as ledger_app.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

const logger = createLogger({ service: "api", level: "fatal", destination: { write: () => undefined } });
const unused = async (): Promise<never> => {
  throw new Error("this lookup must not call it");
};

const lookupWith = (port: TenantStatusPort) =>
  createTenantStatusLookup(
    buildRegistries({
      modules: [{ name: "tenant", providesPorts: [bind(tenantStatusPort, () => port), bind(userAuthorityPort, () => stubUserAuthority)] }],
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
      getStatusAndVersion: unused,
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
      getStatusAndVersion: unused,
      async getStatus(uow) {
        await uow.tx.execute(sql`SELECT pg_sleep(4)`);
        return "active";
      },
    });
    await expect(lookup(randomUUID())).rejects.toMatchObject({ code: "57014" });
  });

  it("returns null for no company, and fails closed on an unknown status", async () => {
    expect(await lookupWith(stubStatusPort(async () => null))(randomUUID())).toBeNull();
    await expect(lookupWith(stubStatusPort(async () => "paused" as never))(randomUUID())).rejects.toThrow("unknown status");
  });
});

describe("the API's lookup, status and version from one row", () => {
  const standingWith = (getStatusAndVersion: TenantStatusPort["getStatusAndVersion"]) =>
    createTenantStandingLookup(
      buildRegistries({
        modules: [
          {
            name: "tenant",
            providesPorts: [
              bind(tenantStatusPort, () => ({ getStatus: unused, getStatusAndVersion })),
              bind(userAuthorityPort, () => stubUserAuthority),
            ],
          },
        ],
        process: "api",
        pool: pools.app,
        logger,
        nodeEnv: "test",
      }),
    );

  it("calls getStatusAndVersion under the same unit and keeps both, the version unjudged", async () => {
    let seen: unknown;
    const lookup = standingWith(async (uow) => {
      seen = (await uow.tx.execute(sql`SELECT current_setting('statement_timeout') AS timeout`)).rows[0];
      return { status: "suspended", lifecycleVersion: 7 };
    });
    expect(await lookup(randomUUID())).toEqual({ status: "suspended", lifecycleVersion: 7 });
    expect(seen).toEqual({ timeout: "2s" });
    // A version that is not an integer is for the user authority check to refuse, after its own.
    const odd = standingWith(async () => ({ status: "active", lifecycleVersion: "x" as never }));
    expect(await odd(randomUUID())).toEqual({ status: "active", lifecycleVersion: "x" });
  });

  it("returns null for no company, and fails closed on an unknown status or no answer", async () => {
    expect(await standingWith(async () => null)(randomUUID())).toBeNull();
    const paused = standingWith(async () => ({ status: "paused" as never, lifecycleVersion: 1 }));
    await expect(paused(randomUUID())).rejects.toThrow("unknown status");
    await expect(standingWith(async () => undefined as never)(randomUUID())).rejects.toThrow(TypeError);
  });
});
