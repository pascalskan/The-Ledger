import { randomUUID } from "node:crypto";
import os from "node:os";
import { sql } from "drizzle-orm";
import { Router } from "express";
import pg from "pg";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signPlatformToken } from "../auth/jwt";
import { importAuthKeys } from "../auth/keys";
import { ROLE_CHECK_SQL } from "../db/client";
import { createLogger } from "../logging/logger";
import { startApi, type RunningApi } from "../process/start-api";
import {
  tenantStatusPort,
  userAuthorityPort,
  type TenantStatusPort,
  type UserAuthorityPort,
} from "../registry/platform-ports";
import { bind } from "../registry/ports";
import type { ModuleRegistration } from "../registry/types";
import { createSystemContext } from "../system";
import { createRuntimePool, createTestPools, testDatabase, type TestPools } from "../testing";
import { testKeyEnv } from "../testing/test-env";

// PA-02 against the database: the real lookup unit fails closed on a lock timeout and on an
// unreachable database, while a handler's own lock timeout stays a 503.

const LOCK_KEY = 40_2000_55;

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

const running: RunningApi[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((api) => api.close()));
});

const blockedQuery = sql`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;

type Lookup = TenantStatusPort["getStatusAndVersion"];

const activeTenant: Lookup = async () => ({ status: "active", lifecycleVersion: 1 });

/** A user authority that sends one query, as identity's `check` does, and admits the test's token. */
const authority: UserAuthorityPort = {
  async check(uow) {
    await uow.tx.execute(sql`SELECT 'ceo' AS user_authority`);
    return { status: "active", role: "ceo", session: { live: true, tenantLifecycleVersion: 1 } };
  },
  lockAndConfirm: async () => undefined,
};

async function api(url: string, getStatusAndVersion: Lookup, cacheMs = "5000") {
  const port: TenantStatusPort = {
    getStatus: async () => {
      throw new Error("the API asks for the status and the version together");
    },
    getStatusAndVersion,
  };
  const lines: string[] = [];
  const probe: ModuleRegistration = {
    name: "probe",
    apiRouters: {
      "/__probe": (deps) =>
        Router()
          .get("/x", (_req, res) => void res.json({ ok: true }))
          .get("/blocked", async (_req, res) => {
            await deps.runInTransaction(createSystemContext(randomUUID(), "probe"), (uow) => uow.tx.execute(blockedQuery));
            res.json({ ok: true });
          }),
    },
  };
  const started = await startApi({
    modules: [
      probe,
      { name: "tenant", providesPorts: [bind(tenantStatusPort, () => port)] },
      { name: "identity", providesPorts: [bind(userAuthorityPort, () => authority)] },
    ],
    env: {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: url,
      ...testKeyEnv(),
      API_LOCK_TIMEOUT_MS: "300",
      TENANT_STATUS_CACHE_MS: cacheMs,
    },
    loadOptions: { appDir: os.tmpdir() },
    exit: vi.fn(),
    logger: createLogger({ service: "api", level: "error", destination: { write: (c: string) => void lines.push(c) } }),
    installRunner: vi.fn(),
    listen: false,
  });
  running.push(started!);
  const config = started!.config;
  if (config.mode !== "full") throw new Error("expected full mode");
  const keys = await importAuthKeys(config);
  const token = await signPlatformToken(
    { sub: randomUUID(), company_id: randomUUID(), role: "ceo", email: "ceo@example.test", sid: randomUUID() },
    keys.platform,
  );
  const get = (path: string) => request(started!.app).get(`/api/v1/__probe/${path}`).set("Authorization", `Bearer ${token}`);
  return { get, lines };
}

function appUrl(): string {
  testDatabase();
  return process.env.LEDGER_APP_DATABASE_URL_TEST!;
}

async function holdingLock<T>(work: () => Promise<T>): Promise<T> {
  return pools.owner.withClient(async (holder) => {
    await holder.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    try {
      return await work();
    } finally {
      await holder.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
    }
  });
}

describe("the status check against the database", () => {
  it("a lock timeout in the lookup unit is a 500, not a 503; after release the request is served", async () => {
    const { get, lines } = await api(appUrl(), async (uow) => {
      await uow.tx.execute(blockedQuery);
      return { status: "active", lifecycleVersion: 1 };
    });
    await holdingLock(async () => {
      const res = await get("x");
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe("INTERNAL_ERROR");
      expect(lines.join("\n")).toContain("55P03");
    });
    expect((await get("x")).status).toBe(200);
  });

  it("control: the same lock timeout inside a handler's unit is still 503 SERVICE_BUSY", async () => {
    const { get } = await api(appUrl(), activeTenant);
    await holdingLock(async () => {
      const res = await get("blocked");
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("SERVICE_BUSY");
    });
  });

  it("a pool that cannot connect is a 500", async () => {
    const url = new URL(appUrl());
    url.port = "1";
    const { get, lines } = await api(url.toString(), activeTenant);
    const res = await get("x");
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: "INTERNAL_ERROR", details: {} });
    expect(lines.join("\n")).toContain("The tenant status lookup failed");
  });
});

// What the check costs: it runs on every authenticated request (Phase 1 spec section 5.6 (2)).
// One query() call is one round trip to the server; the unit's opening call holds two SQL statements
// (BEGIN and set_config), so round trips, not SQL statements, are what is counted here.
describe("what the status check sends to the server", () => {
  // Recorded where a statement is really sent, so that no client is missed, however its own `query`
  // came to be and whenever it was first used.
  const sent: string[] = [];
  beforeEach(() => {
    const wire = (pg as unknown as { Query: { prototype: { submit(connection: unknown): unknown } } }).Query.prototype;
    const submit = wire.submit;
    vi.spyOn(wire, "submit").mockImplementation(function (this: { text: string }, connection: unknown) {
      sent.push(this.text);
      return submit.call(this, connection);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    sent.length = 0;
  });

  const statusQuery: Lookup = async (uow) => {
    await uow.tx.execute(sql`SELECT 'active' AS tenant_status`);
    return { status: "active", lifecycleVersion: 1 };
  };

  /** The statements one successful request on a route with no database work of its own sends. */
  async function statementsOf(get: (path: string) => request.Test) {
    sent.length = 0;
    expect((await get("x")).status).toBe(200);
    return [...sent];
  }

  const unit = (marker: string) => [
    expect.stringMatching(/^BEGIN ISOLATION LEVEL READ COMMITTED; SELECT set_config\('app\.company_id'/),
    expect.stringContaining(marker),
    expect.stringMatching(/^SELECT transaction_timestamp\(\)/),
    "COMMIT",
  ];
  // The user authority check is a unit on every request, with one query of its own.
  const lookup = unit("tenant_status");
  const userCheck = unit("user_authority");

  it("control: a statement is recorded from a runtime pool's client that was used before the recording", async () => {
    const pool = createRuntimePool({
      settings: testDatabase().app,
      logger: createLogger({ service: "api", level: "fatal" }),
      expectedRole: "ledger_app",
      max: 1,
    });
    try {
      // Connected, verified and wrapped while nothing is recorded: the beforeEach spy is taken off for it.
      vi.restoreAllMocks();
      await pool.withClient((client) => client.query("SELECT 1"));
      const wire = (pg as unknown as { Query: { prototype: { submit(connection: unknown): unknown } } }).Query.prototype;
      const submit = vi.spyOn(wire, "submit");
      await pool.withClient((client) => client.query("SELECT 'sent_on_a_used_client'"));
      expect(submit).toHaveBeenCalledTimes(1);
    } finally {
      await pool.end();
    }
  });

  it("a miss is the status unit and the user unit, plus the role check on a new connection; a hit is the user unit", async () => {
    const { get } = await api(appUrl(), statusQuery, "60000");
    expect(sent).toEqual([]); // start-up opened no connection, so the first request pays the role check
    expect(await statementsOf(get)).toEqual([ROLE_CHECK_SQL, ...lookup, ...userCheck]);
    expect(await statementsOf(get)).toEqual(userCheck);
  });

  it("with a lifetime of 0 every request pays for both units, and the role check only once per connection", async () => {
    const { get } = await api(appUrl(), statusQuery, "0");
    expect(await statementsOf(get)).toEqual([ROLE_CHECK_SQL, ...lookup, ...userCheck]);
    expect(await statementsOf(get)).toEqual([...lookup, ...userCheck]);
    expect(await statementsOf(get)).toEqual([...lookup, ...userCheck]);
  });
});
