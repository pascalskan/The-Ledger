import { randomUUID } from "node:crypto";
import os from "node:os";
import { sql } from "drizzle-orm";
import express, { Router } from "express";
import pg from "pg";
import supertest from "supertest";
import { describe, expect, it, vi } from "vitest";
import { importAuthKeys } from "../auth/keys";
import { signPlatformToken } from "../auth/jwt";
import { loadApiConfig } from "../config";
import { createOwnerPool, createRuntimePool, type DbPool } from "../db/client";
import type { UnitOfWork } from "../db/unit-of-work";
import { isInfrastructureError } from "../events/outbox-worker";
import { createApiApp } from "../http/app";
import { createLogger } from "../logging/logger";
import { tenantStatusPort, userAuthorityPort } from "../registry/platform-ports";
import { bind } from "../registry/ports";
import type { ModuleRegistration } from "../registry/types";
import { readTestDatabaseInputs, testDatabase } from "../testing/index";
import { testKeyEnv } from "../testing/test-env";
import { createErrorHandler } from "./error-handler";
import { ServiceBusyError } from "./platform-errors";

// A request that waits for a connection while every one is in use, against the installed pg-pool.
// Nothing of it has run, so it is told to come again. Each case takes the pool's 5 seconds.

function capture() {
  const lines: string[] = [];
  const logger = createLogger({
    service: "api",
    level: "debug",
    destination: { write: (chunk: string) => void lines.push(chunk) },
  });
  return { lines, logger };
}

const POOLS = {
  runtime: (logger: ReturnType<typeof capture>["logger"]) =>
    createRuntimePool({ settings: testDatabase().app, logger, expectedRole: "ledger_app", max: 1 }),
  owner: (logger: ReturnType<typeof capture>["logger"]) =>
    createOwnerPool({ settings: testDatabase().migration, logger, max: 1 }),
};

/** Holds the pool's one connection while `during` runs. */
async function whileHeld(pool: DbPool, during: () => Promise<void>) {
  let release = () => {};
  let held = () => {};
  const taken = new Promise<void>((done) => (held = done));
  const holder = pool.withClient(async () => {
    held();
    await new Promise<void>((done) => (release = done));
  });
  await taken;
  try {
    await during();
  } finally {
    release();
    await holder;
  }
}

describe("every connection in use", () => {
  it.each(["runtime", "owner"] as const)(
    "a request of the %s pool is 503 SERVICE_BUSY with Retry-After, logged once",
    async (kind) => {
      const { lines, logger } = capture();
      const pool = POOLS[kind](logger);
      let ran = false;
      let caught: unknown;
      const app = express();
      app.get("/x", (_req, _res, next) => {
        pool
          .withClient(async () => void (ran = true))
          .catch((error: unknown) => {
            caught = error;
            next(error);
          });
      });
      app.use(createErrorHandler(logger));
      try {
        await whileHeld(pool, async () => {
          const res = await supertest(app).get("/x");
          expect([res.status, res.body.error?.code, res.headers["retry-after"]]).toEqual([503, "SERVICE_BUSY", "5"]);
        });
        // The connection is free again, and the pool still works.
        await pool.withClient((client) => client.query("SELECT 1"));
      } finally {
        await pool.end();
      }
      expect(ran).toBe(false);
      // The line names the pool as the cause of the refusal, for the operator.
      expect(lines.filter((line) => line.includes("PoolBusyError"))).toHaveLength(1);
      // The outbox worker still reads it as the database's failure, not a subscriber's.
      expect(isInfrastructureError(caught)).toBe(true);
    },
    30_000,
  );
});

describe("a failure to connect that is not a full pool", () => {
  const two = () =>
    createRuntimePool({ settings: testDatabase().app, logger: capture().logger, expectedRole: "ledger_app", max: 2 });
  const failureOf = (pool: DbPool) =>
    pool.withClient(async () => undefined).then(
      () => undefined,
      (error: unknown) => error,
    );

  it("with a connection still free, after one was used and given back", async () => {
    const pool = two();
    const refused = new Error("the database refused the connection");
    try {
      await pool.withClient(async () => undefined);
      await whileHeld(pool, async () => {
        const connect = vi.spyOn(pg.Client.prototype, "connect").mockImplementationOnce(function (done: unknown) {
          process.nextTick(done as (error: Error) => void, refused);
        });
        try {
          expect(await failureOf(pool)).toBe(refused);
        } finally {
          connect.mockRestore();
        }
      });
    } finally {
      await pool.end();
    }
  });

  it("asked of a pool that is ending, though every connection is in use", async () => {
    const pool = POOLS.runtime(capture().logger);
    let ended: Promise<void> | undefined;
    await whileHeld(pool, async () => {
      ended = pool.end();
      const failure = await failureOf(pool);
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(ServiceBusyError);
    });
    await ended;
  });
});

