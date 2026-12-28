import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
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

// The routes of part 3.2 over HTTP: who is let in, the shape of each answer, and a bad value's `400`.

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

async function tokenOf(who: Person) {
  // The API asks Identity whether the token's session is still live.
  const sid = randomUUID();
  await h.owner(
    `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
     SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
    [sid, who.companyId, who.userId],
  );
  return signPlatformToken(
    { sub: who.userId, company_id: who.companyId, role: who.role, email: "x@example.invalid", sid },
    auth.platform,
  );
}

async function call(who: Person, method: Method, path: string, body?: object) {
  const token = await tokenOf(who);
  const request = supertest(app)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
  return body === undefined ? request : request.send(body);
}

/** A POST with exactly these headers: supertest always states a length. */
async function post(server: Server, who: Person, path: string, headers: Record<string, string>, body?: string) {
  const token = await tokenOf(who);
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const sent = httpRequest(
      {
        port: (server.address() as AddressInfo).port,
        method: "POST",
        path: `/api/v1${path}`,
        headers: { ...headers, Authorization: `Bearer ${token}` },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode!, body: text }));
      },
    );
    sent.on("error", reject);
    // With no body and no such header, neither goes on the wire.
    if (body === undefined && headers["Content-Length"] === undefined) {
      sent.removeHeader("content-length");
      sent.removeHeader("transfer-encoding");
    }
    sent.end(body);
  });
}

describe("removing a worker over HTTP", () => {
  it("refuses a body that is not JSON, with nothing written, and takes an absent or empty one", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const assigned = async () => (await w.assign(c.pm, jobId, c.worker.userId)).assignment.assignmentId;
    const server = app.listen(0);
    try {
      const path = `/jobs/${jobId}/assignments/${await assigned()}/remove`;
      const before = await w.state(c);
      for (const [type, body] of [
        ["text/plain", '{"graceDays":0}'],
        ["application/x-www-form-urlencoded", "graceDays=0"],
      ] as const) {
        for (const framing of [["Content-Length", String(body.length)], ["Transfer-Encoding", "chunked"]] as const) {
          const res = await post(server, c.pm, path, { "Content-Type": type, [framing[0]]: framing[1] }, body);
          expect([type, res.status]).toEqual([type, 400]);
          expect(res.body).toContain("Send the details as JSON.");
        }
      }
      expect(await w.state(c)).toEqual(before);
      expect((await post(server, c.pm, path, {})).status).toBe(200);
      const next = `/jobs/${jobId}/assignments/${await assigned()}/remove`;
      expect((await post(server, c.pm, next, { "Content-Length": "0" })).status).toBe(200);
    } finally {
      server.close();
    }
  });
});

describe("the routes of jobs, the schedule and a worker's jobs", () => {
  it("answer each role with its own shape", async () => {
    const c = await w.company();
    const jobId = uuid();
    const made = await call(c.pm, "post", "/jobs", {
      jobId, siteId: c.siteId, clientId: c.clientId, title: "Rewire", assignedPmId: c.pm.userId, scheduledDate: on(10),
    });
    expect([made.status, made.body.data.jobId]).toEqual([201, jobId]);
    const ok = async (who: Person, method: Method, path: string, sent?: object, status = 200) => {
      const res = await call(who, method, path, sent);
      expect([path, res.status, res.body.error]).toEqual([path, status, undefined]);
      return res.body.data;
    };
    await ok(c.pm, "get", "/jobs");
    await ok(c.pm, "get", `/jobs/${jobId}`);
    await ok(c.pm, "patch", `/jobs/${jobId}`, { title: "Renamed" });
    await ok(c.pm, "post", `/jobs/${jobId}/dates`, { scheduledDate: on(11), scheduledEndDate: null });
    const assigned = await ok(c.pm, "post", `/jobs/${jobId}/assignments`, { workerId: c.worker.userId }, 201);
    const base = `/jobs/${jobId}/assignments/${assigned.assignmentId}`;
    expect(await ok(c.ceo, "post", `${base}/rate`, { rate: "9.00" })).toMatchObject({ overrideRate: "9.00" });
    expect(Object.keys((await ok(c.pm, "get", `/jobs/${jobId}/assignments`))[0])).not.toContain("overrideRate");
    await ok(c.pm, "post", `/jobs/${jobId}/schedule`, {});
    await w.force(jobId, "active");
    await ok(c.pm, "post", `/jobs/${jobId}/pending-closure`, {});
    await ok(c.pm, "post", `/jobs/${jobId}/reopen`, {});
    await ok(c.ceo, "post", `/jobs/${jobId}/pm`, { assignedPmId: c.otherPm.userId });
    expect(await ok(c.pm, "get", `/schedule?from=${on(1)}&to=${on(31)}`)).toHaveLength(1);
    expect(await ok(c.worker, "get", `/workers/me/jobs?from=${on(1)}&to=${on(31)}`)).toHaveLength(1);
    await ok(c.worker, "get", `/workers/me/jobs/${jobId}`);
    await ok(c.ceo, "post", `${base}/remove`);
    await w.force(jobId, "pending_closure", "closed");
    await ok(c.ceo, "post", `/sites/${c.siteId}/archive`);
    await ok(c.worker, "get", "/workers/me");
  });

  it("refuse the wrong role, and name the field of a bad value", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const good = {
      jobId: uuid(), siteId: c.siteId, clientId: c.clientId, title: "Rewire", assignedPmId: c.pm.userId,
      scheduledDate: on(10),
    };
    for (const [who, method, path] of [
      [c.worker, "get", "/jobs"],
      [c.worker, "get", "/schedule"],
      [c.pm, "get", "/workers/me/jobs"],
      [c.pm, "post", `/jobs/${jobId}/pm`],
      [c.pm, "post", `/sites/${c.siteId}/archive`],
    ] as const) {
      expect([path, (await call(who, method, path)).status]).toEqual([path, 403]);
    }
    const clash = { overrideConflicts: [{ workerId: uuid(), jobId: "x" }] };
    const bad: [string, Method, string, object | undefined, string][] = [
      ["jobId", "post", "/jobs", { ...good, jobId: "x" }, "jobId"],
      ["title", "post", "/jobs", { ...good, title: "" }, "title"],
      ["description", "post", "/jobs", { ...good, description: "a\u0000b" }, "description"],
      ["date", "post", "/jobs", { ...good, scheduledDate: "0000-01-01" }, "scheduledDate"],
      ["end", "post", "/jobs", { ...good, scheduledEndDate: on(9) }, "scheduledEndDate"],
      ["path", "get", "/jobs/x", undefined, "jobId"],
      ["status", "get", "/jobs?status=x", undefined, "status"],
      ["worker", "post", `/jobs/${jobId}/assignments`, { workerId: "x" }, "workerId"],
      ["assignment", "post", `/jobs/${jobId}/assignments/x/remove`, undefined, "assignmentId"],
      ["from", "get", `/schedule?from=x&to=${on(1)}`, undefined, "from"],
      ["to", "get", `/schedule?from=${on(1)}&to=x`, undefined, "to"],
      // The three commands that take shown clashes (§4.5).
      ["clash on assign", "post", `/jobs/${jobId}/assignments`, { workerId: uuid(), ...clash }, "overrideConflicts"],
      ["clash on dates", "post", `/jobs/${jobId}/dates`, { scheduledDate: on(10), scheduledEndDate: null, ...clash }, "overrideConflicts"],
      ["clash on reopen", "post", `/jobs/${jobId}/reopen`, clash, "overrideConflicts"],
    ];
    for (const [what, method, path, sent, field] of bad) {
      const res = await call(c.ceo, method, path, sent);
      expect([what, res.status, Object.keys(res.body.error.details)]).toEqual([what, 400, [field]]);
    }
  });
});

describe("the routes of cancellation and requests", () => {
  it("answer the PM and the CEO with their own shapes", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    await w.assign(c.pm, jobId, c.worker.userId);
    await w.force(jobId, "scheduled", "active");
    const rateRequest = { requestId: uuid(), kind: "special", jobId, workerId: c.worker.userId, amount: "8.00" };
    const made = await call(c.pm, "post", "/rate-requests", rateRequest);
    expect([made.status, made.body.data?.status]).toEqual([201, "pending"]);
    expect((await call(c.pm, "post", "/rate-requests", rateRequest)).status).toBe(200);
    const own = (await call(c.pm, "get", `/rate-requests/${rateRequest.requestId}`)).body.data;
    expect(own).not.toHaveProperty("current");
    const current = (await call(c.ceo, "get", `/rate-requests/${rateRequest.requestId}`)).body.data.current;
    expect(current).toEqual({
      normalRateId: expect.any(String), normalRate: "7391.17", specialRateRowId: null, specialRate: null,
    });
    await call(c.pm, "post", "/rate-requests", { ...rateRequest, requestId: uuid(), kind: "normal" });
    const page = await call(c.pm, "get", "/rate-requests?status=pending&limit=1");
    expect(page.body.data).toHaveLength(1);
    const next = await call(c.pm, "get", `/rate-requests?limit=1&cursor=${page.body.pagination.nextCursor}`);
    expect([next.status, next.body.data?.length]).toEqual([200, 1]);
    expect((await call(c.pm, "post", `/rate-requests/${rateRequest.requestId}/approve`, {})).status).toBe(403);
    expect((await call(c.ceo, "post", "/rate-requests", rateRequest)).status).toBe(403);
    const approved = await call(c.ceo, "post", `/rate-requests/${rateRequest.requestId}/approve`, {
      normalRateId: current.normalRateId, specialRateRowId: null,
    });
    expect([approved.status, approved.body.data?.status]).toEqual([200, "approved"]);

    const cancellation = { requestId: uuid(), jobId, reason: "Client pulled out" };
    const base = `/cancellation-requests/${cancellation.requestId}`;
    expect((await call(c.pm, "post", "/cancellation-requests", cancellation)).status).toBe(201);
    expect((await call(c.ceo, "get", base)).body.data.current.jobStatus).toBe("active");
    expect((await call(c.pm, "get", "/cancellation-requests")).body.data).toHaveLength(1);
    expect((await call(c.pm, "post", `${base}/withdraw`, { note: "x" })).status).toBe(400);
    expect((await call(c.pm, "post", `${base}/withdraw`, {})).body.data.status).toBe("withdrawn");

    const cancelled = await call(c.ceo, "post", `/jobs/${jobId}/cancel`, { reason: "Over", acknowledgedLosses: [] });
    expect([cancelled.status, cancelled.body.data?.status]).toEqual([200, "cancelled"]);
    const bad = await call(c.ceo, "post", `/jobs/${jobId}/cancel`, { acknowledgedLosses: ["x"] });
    expect(bad.status).toBe(400);
    const cursor = Buffer.from(
      JSON.stringify({ requestedAt: "0000-01-01T00:00:00.000000Z", requestId: uuid() }),
    ).toString("base64url");
    expect((await call(c.ceo, "get", `/rate-requests?cursor=${cursor}`)).status).toBe(400);
  });

  it("says when to try again after the limit", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    await w.assign(c.pm, jobId, c.worker.userId);
    await w.force(jobId, "scheduled", "active");
    await h.owner(
      `INSERT INTO operational.cancellation_requests
         (company_id, request_id, job_id, reason, requested_by, requested_at, status, decided_by, decided_at)
       SELECT $1, gen_random_uuid(), $2, 'old', $3, now() - interval '1 hour', 'declined', $4, now()
         FROM generate_series(1, 50)`,
      [c.companyId, jobId, c.pm.userId, c.ceo.userId],
    );
    const res = await call(c.pm, "post", "/cancellation-requests", { requestId: uuid(), jobId, reason: "Again" });
    expect([res.status, res.body.error?.code]).toEqual([429, "REQUEST_LIMIT"]);
    expect(res.headers["retry-after"]).toBe(String(res.body.error.details.retryAfterSeconds));
  });
});

describe("the routes of milestones and deliverables", () => {
  it.each([
    ["milestones", "milestoneId", "upcoming", "completed", { targetDate: "2031-02-01", completedDate: null }],
    ["deliverables", "deliverableId", "pending", "approved", { issuedDate: null }],
  ] as const)("add, edit, list and remove %s for managers alone", async (path, idField, first, next, dates) => {
    const c = await w.company();
    const jobId = await w.job(c);
    const base = `/jobs/${jobId}/${path}`;
    const itemId = uuid();
    const body = { [idField]: itemId, title: "Roof", status: first };
    const made = await call(c.pm, "post", base, body);
    expect(made.status).toBe(201);
    expect(made.body.data).toEqual({
      ...body,
      ...Object.fromEntries(Object.keys(dates).map((key) => [key, null])),
      jobId,
      description: null,
      removedAt: null,
    });
    expect((await call(c.pm, "post", base, body)).status).toBe(200);
    expect((await call(c.ceo, "patch", `${base}/${itemId}`, { status: next })).body.data.status).toBe(next);
    const listed = await call(c.pm, "get", `${base}?limit=1`);
    expect([listed.status, listed.body.data.length, listed.body.pagination.nextCursor]).toEqual([200, 1, null]);
    const bad = await call(c.pm, "patch", `${base}/${itemId}`, { status: "done" });
    expect([bad.status, Object.keys(bad.body.error.details)]).toEqual([400, ["status"]]);
    // Every field of these two lists is named when it is refused.
    for (const [sent, field] of [
      [{ ...body, [idField]: "x" }, idField],
      ...Object.keys(dates).map((date) => [{ ...body, [idField]: uuid(), [date]: "x" }, date] as const),
    ] as const) {
      const res = await call(c.pm, "post", base, sent);
      expect([res.status, Object.keys(res.body.error.details)]).toEqual([400, [field]]);
    }
    // A key not of this list is refused on the body; a field of it, by name.
    const foreign = path === "milestones" ? "issuedDate" : "targetDate";
    for (const [sent, field] of [
      [{ extra: 1 }, "body"],
      [{ jobId }, "body"],
      [{ [idField]: itemId }, "body"],
      [{ [foreign]: "2031-02-01" }, "body"],
      [{ title: null }, "title"],
      [{ status: null }, "status"],
    ] as const) {
      const res = await call(c.pm, "patch", `${base}/${itemId}`, sent);
      expect([sent, res.status, Object.keys(res.body.error.details)]).toEqual([sent, 400, [field]]);
    }
    expect((await call(c.pm, "post", `${base}/${itemId}/remove`, { extra: 1 })).status).toBe(400);
    expect((await call(c.pm, "post", `${base}/${itemId}/remove`)).body.data.removedAt).toEqual(expect.any(String));
    for (const answer of [
      await call(c.worker, "get", base),
      await call(c.worker, "post", base, body),
      await call(c.worker, "patch", `${base}/${itemId}`, {}),
      await call(c.worker, "post", `${base}/${itemId}/remove`),
    ]) {
      expect(answer.status).toBe(403);
    }
  });
});
