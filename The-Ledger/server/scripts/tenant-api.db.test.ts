import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTenantAdmin } from "../modules/tenant/admin";
import { tenantModule } from "../modules/tenant/index";
import { openScriptRuntime, type ScriptRuntime } from "../platform/system/index";
import {
  bind,
  createApiApp,
  createLogger,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  readTestDatabaseInputs,
  signPlatformToken,
  signPortalToken,
  userAuthorityPort,
  type AuthKeys,
  type TestPools,
  type UnitOfWork,
  type UserAuthorityPort,
} from "../platform/testing/index";
import { statementsDuring } from "./tenant-statement-spy";

// The configuration API (Phase 1 spec §6, §9: G1-18, G1-25, G1-40 to G1-45) over HTTP, on the
// API's own settings as ledger_app.

let pools: TestPools;
let runtime: ScriptRuntime;
let keys: AuthKeys;
let app: ReturnType<typeof createApiApp>;
const logged: string[] = [];
const logger = createLogger({ service: "api", level: "debug", destination: { write: (line) => void logged.push(line) } });
const admin = createTenantAdmin({ logger: createLogger({ service: "script", level: "fatal" }), allowSecondCompany: true });

// The user check the platform will make. A stub cannot see the token, so each role has one session id.
const SESSION_IDS = { ceo: randomUUID(), pm: randomUUID(), worker: randomUUID() };
const authority: UserAuthorityPort = {
  check: async (_uow, _userId, sessionId) => {
    const role = (["ceo", "pm", "worker"] as const).find((name) => SESSION_IDS[name] === sessionId);
    return role === undefined
      ? null
      : { status: "active", role, session: { live: true, tenantLifecycleVersion: Number.MAX_SAFE_INTEGER } };
  },
  lockAndConfirm: async () => {},
};

