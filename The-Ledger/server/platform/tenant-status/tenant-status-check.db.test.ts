import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import { sql } from "drizzle-orm";
import { Router } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { signPlatformToken } from "../auth/jwt";
import { importAuthKeys } from "../auth/keys";
import { createLogger } from "../logging/logger";
import { startApi, type RunningApi } from "../process/start-api";
import { tenantStatusPort, type TenantStatusPort } from "../registry/platform-ports";
import { bind } from "../registry/ports";
import type { ModuleRegistration } from "../registry/types";
import { createSystemContext } from "../system";
import { createTestPools, testDatabase, type TestPools } from "../testing";

// PA-02 (A4c) against the database: the real lookup unit fails closed on a lock timeout and on an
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

const pem = (() => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
})();

const blockedQuery = sql`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;

async function api(url: string, port: TenantStatusPort) {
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
    modules: [probe, { name: "tenant", providesPorts: [bind(tenantStatusPort, () => port)] }],
    env: {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: url,
      JWT_PRIVATE_KEY: pem.privateKey,
      JWT_PUBLIC_KEY: pem.publicKey,
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      API_LOCK_TIMEOUT_MS: "300",
      TENANT_STATUS_CACHE_MS: "5000",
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
    { sub: randomUUID(), company_id: randomUUID(), role: "ceo", email: "ceo@example.test" },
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
    const { get, lines } = await api(appUrl(), {
      async getStatus(uow) {
        await uow.tx.execute(blockedQuery);
        return "active";
      },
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
    const { get } = await api(appUrl(), { getStatus: async () => "active" });
    await holdingLock(async () => {
      const res = await get("blocked");
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("SERVICE_BUSY");
    });
  });

  it("a pool that cannot connect is a 500", async () => {
    const url = new URL(appUrl());
    url.port = "1";
    const { get, lines } = await api(url.toString(), { getStatus: async () => "active" });
    const res = await get("x");
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: "INTERNAL_ERROR", details: {} });
    expect(lines.join("\n")).toContain("The tenant status lookup failed");
  });
});
