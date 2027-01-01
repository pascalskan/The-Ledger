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
import { operationalHarness, portFakes, type Person } from "./use-case-harness.test";

// The routes of §6 over HTTP, on the registration the API builds and as ledger_app.

const h = operationalHarness();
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

const id = ":id";
const CEO_ONLY: readonly (readonly [Method, string])[] = [
  ["post", `/sites/${id}/pm`],
  ["post", "/workers"],
  ["post", `/workers/${id}/classification`],
  ["post", `/workers/${id}/rate`],
  ["patch", `/workers/${id}`],
  ["post", `/workers/managers/${id}`],
];
const MANAGERS: readonly (readonly [Method, string])[] = [
  ["get", "/clients"],
  ["post", "/clients"],
  ["get", `/clients/${id}`],
  ["patch", `/clients/${id}`],
  ["post", `/clients/${id}/status`],
  ["get", `/clients/${id}/previous-addresses`],
  ["get", "/sites"],
  ["post", "/sites"],
  ["get", `/sites/${id}`],
  ["patch", `/sites/${id}`],
  ["post", `/sites/${id}/status`],
  ["get", `/sites/${id}/previous-addresses`],
  ["post", `/sites/${id}/contacts`],
  ["patch", `/sites/${id}/contacts/${id}`],
  ["post", `/sites/${id}/contacts/${id}/remove`],
  ["get", "/workers"],
  ["get", "/workers/assignable"],
  ["get", "/workers/managers"],
  ["get", `/workers/${id}`],
];

describe("the role of each route", () => {
  it("refuses the wrong role before it looks at the path or body", async () => {
    const c = await h.company();
    const bad = (path: string) => path.replaceAll(id, "not-an-id");
    for (const [method, path] of CEO_ONLY) {
      for (const who of [c.pm, c.worker]) expect([path, (await call(who, method, bad(path))).status]).toEqual([path, 403]);
    }
    for (const [method, path] of MANAGERS) {
      expect([path, (await call(c.worker, method, bad(path))).status]).toEqual([path, 403]);
    }
    for (const who of [c.ceo, c.pm]) expect((await call(who, "get", "/workers/me")).status).toBe(403);
    expect((await call(c.worker, "get", "/workers/me")).body).toEqual({ data: { profileLabel: null } });
  });

  it("answers 400 for an id that is not one, on every route that takes one", async () => {
    const c = await h.company();
    for (const [method, path] of [...CEO_ONLY, ...MANAGERS].filter(([, p]) => p.includes(id))) {
      const answer = await call(c.ceo, method, path.replaceAll(id, "not-an-id"), method === "get" ? undefined : {});
      const fields = Object.keys(answer.body.error?.details ?? {});
      expect([path, answer.status]).toEqual([path, 400]);
      // The id is refused, or a body that `{}` does not fill; the reads and removal have only the id.
      if (method === "get" || path.endsWith("/remove")) expect(fields.join()).toMatch(/Id$/);
    }
  });
});