beforeAll(async () => {
  pools = createTestPools();
  const url = readTestDatabaseInputs().appTestUrl;
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = loadApiConfig(
    {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: url,
      JWT_PRIVATE_KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      APP_ORIGIN: "http://localhost:5000",
      TWO_FACTOR_KEYS: `test:${randomBytes(32).toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("the API tests need full mode");
  keys = await importAuthKeys(config);
  const identity = { name: "probe", providesPorts: [bind(userAuthorityPort, () => authority)] };
  app = createApiApp({ config, logger, db: pools.app, auth: keys, modules: [tenantModule, identity] });
  runtime = await openScriptRuntime(
    [tenantModule],
    { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: url },
    { logger: createLogger({ service: "script", level: "fatal" }), loadOptions: { appDir: os.tmpdir() } },
  );
});
afterAll(async () => {
  await runtime.close();
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

/** A user of each company made here, so that `updated_by` may name them (Phase 2 spec §3.10). */
const users = new Map<string, string>();

async function seedUser(companyId: string): Promise<void> {
  const [row] = await owner<{ user_id: string }>(
    "INSERT INTO identity.users (company_id, display_name) VALUES ($1, 'Test user') RETURNING user_id",
    [companyId],
  );
  users.set(companyId, row!.user_id);
}

/** The company's seeded user; an unknown one for a company that has none, which can write nothing. */
const userOf = (companyId: string): string => users.get(companyId) ?? randomUUID();

const scriptRunId = randomUUID();
const operator = <C extends "provision" | "suspend" | "terminate">(command: C) => ({
  name: "Sam",
  hostAccount: "runner",
  scriptRunId,
  command,
});
const adminUnit = <T>(id: string, work: (uow: UnitOfWork) => Promise<T>) =>
  runtime.runInTransactionAs("tenant", runtime.createContext(id, "tenant-cli"), work);

async function company(changes: { name?: string; defaultCurrency?: string; isDemo?: boolean } = {}): Promise<string> {
  const id = randomUUID();
  await adminUnit(id, (uow) =>
    admin.provisionTenant(uow, {
      name: "Acme",
      planCode: "standard",
      defaultCurrency: "GBP",
      operator: operator("provision"),
      ...changes,
    }),
  );
  await seedUser(id);
  return id;
}

const suspend = (id: string) =>
  adminUnit(id, (uow) => admin.suspendTenant(uow, { reason: "late", operator: operator("suspend") }));
const terminate = (id: string) =>
  adminUnit(id, (uow) =>
    admin.terminateTenant(uow, { reason: "gone", operator: operator("terminate"), confirmCompanyId: id }),
  );

/** Everything a request could change. */
const snapshot = async (id: string) => ({
  company: await owner("SELECT to_jsonb(t) AS row FROM tenant.companies t WHERE company_id = $1", [id]),
  // Times as text, so that a change of a microsecond shows.
  configuration: await owner("SELECT to_jsonb(t) AS row FROM tenant.configurations t WHERE company_id = $1", [id]),
  subscription: await owner("SELECT to_jsonb(t) AS row FROM tenant.subscriptions t WHERE company_id = $1", [id]),
  audit: await owner("SELECT * FROM audit.audit_entries WHERE company_id = $1 ORDER BY sequence_no", [id]),
  events: await owner("SELECT event_type, payload FROM intelligence.event_outbox WHERE company_id = $1", [id]),
});

const token = (companyId: string, role: "ceo" | "pm" | "worker" = "ceo", sub = userOf(companyId)) =>
  signPlatformToken(
    { sub, company_id: companyId, role, email: "someone@example.test", sid: SESSION_IDS[role] },
    keys.platform,
  );
const portalToken = (companyId: string) =>
  signPortalToken({ sub: randomUUID(), company_id: companyId, client_id: randomUUID(), role: "client" }, keys.portal);

const URL = "/api/v1/tenant/configuration";
type Method = "get" | "post" | "put" | "patch" | "delete" | "head" | "options";
const call = (method: Method, bearer: string, path = URL) =>
  request(app)[method](path).set("Authorization", `Bearer ${bearer}`);
const get = async (id: string) => call("get", await token(id));
const patch = async (id: string, body: object) => call("patch", await token(id)).send(body);
/** A body sent exactly as written. */
const raw = async (id: string, body: string, type = "application/json") =>
  call("patch", await token(id)).set("Content-Type", type).send(body);

/** Every statement sent while `work` runs, those that open and close a unit included. */
async function textsDuring(work: () => Promise<unknown>): Promise<string[]> {
  return (await statementsDuring(pools.owner, work)).map(({ text }) => text);
}

/** Whether a statement reaches the tenant schema, as Drizzle quotes it or written by hand. */
const namesTenantSchema = (text: string) => /"tenant"\.|\btenant\./.test(text);

const NOTHING = { body: ["Send at least one field to change, as JSON."] };
const NOT_ALLOWED = { body: ["The request contains a field that is not allowed."] };
const EMPTY_FIELDS = { address: null, contactEmail: null, contactPhone: null, website: null };

/** A promise the test resolves itself. */
function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("G1-40: the CEO reads their configuration", () => {
  it("returns exactly the fields of the schema, with the platform's headers", async () => {
    const id = await company({ name: "Delta", defaultCurrency: "USD", isDemo: true });
    const response = await get(id);
    expect(response.status).toBe(200);
    expect(response.body).toStrictEqual({
      data: {
        companyId: id,
        legalName: "Delta",
        ...EMPTY_FIELDS,
        defaultCurrency: "USD",
        isDemo: true,
        updatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      },
    });
    expect(response.headers).toMatchObject({
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
    });
  });
});

describe("an update over HTTP", () => {
  it("writes as the CEO of the token and answers with the new state", async () => {
    const id = await company();
    const response = await patch(id, { address: " 1 High St ", website: "https://acme.example" });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ companyId: id, address: "1 High St", website: "https://acme.example" });
    expect((await get(id)).body).toStrictEqual(response.body);
    const after = await snapshot(id);
    expect(after.configuration).toMatchObject([{ row: { updated_by: userOf(id), address: "1 High St" } }]);
    expect(after.audit.at(-1)).toMatchObject({
      entry_type: "tenant_configuration_updated",
      actor_id: userOf(id),
      actor_role: "ceo",
    });

    const same = await patch(id, { address: "1 High St" });
    expect(same.status).toBe(200);
    expect(same.body).toStrictEqual(response.body);
    expect(await snapshot(id)).toEqual(after);

    expect((await patch(id, { address: null })).body.data.address).toBeNull();
  });
});

describe("G1-42 and G1-43: only the CEO, decided before the body is looked at", () => {
  const BODIES = [
    { address: "x" },
    { companyId: randomUUID() },
    {},
    { legalName: ["x"], address: 1, contactEmail: {}, contactPhone: true, website: [] },
    { legalName: "a".repeat(201) },
  ];

  it.each(["pm", "worker"] as const)("answers a %s 403 to anything, without reaching the tenant schema", async (role) => {
    const id = await company();
    const before = await snapshot(id);
    // The token's own status lookup is made and remembered first.
    await call("get", await token(id, role));
    const bearer = await token(id, role);
    const sent = await textsDuring(async () => {
      for (const response of [
        await call("get", bearer),
        ...(await Promise.all(BODIES.map((body) => call("patch", bearer).send(body)))),
        await call("patch", bearer),
      ]) {
        expect(response.status).toBe(403);
        expect(response.body.error).toMatchObject({ code: "FORBIDDEN", details: {} });
      }
    });
    expect(sent.filter(namesTenantSchema)).toEqual([]);
    expect(await snapshot(id)).toEqual(before);
  });

  it("would see a request that does reach the tenant schema", async () => {
    const id = await company();
    // The status lookup is made and remembered first, so only the request's own statements remain.
    await get(id);
    const bearer = await token(id);
    const sent = await textsDuring(async () => {
      expect((await call("get", bearer)).status).toBe(200);
    });
    expect(sent.filter(namesTenantSchema)).not.toEqual([]);
  });

  it("answers the CEO 400 to the invalid ones", async () => {
    const id = await company();
    for (const body of BODIES.slice(1)) {
      const response = await patch(id, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("answers a portal token and no token 401", async () => {
    const id = await company();
    const before = await snapshot(id);
    const portal = await portalToken(id);
    for (const response of [
      await call("get", portal),
      await call("patch", portal).send({ address: "x" }),
      await request(app).get(URL),
      await request(app).patch(URL).send({ address: "x" }),
    ]) {
      expect(response.status).toBe(401);
    }
    expect(await snapshot(id)).toEqual(before);
  });
});

describe("G1-25 and G1-45: strict input, and nothing echoed", () => {
  const MARK = "ZQX-leak-7";

  async function refused(id: string, send: () => request.Test | Promise<request.Response>, details: object) {
    const before = await snapshot(id);
    const response = await send();
    expect(response.status).toBe(400);
    expect(response.body.error).toStrictEqual({
      code: "VALIDATION_ERROR",
      message: "Request validation failed.",
      details,
      requestId: expect.any(String),
    });
    expect(response.text).not.toContain(MARK);
    expect(await snapshot(id)).toEqual(before);
  }

  it.each([
    ["no body", undefined, undefined],
    ["an empty JSON body", "", "application/json"],
    ["a text body", `{"legalName":"${MARK}"}`, "text/plain"],
    ["a form body", `legalName=${MARK}`, "application/x-www-form-urlencoded"],
    ["an empty object", "{}", "application/json"],
    ["an array", `[{"legalName":"${MARK}"}]`, "application/json"],
    ["an empty array", "[]", "application/json"],
  ])("refuses %s under body", async (_case, body, type) => {
    const id = await company();
    await refused(
      id,
      async () => (body === undefined ? call("patch", await token(id)) : raw(id, body, type)),
      NOTHING,
    );
  });

  it.each([`"${MARK}"`, "null", "1", "{"])("leaves %s to the JSON parser", async (body) => {
    const id = await company();
    const response = await raw(id, body);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("MALFORMED_JSON");
  });

  it.each([
    `{"status":"terminated"}`,
    `{"isDemo":false}`,
    `{"companyId":"${randomUUID()}"}`,
    `{"planCode":"gate_plan_alt"}`,
    `{"lifecycleVersion":99}`,
    `{"defaultCurrency":"USD"}`,
    `{"featureFlags":{}}`,
    `{"legalName":"x","status":"suspended"}`,
    `{"__proto__":{"status":"suspended"}}`,
    `{"__proto__":"x","legalName":"x"}`,
    `{"__proto__":{"status":"suspended"},"address":"taken"}`,
    `{"constructor":"x"}`,
    `{"${MARK}":1,"${MARK}2":2}`,
  ])("refuses a field that is not allowed without naming it: %s", async (body) => {
    const id = await company();
    await refused(id, () => raw(id, body), NOT_ALLOWED);
  });

  const TEXT = "This text contains characters that are not allowed.";
  const EMAIL = "Enter a valid email address.";
  const PHONE = "Enter a valid phone number.";
  const WEB = "Enter a web address starting with http:// or https://.";
  it.each([
    [{ legalName: null }, "legalName", "Enter text."],
    [{ legalName: "" }, "legalName", "Enter a value."],
    [{ address: "" }, "address", "Enter a value."],
    [{ legalName: `${MARK}${"a".repeat(200)}` }, "legalName", "This text is too long."],
    [{ address: `${MARK}\tb` }, "address", TEXT],
    [{ contactEmail: "a@b" }, "contactEmail", EMAIL],
    [{ contactEmail: `${MARK} y@z.co` }, "contactEmail", EMAIL],
    [{ contactPhone: "07x" }, "contactPhone", PHONE],
    [{ website: "javascript:alert(1)" }, "website", WEB],
    [{ website: `ftp://${MARK}` }, "website", WEB],
    [{ address: [MARK] }, "address", "Enter text."],
    [{ website: { [MARK]: 1 } }, "website", "Enter text."],
    [{ contactPhone: 7 }, "contactPhone", "Enter text."],
  ])("names the field of %j", async (body, field, message) => {
    const id = await company();
    await refused(id, () => patch(id, body), { [field]: [message] });
  });

  it("names every refused field once, and the unknown keys together", async () => {
    const id = await company();
    await refused(id, () => patch(id, { legalName: 1, website: MARK, [MARK]: MARK, status: MARK }), {
      legalName: ["Enter text."],
      website: [WEB],
      ...NOT_ALLOWED,
    });
  });

  const MEGABYTE = {
    letters: `${"a".repeat(1e6)}@`,
    dots: "@a.".repeat(3e5),
    spaces: " ".repeat(1e6),
    phone: "1+".repeat(5e5),
    address: `http://${"a".repeat(1e6)}`,
  };
  it.each(["legalName", "address", "contactEmail", "contactPhone", "website"])(
    "refuses a megabyte in %s within a second",
    async (field) => {
      const id = await company();
      await get(id);
      for (const [name, value] of Object.entries(MEGABYTE)) {
        const bearer = await token(id);
        const started = Date.now();
        const response = await call("patch", bearer).send({ [field]: value });
        expect(Date.now() - started, name).toBeLessThan(1000);
        expect(response.status, name).toBe(400);
        expect(Object.keys(response.body.error.details), name).toEqual([field]);
      }
    },
    30_000,
  );
});

