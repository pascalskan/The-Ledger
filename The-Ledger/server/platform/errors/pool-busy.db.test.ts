import express from "express";
import supertest from "supertest";
import { describe, expect, it } from "vitest";
import { createOwnerPool, createRuntimePool, type DbPool } from "../db/client";
import { isInfrastructureError } from "../events/outbox-worker";
import { createLogger } from "../logging/logger";
import { testDatabase } from "../testing/index";
import { createErrorHandler } from "./error-handler";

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
