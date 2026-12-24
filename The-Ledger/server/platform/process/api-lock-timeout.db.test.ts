import { randomUUID } from "node:crypto";
import os from "node:os";
import { sql } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { importAuthKeys } from "../auth/keys";
import { loadApiConfig } from "../config";
import { createRuntimePool } from "../db/client";
import { createUnitOfWorkRunner } from "../db/unit-of-work";
import { createApiApp } from "../http/app";
import { createLogger } from "../logging/logger";
import type { ModuleDeps, ModuleRegistration } from "../registry/types";
import { createSystemContext } from "../system";
import { createTestPools, testDatabase, type TestPools } from "../testing";
import { stubTenantModule } from "../testing/stub-tenant-module";
import { testKeyEnv } from "../testing/test-env";
import { startApi, type RunningApi } from "./start-api";

// PA-07: every unit the API process opens carries the platform's lock timeout, through the
// module-facing deps.runInTransaction too, which takes no options. G1-78 (b)/(c) with a probe route.

let pools: TestPools;
let appUrl: string;
let workerUrl: string;
beforeAll(async () => {
  testDatabase();
  appUrl = process.env.LEDGER_APP_DATABASE_URL_TEST!;
  workerUrl = process.env.LEDGER_WORKER_DATABASE_URL_TEST!;
  pools = createTestPools();
  await pools.owner.withClient(async (c) => {
    await c.query("CREATE SCHEMA IF NOT EXISTS uow_probe");
    await c.query("CREATE TABLE IF NOT EXISTS uow_probe.lock_probe (id int PRIMARY KEY)");
    await c.query("GRANT USAGE ON SCHEMA uow_probe TO ledger_runtime");
    await c.query("GRANT SELECT, UPDATE ON uow_probe.lock_probe TO ledger_runtime");
    await c.query("INSERT INTO uow_probe.lock_probe VALUES (1) ON CONFLICT DO NOTHING");
  });
});
afterAll(async () => {
  await pools.end();
});

const running: RunningApi[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((api) => api.close()));
});

const settings = sql`SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement`;

function probeModule(): ModuleRegistration {
  const context = () => createSystemContext(randomUUID(), "probe");
  const rows = (uow: { tx: { execute: (q: typeof settings) => Promise<{ rows: unknown[] }> } }) => uow.tx.execute(settings);
  const handlers: Record<string, (deps: ModuleDeps) => RequestHandler> = {
    "/__probe/settings": (deps) => async (_req, res) => {
      res.json((await deps.runInTransaction(context(), rows)).rows[0]);
    },
    // G1-78 (c): an extra argument, cast through any, is not forwarded
    "/__probe/override": (deps) => async (_req, res) => {
      const run = deps.runInTransaction as any;
      res.json((await run(context(), rows, { lockTimeoutMs: 60000 })).rows[0]);
    },
    "/__probe/blocked": (deps) => async (_req, res) => {
      await deps.runInTransaction(context(), (uow) => uow.tx.execute(sql`SELECT 1 FROM uow_probe.lock_probe WHERE id = 1 FOR UPDATE`));
      res.json({ ok: true });
    },
  };
  return {
    name: "probe",
    // the namespace the public routes must sit inside
    apiRouters: { "/__probe": () => Router() },
    publicRoutes: Object.entries(handlers).map(([path, handler]) => ({ surface: "api" as const, method: "GET" as const, path, handler })),
  };
}

async function api(extra: Record<string, string> = {}): Promise<RunningApi> {
  const started = await startApi({
    modules: [probeModule(), stubTenantModule()],
    env: {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: appUrl,
      LEDGER_WORKER_DATABASE_URL: workerUrl,
      ...testKeyEnv(),
      ...extra,
    },
    loadOptions: { appDir: os.tmpdir() },
    exit: vi.fn(),
    logger: createLogger({ service: "api", level: "fatal", destination: { write: () => undefined } }),
    installRunner: vi.fn(),
    listen: false,
  });
  running.push(started!);
  return started!;
}

const get = (started: Pick<RunningApi, "app">, path: string) => request(started.app).get(`/api/v1/__probe/${path}`);

describe("the API's default lock timeout (PA-07)", () => {
  it("a module's unit gets 5 s by default, or the configured value; statement_timeout is untouched", async () => {
    expect((await get(await api(), "settings")).body).toEqual({ lock: "5s", statement: "0" });
    expect((await get(await api({ API_LOCK_TIMEOUT_MS: "750" }), "settings")).body).toEqual({ lock: "750ms", statement: "0" });
  });

  it("applies to an app that builds its own registries in createApiApp", async () => {
    const config = loadApiConfig(
      { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: appUrl, API_LOCK_TIMEOUT_MS: "750", ...testKeyEnv() },
      { appDir: os.tmpdir() },
    );
    if (config.mode !== "full") throw new Error("expected full mode");
    const logger = createLogger({ service: "api", level: "fatal", destination: { write: () => undefined } });
    const db = createRuntimePool({ settings: config.database, logger, expectedRole: "ledger_app", max: 2 });
    try {
      const app = createApiApp({ config, logger, db, auth: await importAuthKeys(config), modules: [probeModule(), stubTenantModule()] });
      expect((await get({ app }, "settings")).body).toEqual({ lock: "750ms", statement: "0" });
    } finally {
      await db.end();
    }
  });

  it("(G1-78 c) an extra options argument on deps.runInTransaction is not forwarded", async () => {
    expect((await get(await api(), "override")).body).toMatchObject({ lock: "5s" });
  });

  it("(G1-78 b) a wait on a held row lock answers 503 SERVICE_BUSY, and succeeds once released", async () => {
    const started = await api({ API_LOCK_TIMEOUT_MS: "300" });
    await pools.owner.withClient(async (holder) => {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM uow_probe.lock_probe WHERE id = 1 FOR UPDATE");
      try {
        const res = await get(started, "blocked");
        expect(res.status).toBe(503);
        expect(res.body.error).toMatchObject({ code: "SERVICE_BUSY", message: "The service is busy. Please try again." });
      } finally {
        await holder.query("ROLLBACK");
      }
    });
    expect((await get(started, "blocked")).status).toBe(200);
  });
});

describe("a platform caller's own value (PA-07)", () => {
  it("overrides the runner's default in either direction, and a runner with none sets none", async () => {
    const run = createUnitOfWorkRunner({ pool: pools.app, defaultLockTimeoutMs: 5000 });
    const read = async (options?: { lockTimeoutMs?: number }) =>
      (await run.run("probe", createSystemContext(randomUUID(), "probe"), (uow) => uow.tx.execute(settings), options)).rows[0];
    expect(await read()).toMatchObject({ lock: "5s" });
    expect(await read({ lockTimeoutMs: 200 })).toMatchObject({ lock: "200ms" });
    expect(await read({ lockTimeoutMs: 60000 })).toMatchObject({ lock: "1min" });
    const none = createUnitOfWorkRunner({ pool: pools.app });
    expect((await none.run("probe", createSystemContext(randomUUID(), "probe"), (uow) => uow.tx.execute(settings))).rows[0]).toMatchObject({ lock: "0" });
  });
});