describe("G1-44: a CEO reaches their own company only", () => {
  const VALUES = {
    Alpha: {
      legalName: "Alpha Works Ltd",
      address: "1 Alpha Road",
      contactEmail: "office@alpha.example",
      contactPhone: "0100 111111",
      website: "https://alpha.example",
    },
    Bravo: {
      legalName: "Bravo Build plc",
      address: "2 Bravo Street",
      contactEmail: "hello@bravo.example",
      contactPhone: "0200 222222",
      website: "https://bravo.example",
    },
  };

  it.each([
    ["Alpha", "Bravo"],
    ["Bravo", "Alpha"],
  ] as const)(
    "%s cannot reach %s whatever the body, the query, the path or the headers say",
    async (mine, theirs) => {
      const companies = { Alpha: await company({ name: "Alpha" }), Bravo: await company({ name: "Bravo" }) };
      for (const name of ["Alpha", "Bravo"] as const) {
        expect((await patch(companies[name], VALUES[name])).status).toBe(200);
      }
      const own = companies[mine];
      const other = companies[theirs];
      const before = await snapshot(other);
      const bearer = await token(own);
      const responses: request.Response[] = [];
      const send = async (test: request.Test) => {
        const response = await test;
        responses.push(response);
        return response;
      };
      logged.length = 0;

      for (const test of [
        call("get", bearer, `${URL}?companyId=${other}&company_id=${other}`),
        call("get", bearer).set("X-Company-Id", other).set("Company-Id", other),
      ]) {
        expect((await send(test)).body.data).toMatchObject({ companyId: own, ...VALUES[mine] });
      }
      expect((await send(call("patch", bearer).send({ companyId: other, legalName: "Taken" }))).status).toBe(400);
      expect((await send(call("get", bearer, `${URL}/${other}`))).status).toBe(404);
      expect((await send(call("patch", bearer, `${URL}/${other}`).send({ legalName: "Taken" }))).status).toBe(404);
      const changed = await send(
        call("patch", bearer, `${URL}?companyId=${other}`)
          .set("X-Company-Id", other)
          .set("Idempotency-Key", other)
          // The other company's own name: the same name in two companies must not join them.
          .send({ legalName: VALUES[theirs].legalName }),
      );
      expect(changed.body.data).toMatchObject({
        companyId: own,
        ...VALUES[mine],
        legalName: VALUES[theirs].legalName,
      });

      expect(await snapshot(other)).toEqual(before);
      const { legalName: _sentByUs, ...secret } = VALUES[theirs];
      for (const text of [...responses.map((response) => response.text), ...logged]) {
        for (const value of [other, ...Object.values(secret)]) expect(text).not.toContain(value);
      }
    },
  );
});