describe("the routes end to end", () => {
  it("answer 201, then 200, with the listed keys and no rate for a PM", async () => {
    const c = await h.company();
    const clientId = randomUUID();
    const siteId = randomUUID();
    const contactId = randomUUID();
    const body = { clientId, name: "Acme", billingAddress: "Old road" };
    const first = await call(c.ceo, "post", "/clients", body);
    expect([first.status, Object.keys(first.body.data).sort()]).toEqual([
      201,
      [
        "billingAddress", "clientId", "createdAt", "email", "mayChange", "name", "paymentTermsDays", "phone",
        "status", "updatedAt",
      ],
    ]);
    expect((await call(c.ceo, "post", "/clients", body)).status).toBe(200);
    await call(c.ceo, "patch", `/clients/${clientId}`, { billingAddress: "New road" }).then((r) => expect(r.status).toBe(200));
    const old = await call(c.pm, "get", `/clients/${clientId}/previous-addresses`);
    expect(old.body.data).toEqual([expect.objectContaining({ billingAddress: "Old road" })]);

    const address = { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" };
    const site = await call(c.ceo, "post", "/sites", {
      siteId, clientId, name: "Depot", siteType: "office", address, assignedPmId: c.pm.userId,
    });
    expect([site.status, "contacts" in site.body.data]).toEqual([201, false]);
    const contact = await call(c.pm, "post", `/sites/${siteId}/contacts`, { contactId, kind: "site", name: "Sam" });
    expect(contact.status).toBe(201);
    const extra = await call(c.pm, "post", `/sites/${siteId}/contacts/${contactId}/remove`, { reason: "x" });
    expect(extra.status).toBe(400);
    expect((await call(c.pm, "post", `/sites/${siteId}/contacts/${contactId}/remove`)).status).toBe(200);
    const one = await call(c.pm, "get", `/sites/${siteId}`);
    expect(one.body.data.contacts).toEqual([expect.objectContaining({ contactId })]);
    expect((await call(c.pm, "get", "/sites?limit=1")).body.pagination).toMatchObject({ hasMore: false, limit: 1 });

    const workerId = c.worker.userId;
    const made = await call(c.ceo, "post", "/workers", { userId: workerId, classification: "employee", rate: "7391.17" });
    expect([made.status, made.body.data.baseRate]).toEqual([201, "7391.17"]);
    for (const path of ["/workers", `/workers/${workerId}`, "/workers/assignable", "/workers/managers"]) {
      const answer = await call(c.pm, "get", path);
      expect([path, answer.status]).toEqual([path, 200]);
      expect(JSON.stringify(answer.body)).not.toMatch(/rate|(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/i);
    }
    expect((await call(c.ceo, "post", `/workers/${workerId}/rate`, { rate: "8" })).body.data.baseRate).toBe("8.00");
    expect((await call(c.ceo, "post", `/workers/managers/${c.pm.userId}`, { profileLabel: "North" })).status).toBe(200);
  });

  it("answers 400 for a cursor time PostgreSQL would refuse, and takes the first year it has", async () => {
    const c = await h.company();
    const clientId = randomUUID();
    await call(c.ceo, "post", "/clients", { clientId, name: "Acme" });
    const at = async (replacedAt: string) => {
      const cursor = Buffer.from(JSON.stringify({ replacedAt, addressId: randomUUID() })).toString("base64url");
      return (await call(c.ceo, "get", `/clients/${clientId}/previous-addresses?cursor=${cursor}`)).status;
    };
    expect(await at("0000-01-01T00:00:00.000000Z")).toBe(400);
    expect(await at("0000-12-31T23:59:59.999999Z")).toBe(400);
    expect(await at("0001-01-01T00:00:00.000000Z")).toBe(200);
    expect(await at("9999-12-31T23:59:59.999999Z")).toBe(200);
  });

  it("takes a query on a list only", async () => {
    const c = await h.company();
    const unknown = randomUUID();
    for (const [who, method, path] of [
      [c.ceo, "get", `/clients/${unknown}`],
      [c.pm, "get", `/sites/${unknown}`],
      [c.pm, "get", `/workers/${unknown}`],
      [c.worker, "get", "/workers/me"],
      [c.ceo, "post", "/clients"],
    ] as const) {
      const answer = await call(who, method, `${path}?managerUnavailable=true`, method === "post" ? {} : undefined);
      expect([path, answer.status, Object.keys(answer.body.error.details)]).toEqual([path, 400, ["query"]]);
    }
    expect((await call(c.worker, "post", "/clients?x=1", {})).status).toBe(403);
  });

  it("answers each kind of refusal with its code", async () => {
    const [c, b] = [await h.company(), await h.company()];
    const clientId = randomUUID();
    await call(c.ceo, "post", "/clients", { clientId, name: "Acme" });
    const code = async (answer: ReturnType<typeof call>) => {
      const { status, body } = await answer;
      return [status, body.error?.code];
    };
    expect(await code(call(c.pm, "post", "/clients", { clientId, name: "Acme" }))).toEqual([409, "ID_IN_USE"]);
    expect(await code(call(c.pm, "patch", `/clients/${clientId}`, { name: "N" }))).toEqual([403, "FORBIDDEN"]);
    expect(await code(call(b.ceo, "get", `/clients/${clientId}`))).toEqual([404, "NOT_FOUND"]);
    expect(await code(call(c.ceo, "post", "/clients", { clientId: randomUUID(), name: "" }))).toEqual([
      400,
      "VALIDATION_ERROR",
    ]);
    expect(await code(call(c.ceo, "get", "/clients?name=x"))).toEqual([400, "VALIDATION_ERROR"]);
    expect(await code(call(c.ceo, "post", "/clients"))).toEqual([400, "VALIDATION_ERROR"]);
    expect(await code(call(c.ceo, "post", `/workers/managers/${c.worker.userId}`, { profileLabel: null }))).toEqual([
      422,
      "NOT_ELIGIBLE",
    ]);
  });
});

describe("POST /limit-lifts (§4.15)", () => {
  it("is the CEO's, and asks Identity's own check, whose refusal is its own", async () => {
    const c = await h.company();
    const sent = { liftId: randomUUID(), userId: c.worker.userId };
    const answer = async (who: Person, body: object) => {
      const res = await call(who, "post", "/limit-lifts", body);
      return [res.status, res.body.error?.code];
    };
    expect(await answer(c.pm, {})).toEqual([403, "FORBIDDEN"]);
    expect(await answer(c.ceo, { ...sent, liftId: "7" })).toEqual([400, "VALIDATION_ERROR"]);
    expect(await answer(c.ceo, { ...sent, userId: randomUUID() })).toEqual([404, "NOT_FOUND"]);
    expect(await answer(c.ceo, sent)).toEqual([403, "PASSWORD_REQUIRED"]);
    expect(await h.owner("SELECT 1 FROM operational.limit_lifts WHERE company_id = $1", [c.companyId])).toEqual([]);

    // A lift already made answers a repeat with no password.
    await h.owner(
      "INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by) VALUES ($1, $2, $3, $4)",
      [c.companyId, sent.liftId, sent.userId, c.ceo.userId],
    );
    const res = await call(c.ceo, "post", "/limit-lifts", sent);
    expect([res.status, res.body.data]).toEqual([
      200,
      {
        liftId: sent.liftId,
        userId: c.worker.userId,
        liftedBy: { userId: c.ceo.userId, displayName: "Ada", archived: false },
        liftedAt: expect.any(String),
      },
    ]);
  });
});