// Every signed request asks the database twice before its route: the company's status, then the
// user. Where neither could be asked for want of a connection the request is refused as busy;
// any other failure of them stays 500. No handler runs either way, and nothing is remembered.

type Fault = "none" | "pool full" | "broken connection";
type Check = "tenant status" | "user authority";

async function signedApp(check: Check) {
  const { lines, logger } = capture();
  const pool = createRuntimePool({ settings: testDatabase().app, logger, expectedRole: "ledger_app", max: 1 });
  const state = { fault: "none" as Fault, handled: 0, release: () => {}, holder: Promise.resolve() };

  /** Ends this unit's own connection, so that the unit fails as with any connection lost. */
  const breakConnection = (uow: UnitOfWork) => uow.tx.execute(sql`SELECT pg_terminate_backend(pg_backend_pid())`);
  /** Takes the pool's one connection and keeps it until `release`. */
  const hold = () => {
    state.holder = pool.withClient(() => new Promise<void>((done) => (state.release = done)));
  };

  const probe: ModuleRegistration = {
    name: "probe",
    apiRouters: { "/__probe": () => Router().get("/x", (_req, res) => void (state.handled++, res.json({ ok: true }))) },
  };
  const tenant: ModuleRegistration = {
    name: "tenant",
    providesPorts: [
      bind(tenantStatusPort, () => ({
        getStatus: async () => "active" as const,
        getStatusAndVersion: async (uow: UnitOfWork) => {
          if (check === "tenant status" && state.fault === "broken connection") await breakConnection(uow);
          // Waits for the connection this unit holds, so it is next in the queue: ahead of the
          // user authority check.
          if (check === "user authority" && state.fault === "pool full") hold();
          return { status: "active" as const, lifecycleVersion: 1 };
        },
      })),
    ],
  };
  const identity: ModuleRegistration = {
    name: "identity",
    providesPorts: [
      bind(userAuthorityPort, () => ({
        check: async (uow: UnitOfWork) => {
          if (check === "user authority" && state.fault === "broken connection") await breakConnection(uow);
          return { status: "active" as const, role: "pm" as const, session: { live: true, tenantLifecycleVersion: 1 } };
        },
        lockAndConfirm: async () => undefined,
      })),
    ],
  };

  const config = loadApiConfig(
    { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: readTestDatabaseInputs().appTestUrl, ...testKeyEnv() },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("expected full mode");
  const auth = await importAuthKeys(config);
  const app = createApiApp({ config, logger, db: pool, auth, modules: [probe, tenant, identity] });
  const token = await signPlatformToken(
    { sub: randomUUID(), company_id: randomUUID(), sid: randomUUID(), role: "pm", email: "pm@example.test" },
    auth.platform,
  );
  const get = () => supertest(app).get("/api/v1/__probe/x").set("Authorization", `Bearer ${token}`);
  return { pool, lines, state, get, hold };
}

const poolWaits = (lines: readonly string[]) => lines.filter((line) => line.includes("PoolBusyError"));

describe.each(["tenant status", "user authority"] as const)("a signed request whose %s check", (check) => {
  it("finds no connection free is 503, reaches no handler, and passes once one is", async () => {
    const { pool, lines, state, get, hold } = await signedApp(check);
    try {
      state.fault = "pool full";
      if (check === "tenant status") hold();
      const res = await get();
      expect([res.status, res.body.error?.code, res.headers["retry-after"]]).toEqual([503, "SERVICE_BUSY", "5"]);
      expect([state.handled, poolWaits(lines).length]).toEqual([0, 1]);
      state.release();
      await state.holder;
      state.fault = "none";
      expect([(await get()).status, state.handled]).toEqual([200, 1]);
    } finally {
      state.release();
      await pool.end();
    }
  }, 30_000);

  it("loses its connection is 500, reaches no handler, and passes afterwards", async () => {
    const { pool, lines, state, get } = await signedApp(check);
    try {
      state.fault = "broken connection";
      const res = await get();
      expect([res.status, res.body.error?.code, res.headers["retry-after"]]).toEqual([500, "INTERNAL_ERROR", undefined]);
      expect([state.handled, poolWaits(lines).length]).toEqual([0, 0]);
      state.fault = "none";
      expect([(await get()).status, state.handled]).toEqual([200, 1]);
    } finally {
      await pool.end();
    }
  }, 30_000);
});