describe("G1-18: there is no other route", () => {
  const PATHS = [
    "/api/v1/tenant",
    "/api/v1/tenant/",
    ...["provision", "suspend", "reactivate", "terminate", "plan", "companies", "show"].map((p) => `/api/v1/tenant/${p}`),
    "/api/v1/tenants",
    "/api/v1/admin/tenants",
    `${URL}/status`,
  ];

  it.each(["ceo", "pm", "worker"] as const)("answers a %s 404 and changes nothing", async (role) => {
    const id = await company();
    const before = await snapshot(id);
    const bearer = await token(id, role);
    const requests: [Method, string][] = [
      ...PATHS.flatMap((path) => (["get", "post", "put", "patch", "delete"] as const).map((m): [Method, string] => [m, path])),
      ...(["post", "put", "delete", "head", "options"] as const).map((m): [Method, string] => [m, URL]),
    ];
    for (const [method, path] of requests) {
      const response = await call(method, bearer, path).send(method === "head" ? undefined : { status: "terminated" });
      expect(response.status, `${method} ${path}`).toBe(404);
      if (method !== "head") expect(response.body.error.code, `${method} ${path}`).toBe("NOT_FOUND");
    }
    expect(await snapshot(id)).toEqual(before);
  });
});

describe("a company that stops being active while the middleware still remembers it as active", () => {
  it.each([
    ["TENANT_SUSPENDED", "This account is suspended.", suspend],
    ["TENANT_TERMINATED", "This account has been closed.", terminate],
  ])("is refused by the use case with %s", async (code, message, change) => {
    const id = await company();
    expect((await get(id)).status).toBe(200);
    await change(id);
    const before = await snapshot(id);
    for (const response of [await get(id), await patch(id, { address: "late" })]) {
      expect(response.status).toBe(403);
      expect(response.body.error).toMatchObject({ code, message });
    }
    expect(await snapshot(id)).toEqual(before);
  });
});

