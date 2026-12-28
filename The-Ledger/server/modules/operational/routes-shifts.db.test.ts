import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createApiApp,
  createLogger,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  signPlatformToken,
  type AuthKeys,
  type TestPools,
} from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { tenantModule } from "../tenant";
import { createOperationalModule } from "./index";
import { jobWorld, on } from "./jobs-fixture.test";
import { operationalHarness, portFakes, uuid, type Person } from "./use-case-harness.test";

// The routes of part 3.3 over HTTP: who is let in, the shape of each answer, and a bad value's `400`.

const h = operationalHarness();
const w = jobWorld(h);
let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
let auth: AuthKeys;

beforeAll(async () => {
  pools = createTestPools();
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = loadApiConfig(
    {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: readTestDatabaseInputs().appTestUrl,
      JWT_PRIVATE_KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      APP_ORIGIN: "http://localhost:5000",
      TWO_FACTOR_KEYS: `k1:${randomBytes(32).toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("the API tests need full mode");
  auth = await importAuthKeys(config);
  const logger = createLogger({ service: "api", level: "fatal" });
  const registries = buildRegistries({
    modules: [createIdentityModule({ provideCeoReentry: true }), tenantModule, createOperationalModule(portFakes())],
    process: "api",
    pool: pools.app,
    logger,
    nodeEnv: "test",
    defaultLockTimeoutMs: 5000,
    tokenKeys: auth.platform,
    twoFactorKeys: config.twoFactorKeys,
    appOrigin: "http://localhost:5000",
    emailTransport: noProviderEmailTransport,
  });
  app = createApiApp({ config, logger, db: pools.app, auth, registries });
});
afterAll(async () => {
  await pools.end();
});

type Method = "get" | "post" | "patch";

async function call(who: Person, method: Method, path: string, body?: object) {
  // The API asks Identity whether the token's session is still live.
  const sid = randomUUID();
  await h.owner(
    `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
     SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
    [sid, who.companyId, who.userId],
  );
  const token = await signPlatformToken(
    { sub: who.userId, company_id: who.companyId, role: who.role, email: "x@example.invalid", sid },
    auth.platform,
  );
  const request = supertest(app)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
  return body === undefined ? request : request.send(body);
}

const ago = (hours: number) => new Date(Math.floor(Date.now() / 1000) * 1000 - hours * 3_600_000).toISOString();

const ok = async (who: Person, method: Method, path: string, sent?: object, status = 200) => {
  const res = await call(who, method, path, sent);
  expect([path, res.status, res.body.error]).toEqual([path, status, undefined]);
  return res.body.data;
};

describe("the routes of shifts and held hours", () => {
  it("answer each role with its own shape", async () => {
    const c = await w.company();
    const jobId = await w.job(c, { scheduledDate: on(20) });
    await w.assign(c.pm, jobId, c.worker.userId);
    await w.force(jobId, "scheduled");
    const shiftId = uuid();
    const sent = { shiftId, jobId, startedAt: ago(3), offlineQueued: false };
    await ok(c.worker, "post", "/workers/me/shifts", sent, 201);
    await ok(c.worker, "post", "/workers/me/shifts", sent, 200);
    await ok(c.worker, "post", `/workers/me/shifts/${shiftId}/end`, {
      endedAt: ago(2), breakMinutes: 0, offlineQueued: false, notes: "Done", deviceId: "phone",
    });
    expect(await ok(c.worker, "get", "/workers/me/shifts?status=ended&limit=1")).toHaveLength(1);
    expect(await ok(c.pm, "get", `/jobs/${jobId}/shifts`)).toHaveLength(1);
    const typed = uuid();
    const entry = {
      shiftId: typed, workerId: c.worker.userId, startedAt: ago(6), endedAt: ago(5), breakMinutes: 0, reason: "Flat",
    };
    await ok(c.pm, "post", `/jobs/${jobId}/shifts`, entry, 201);
    const open = uuid();
    await ok(c.worker, "post", "/workers/me/shifts", { ...sent, shiftId: open, startedAt: ago(1) }, 201);
    await ok(c.pm, "post", `/jobs/${jobId}/shifts/${open}/close`, { endedAt: ago(0), breakMinutes: 0, reason: "Left" });
    await w.force(jobId, "pending_closure", "closed");
    const late = uuid();
    expect(await ok(c.pm, "post", `/jobs/${jobId}/shifts`, { ...entry, shiftId: late }, 201)).toMatchObject({
      status: "held",
    });
    await ok(c.worker, "get", "/workers/me/shifts");
    expect(await ok(c.pm, "get", "/held-hours?status=held")).toHaveLength(1);
    expect(Object.keys(await ok(c.pm, "get", `/held-hours/${late}`))).not.toContain("rate");
    expect(await ok(c.ceo, "get", `/held-hours/${late}`)).toMatchObject({ rate: "7391.17" });
    // The fake refuses an acceptance, as the Review Centre does until approvals exist.
    const accept = await call(c.ceo, "post", `/held-hours/${late}/accept`, { reason: "Yes" });
    expect([accept.status, accept.body.error.code]).toEqual([503, "APPROVAL_UNAVAILABLE"]);
    expect(await ok(c.ceo, "post", `/held-hours/${late}/decline`, { reason: "No" })).toMatchObject({
      status: "declined",
    });
  });

  it("refuse the wrong role, and name the field of a bad value", async () => {
    const c = await w.company();
    const jobId = await w.job(c, { scheduledDate: on(21) });
    const id = uuid();
    for (const [who, method, path] of [
      [c.worker, "get", `/jobs/${jobId}/shifts`],
      [c.worker, "get", "/held-hours"],
      [c.pm, "get", "/workers/me/shifts"],
      [c.pm, "post", "/workers/me/shifts"],
      [c.pm, "post", `/held-hours/${id}/accept`],
      [c.pm, "post", `/held-hours/${id}/decline`],
    ] as const) {
      expect([path, (await call(who, method, path)).status]).toEqual([path, 403]);
    }
    const start = { shiftId: id, jobId, startedAt: ago(1), offlineQueued: false };
    const bad: [string, object, string][] = [
      ["/workers/me/shifts", { ...start, shiftId: "x" }, "shiftId"],
      ["/workers/me/shifts", { ...start, startedAt: "yesterday" }, "startedAt"],
      ["/workers/me/shifts", { ...start, startedAt: "0001-01-01T00:00:00+23:00" }, "startedAt"],
      ["/workers/me/shifts", { ...start, endedAt: "x" }, "endedAt"],
      ["/workers/me/shifts", { ...start, breakMinutes: 0 }, "body"],
      ["/workers/me/shifts", { ...start, rate: "1.00" }, "body"],
      ["/workers/me/shifts", { ...start, endedAt: ago(0), breakMinutes: -1 }, "breakMinutes"],
      ["/workers/me/shifts", { ...start, deviceId: "" }, "deviceId"],
      [`/workers/me/shifts/${id}/end`, { endedAt: ago(0), breakMinutes: 0 }, "offlineQueued"],
    ];
    for (const [path, body, field] of bad) {
      const res = await call(c.worker, "post", path, body);
      expect([field, res.status, Object.keys(res.body.error.details ?? {})]).toEqual([field, 400, [field]]);
    }
    const held = await call(c.ceo, "post", `/held-hours/${id}/accept`, { reason: "y", confirmedOverlaps: ["x"] });
    expect([held.status, Object.keys(held.body.error.details)]).toEqual([400, ["confirmedOverlaps"]]);
    expect((await call(c.ceo, "get", `/held-hours/${id}`)).status).toBe(404);
  });
});