describe("G1-41 and G1-49: what an update stores", () => {
  const stored = async (id: string) => ({
    audit: await owner("SELECT * FROM audit.audit_entries WHERE company_id = $1 AND entry_type = 'tenant_configuration_updated'", [id]),
    events: await owner("SELECT * FROM intelligence.event_outbox WHERE company_id = $1 AND event_type = 'TenantConfigurationUpdated'", [id]),
  });

  it("is one audit entry and one event, naming the CEO", async () => {
    const id = await company();
    expect((await patch(id, { address: " 2 Low Rd ", website: "https://ZQX-leak-7.example", legalName: "Acme" })).status).toBe(200);
    const { audit, events } = await stored(id);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actor_id: userOf(id),
      actor_role: "ceo",
      source_object_type: "TenantConfiguration",
      source_object_id: id,
      causation_event_id: null,
    });
    expect(audit[0].previous_value).toStrictEqual({ address: null, website: null });
    expect(audit[0].new_value).toStrictEqual({ address: "2 Low Rd", website: "https://ZQX-leak-7.example" });
    expect(audit[0].metadata).toStrictEqual({ changedFields: ["address", "website"], requestId: expect.any(String) });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actor_id: userOf(id), source_object_type: "TenantConfiguration", source_object_id: id });
    expect(events[0].payload).toStrictEqual({ companyId: id, changedFields: ["address", "website"] });
    expect(JSON.stringify(events[0])).not.toContain("ZQX-leak-7");
  });

  // A real privilege taken away, so the statement is sent and PostgreSQL refuses it.
  it.each([
    ["audit entry", "USAGE ON SCHEMA audit", /insert into audit\./i],
    ["event", "USAGE ON SCHEMA intelligence", /insert into intelligence\./i],
  ])("leaves nothing when the %s insert fails", async (_case, privilege, insert) => {
    const id = await company();
    await get(id);
    const before = await snapshot(id);
    await owner(`REVOKE ${privilege} FROM ledger_runtime`);
    try {
      let status = 0;
      const sent = await textsDuring(async () => (status = (await patch(id, { address: "new" })).status));
      expect(status).toBe(500);
      expect(sent.some((text) => /^update "tenant"\."configurations"/i.test(text))).toBe(true);
      expect(sent.some((text) => insert.test(text))).toBe(true);
      expect(sent.at(-1)).toMatch(/^ROLLBACK/);
    } finally {
      await owner(`GRANT ${privilege} TO ledger_runtime`);
    }
    expect(await snapshot(id)).toEqual(before);
    expect((await patch(id, { address: "new" })).status).toBe(200);
    expect((await stored(id)).audit).toHaveLength(1);
  });
});

describe("updates queued behind one that is under way", () => {
  /** Resolves once `count` backends of the test database are waiting for a lock. */
  async function lockWaiters(count: number): Promise<void> {
    await vi.waitFor(
      async () => {
        const waiting = await owner(
          "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        );
        expect(waiting.length).toBeGreaterThanOrEqual(count);
      },
      { timeout: 4_000, interval: 10 },
    );
  }

  it("do not keep a suspension waiting once that one ends", async () => {
    const id = await company();
    await get(id);
    // The update under way, stood in for by its two locks on two connections, so that the lock on
    // the company can be dropped while the queue for the configuration still stands.
    const under = createTestPools();
    const rowHeld = signal();
    const endRow = signal();
    const shareHeld = signal();
    const endShare = signal();
    const hold = (statement: string, held: ReturnType<typeof signal>, end: ReturnType<typeof signal>) =>
      under.owner.withClient(async (client) => {
        await client.query("BEGIN");
        try {
          await client.query(statement, [id]);
          held.resolve();
          await end.promise;
        } finally {
          await client.query("ROLLBACK");
        }
      });
    const row = hold("SELECT 1 FROM tenant.configurations WHERE company_id = $1 FOR NO KEY UPDATE", rowHeld, endRow);
    const share = hold("SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR SHARE", shareHeld, endShare);
    let queued: Promise<request.Response[]> | undefined;
    let suspension: Promise<unknown> | undefined;
    try {
      await Promise.all([rowHeld.promise, shareHeld.promise]);
      queued = Promise.all(["one", "two", "three"].map((address) => patch(id, { address })));
      await lockWaiters(3);
      suspension = suspend(id);
      suspension.catch(() => undefined);
      await lockWaiters(4);
      endShare.resolve();
      // The configuration row is still held, so the queue has not moved.
      await suspension;
    } finally {
      endShare.resolve();
      endRow.resolve();
      await Promise.allSettled([row, share, queued, suspension]);
      await under.end();
    }
    const responses = await queued!;
    expect(responses.map((response) => response.body.error?.code)).toStrictEqual(Array(3).fill("TENANT_SUSPENDED"));
    expect((await snapshot(id)).configuration).toMatchObject([{ row: { address: null } }]);
  }, 30_000);
});

describe("the logs", () => {
  const MARKED = {
    legalName: "ZQX-leak-name",
    address: "ZQX-leak-address",
    contactEmail: "zqx-leak@example.test",
    contactPhone: "0987654321987",
    website: "https://zqx-leak.example",
  };

  it("never hold a name or a contact detail, whether the request succeeds or fails", async () => {
    const id = await company({ name: "ZQX-leak-provisioned" });
    logged.length = 0;
    expect((await patch(id, MARKED)).status).toBe(200);
    expect((await get(id)).status).toBe(200);
    expect((await patch(id, { ...MARKED, legalName: 7 })).status).toBe(400);
    expect((await raw(id, `{"address":"ZQX-leak-broken"`)).status).toBe(400);
    // The audit insert, whose values are the old and new details, fails inside the database.
    const [{ columns }] = await owner<{ columns: string }>(
      `SELECT string_agg(column_name, ', ') AS columns FROM information_schema.column_privileges
        WHERE table_schema = 'audit' AND table_name = 'audit_entries' AND grantee = 'ledger_runtime'
          AND privilege_type = 'INSERT'`,
    );
    await owner("REVOKE INSERT ON audit.audit_entries FROM ledger_runtime");
    try {
      const failed = await patch(id, { address: "ZQX-leak-unsaved" });
      expect(failed.status).toBe(500);
      expect(failed.text).not.toContain("ZQX-leak");
    } finally {
      await owner(`GRANT INSERT (${columns}) ON audit.audit_entries TO ledger_runtime`);
    }
    expect((await patch(id, { address: "after" })).status).toBe(200);

    const all = logged.join("");
    expect(all).toContain("Request failed");
    expect(all).toContain("Request rejected");
    expect(all).toContain('"route":"/api/v1/tenant/configuration"');
    expect(all.toLowerCase()).not.toContain("zqx-leak");
    expect(all).not.toContain(MARKED.contactPhone);
  });
});
