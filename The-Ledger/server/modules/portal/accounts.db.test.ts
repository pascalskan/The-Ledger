import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import {
  buildRegistries,
  createApiApp,
  createLogger,
  createSystemContext,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  type AuthKeys,
  type OutgoingEmail,
  type TestPools,
} from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { tenantModule } from "../tenant";
import { createPortalModule } from "./index";

// UC6a-01 to UC6a-05 (Phase 6a spec §5.1, §6.2, §7, §8) through the real routes and database, and
// the link's delivery as ledger_worker. Clients, sites, sessions and passwords are made as the
// owner with triggers off: what makes them is not here.

let pools: TestPools;
let auth: AuthKeys;
let app: ReturnType<typeof createApiApp>;
/** The values of every statement sent: the history and events are read from the writers' own inserts. */
const sent: unknown[][] = [];
let stopRecording: (() => void) | undefined;
let recording: Promise<unknown>;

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
  app = createApiApp({
    config,
    logger,
    db: pools.app,
    auth,
    registries: buildRegistries({
      modules: [createIdentityModule(), tenantModule, createPortalModule()],
      process: "api",
      pool: pools.app,
      logger,
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      tokenKeys: auth.platform,
      twoFactorKeys: config.twoFactorKeys,
      portalTokenKey: auth.portal,
      appOrigin: "http://localhost:5000",
      emailTransport: noProviderEmailTransport,
    }),
  });
  recording = statementsDuring(
    pools.app,
    () => new Promise<void>((resolve) => (stopRecording = resolve)),
    (statement) => {
      sent.push(statement.values);
      return false;
    },
  );
});
afterAll(async () => {
  stopRecording?.();
  await recording;
  await pools.end();
});

async function owner<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}
const seeded = (text: string, values: unknown[]) =>
  pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };
type Method = "get" | "post" | "put" | "patch";

async function user(companyId: string, role: Role): Promise<Person> {
  const userId = randomUUID();
  await owner(
    `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
     VALUES ($1, $2, 'Ada', 'active', now())`,
    [companyId, userId],
  );
  await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
  return { companyId, userId, role };
}

async function company() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  return { companyId, ceo: await user(companyId, "ceo") };
}
type Company = Awaited<ReturnType<typeof company>>;

async function client(of: Company): Promise<{ clientId: string; sites: string[] }> {
  const clientId = randomUUID();
  await seeded("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'Acme', $3)", [
    of.companyId,
    clientId,
    of.ceo.userId,
  ]);
  const sites = [randomUUID(), randomUUID()].sort();
  for (const siteId of sites) {
    await seeded(
      `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city,
         address_postcode, address_country, site_type, created_by)
       VALUES ($1, $2, $3, 'Yard', '1 Road', 'Leeds', 'LS1 1AA', 'GB', 'office', $4)`,
      [of.companyId, siteId, clientId, of.ceo.userId],
    );
  }
  return { clientId, sites };
}

const setClient = (clientId: string, status: "active" | "inactive") =>
  owner("UPDATE operational.clients SET status = $2 WHERE client_id = $1", [clientId, status]);

async function call(who: Person, method: Method, path: string, body?: object) {
  const sid = randomUUID();
  await owner(
    `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
     SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
    [sid, who.companyId, who.userId],
  );
  const token = await signPlatformToken(
    { sub: who.userId, company_id: who.companyId, role: who.role, email: "x@example.invalid", sid },
    auth.platform,
  );
  const request = supertest(app)[method](`/api/v1/client-portal${path}`).set("Authorization", `Bearer ${token}`);
  return body === undefined ? request : request.send(body);
}

async function answer(who: Person, method: Method, path: string, body?: object) {
  const res = await call(who, method, path, body);
  return [res.status, res.body?.error?.code];
}
async function good(who: Person, method: Method, path: string, body?: object, status = 200) {
  const res = await call(who, method, path, body);
  expect([path, res.status, res.body?.error]).toEqual([path, status, undefined]);
  return res.body.data;
}

const address = () => `${randomUUID()}@example.com`;

async function provisioned(of: Company, email = address()) {
  const made = await client(of);
  const account = await good(
    of.ceo,
    "post",
    "/accounts",
    { clientId: made.clientId, email, contactName: " Bea ", allSites: true },
    201,
  );
  return { ...made, account, email, path: `/accounts/${account.accountId}` };
}

// The writers' inserts, by the values they send. A refusal comes before both writers.
const EVENT_TYPES = ["PortalPasswordLinkRequested", "ClientPortalProvisioned", "ClientPortalDeactivated"];
const audits = (companyId: string) =>
  sent
    .filter((values) => values[0] === companyId && String(values[1]).startsWith("client_portal_"))
    .map((values) => ({ entry_type: String(values[1]), client_id: values[10], values }));
const events = (companyId: string) =>
  sent
    .filter((values) => values.includes(companyId) && values.some((value) => EVENT_TYPES.includes(String(value))))
    .map((values) => ({ event_type: String(values.find((value) => EVENT_TYPES.includes(String(value)))), values }));
const counts = (companyId: string) => [audits(companyId).length, events(companyId).length];

/** What an account has that lets somebody in. */
async function access(accountId: string) {
  const [row] = await owner<{ sessions: number; links: number; passwords: number }>(
    `SELECT (SELECT count(*)::int FROM portal.sessions WHERE account_id = $1 AND revoked_at IS NULL) AS sessions,
       (SELECT count(*)::int FROM portal.password_tokens WHERE account_id = $1 AND used_at IS NULL AND superseded_at IS NULL) AS links,
       (SELECT count(*)::int FROM portal.credentials WHERE account_id = $1 AND password_hash IS NOT NULL) AS passwords`,
    [accountId],
  );
  return row;
}

/** As if the person had set a password, signed in and still had an unused link. */
async function letIn(of: Company, accountId: string): Promise<void> {
  await seeded("UPDATE portal.accounts SET status = 'active' WHERE account_id = $1", [accountId]);
  await seeded("UPDATE portal.credentials SET password_hash = $2 WHERE account_id = $1", [
    accountId,
    `$2b$12$${"a".repeat(53)}`,
  ]);
  await seeded(
    `INSERT INTO portal.sessions (company_id, account_id, absolute_expires_at, lifecycle_version, client_switch_offs)
     VALUES ($1, $2, now() + interval '1 day', 1, 0)`,
    [of.companyId, accountId],
  );
  await seeded(
    `INSERT INTO portal.password_tokens (company_id, account_id, purpose, token_hash, address_hash, expires_at)
     VALUES ($1, $2, 'reset', $3, $4, now() + interval '1 hour')`,
    [of.companyId, accountId, randomBytes(32), randomBytes(32)],
  );
}

describe("UC6a-01 provision", () => {
  it("makes an invited account, asks for the link and records no name or address", async () => {
    const own = await company();
    const { account, email, clientId } = await provisioned(own);
    expect(account).toEqual({
      accountId: expect.any(String),
      clientId,
      email,
      contactName: "Bea",
      status: "invited",
      allSites: true,
      lastLoginAt: null,
      deactivatedAt: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      siteIds: [],
    });
    expect((audits(own.companyId)).map((row) => [row.entry_type, row.client_id])).toEqual([
      ["client_portal_provisioned", clientId],
    ]);
    expect((events(own.companyId)).map((row) => row.event_type).sort()).toEqual([
      "ClientPortalProvisioned",
      "PortalPasswordLinkRequested",
    ]);
    const written = JSON.stringify([audits(own.companyId), events(own.companyId)]);
    expect(written).not.toContain(email);
    expect(written).not.toContain("Bea");
    expect(await access(account.accountId)).toEqual({ sessions: 0, links: 0, passwords: 0 });
  });

  it("takes a list of the client's own sites", async () => {
    const own = await company();
    const { clientId, sites } = await client(own);
    const account = await good(
      own.ceo,
      "post",
      "/accounts",
      { clientId, email: address(), contactName: "Bea", allSites: false, siteIds: [sites[1], sites[0], sites[0]] },
      201,
    );
    expect([account.allSites, account.siteIds]).toEqual([false, sites]);
  });

  it("refuses in the plan's order and writes nothing", async () => {
    const own = await company();
    const other = await company();
    const first = await provisioned(own);
    const free = await client(own);
    const theirs = await client(other);
    const body = { clientId: free.clientId, email: address(), contactName: "Bea", allSites: true };
    const before = counts(own.companyId);
    const post = (changes: object, who = own.ceo) => answer(who, "post", "/accounts", { ...body, ...changes });
    for (const role of ["pm", "worker"] as const) {
      expect(await post({}, await user(own.companyId, role))).toEqual([403, "FORBIDDEN"]);
    }
    expect(await post({ clientId: first.clientId, email: address() })).toEqual([409, "CLIENT_HAS_ACCOUNT"]);
    expect(await post({ email: first.email.toUpperCase() })).toEqual([409, "ADDRESS_IN_USE"]);
    expect(await post({ clientId: theirs.clientId })).toEqual([404, "NOT_FOUND"]);
    expect(await post({ clientId: randomUUID() })).toEqual([404, "NOT_FOUND"]);
    for (const siteId of [first.sites[0], theirs.sites[0], randomUUID()]) {
      expect(await post({ allSites: false, siteIds: [siteId] })).toEqual([404, "NOT_FOUND"]);
    }
    for (const changes of [{ allSites: false }, { siteIds: [] }, { extra: 1 }, { contactName: " " }, { email: "x" }]) {
      expect((await post(changes))[0]).toBe(400);
    }
    await setClient(free.clientId, "inactive");
    expect(await post({})).toEqual([422, "CLIENT_INACTIVE"]);
    expect(counts(own.companyId)).toEqual(before);
    const [{ n }] = await owner<{ n: number }>("SELECT count(*)::int AS n FROM portal.accounts WHERE company_id = $1", [
      own.companyId,
    ]);
    expect(n).toBe(1);
  });

  it("is read by the CEO alone, one company at a time", async () => {
    const own = await company();
    const other = await company();
    const { account, path } = await provisioned(own);
    const listed = await good(own.ceo, "get", "/accounts");
    expect(listed.map((row: { accountId: string }) => row.accountId)).toEqual([account.accountId]);
    expect(await good(own.ceo, "get", path)).toEqual(account);
    expect(await good(other.ceo, "get", "/accounts")).toEqual([]);
    expect(await answer(other.ceo, "get", path)).toEqual([404, "NOT_FOUND"]);
    expect(await answer(other.ceo, "post", `${path}/deactivate`)).toEqual([404, "NOT_FOUND"]);
    const pm = await user(own.companyId, "pm");
    expect(await answer(pm, "get", "/accounts")).toEqual([403, "FORBIDDEN"]);
    expect(await answer(pm, "get", path)).toEqual([403, "FORBIDDEN"]);
    expect((await answer(own.ceo, "get", "/accounts?cursor=nonsense"))[0]).toBe(400);
  });
});

describe("UC6a-02 and UC6a-03", () => {
  it("a new address ends every way in and asks for a link; a new name does neither", async () => {
    const own = await company();
    const { account, path, email } = await provisioned(own);
    await letIn(own, account.accountId);
    const renamed = await good(own.ceo, "patch", path, { contactName: "Cee" });
    expect([renamed.contactName, renamed.status]).toEqual(["Cee", "active"]);
    expect(await access(account.accountId)).toEqual({ sessions: 1, links: 1, passwords: 1 });

    const before = counts(own.companyId);
    await good(own.ceo, "patch", path, { contactName: "Cee", email });
    expect(counts(own.companyId)).toEqual(before);

    const moved = await good(own.ceo, "patch", path, { email: address() });
    expect(moved.status).toBe("invited");
    expect(await access(account.accountId)).toEqual({ sessions: 0, links: 0, passwords: 0 });
    expect((counts(own.companyId)).map((n, i) => n - before[i])).toEqual([1, 1]);

    const taken = await provisioned(own);
    expect(await answer(own.ceo, "patch", path, { email: taken.email })).toEqual([409, "ADDRESS_IN_USE"]);
  });

  it("changes the site list without ending anything, and writes nothing twice", async () => {
    const own = await company();
    const { account, path, sites } = await provisioned(own);
    await letIn(own, account.accountId);
    const narrow = { allSites: false, siteIds: [sites[0]] };
    expect((await good(own.ceo, "put", `${path}/sites`, narrow)).siteIds).toEqual([sites[0]]);
    const before = counts(own.companyId);
    await good(own.ceo, "put", `${path}/sites`, narrow);
    expect(counts(own.companyId)).toEqual(before);
    expect((await good(own.ceo, "put", `${path}/sites`, { allSites: false, siteIds: [sites[1]] })).siteIds).toEqual([sites[1]]);
    expect((await good(own.ceo, "put", `${path}/sites`, { allSites: true })).siteIds).toEqual([]);
    expect(await access(account.accountId)).toEqual({ sessions: 1, links: 1, passwords: 1 });
    const theirs = await client(await company());
    expect(await answer(own.ceo, "put", `${path}/sites`, { allSites: false, siteIds: theirs.sites })).toEqual([404, "NOT_FOUND"]);
  });
});

describe("UC6a-04 deactivate and reactivate", () => {
  it("ends every way in, and brings the account back only as invited", async () => {
    const own = await company();
    const { account, path, email, clientId } = await provisioned(own);
    await letIn(own, account.accountId);
    const off = await good(own.ceo, "post", `${path}/deactivate`);
    expect([off.status, off.deactivatedAt === null]).toEqual(["deactivated", false]);
    expect(await access(account.accountId)).toEqual({ sessions: 0, links: 0, passwords: 0 });
    const before = counts(own.companyId);
    await good(own.ceo, "post", `${path}/deactivate`);
    expect(counts(own.companyId)).toEqual(before);
    for (const [method, sub, body] of [
      ["patch", "", { contactName: "Dee" }],
      ["post", "/send-link", undefined],
      ["post", "/reset-password", undefined],
      ["post", "/end-sessions", undefined],
    ] as const) {
      expect(await answer(own.ceo, method, `${path}${sub}`, body)).toEqual([409, "ACCOUNT_DEACTIVATED"]);
    }
    await setClient(clientId, "inactive");
    expect(await answer(own.ceo, "post", `${path}/reactivate`, { email })).toEqual([422, "CLIENT_INACTIVE"]);
    await setClient(clientId, "active");
    const elsewhere = address();
    const back = await good(own.ceo, "post", `${path}/reactivate`, { email: elsewhere });
    expect([back.status, back.email, back.deactivatedAt]).toEqual(["invited", elsewhere, null]);
    const after = counts(own.companyId);
    await good(own.ceo, "post", `${path}/reactivate`, { email: elsewhere });
    expect(counts(own.companyId)).toEqual(after);
    expect(await answer(own.ceo, "post", `${path}/reactivate`, { email })).toEqual([409, "STEP_NOT_ALLOWED"]);
  });
});

describe("UC6a-05 links and sessions", () => {
  it("counts an invitation again as Identity does, and only for an invited account", async () => {
    const own = await company();
    const { account, path } = await provisioned(own);
    const before = counts(own.companyId);
    const limited = await call(own.ceo, "post", `${path}/send-link`);
    expect([limited.status, limited.body.error.code]).toEqual([429, "TOO_MANY_ATTEMPTS"]);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    expect(counts(own.companyId)).toEqual(before);
    await letIn(own, account.accountId);
    expect(await answer(own.ceo, "post", `${path}/send-link`)).toEqual([409, "STEP_NOT_ALLOWED"]);
  });

  it("resets a password and ends sessions", async () => {
    const own = await company();
    const { account, path, clientId, email } = await provisioned(own);
    await letIn(own, account.accountId);
    await setClient(clientId, "inactive");
    expect(await answer(own.ceo, "post", `${path}/reset-password`)).toEqual([422, "CLIENT_INACTIVE"]);
    expect((await call(own.ceo, "post", `${path}/end-sessions`)).status).toBe(204);
    expect((await access(account.accountId)).sessions).toBe(0);
    const before = counts(own.companyId);
    expect((await call(own.ceo, "post", `${path}/end-sessions`)).status).toBe(204);
    expect(counts(own.companyId)).toEqual(before);
    await setClient(clientId, "active");

    // The count of the provisioning invitation is aged past the five minutes.
    await owner(
      "UPDATE portal.sign_in_attempts SET blocked_until = NULL WHERE address_hash = sha256(convert_to($1, 'UTF8'))",
      [email],
    );
    expect((await call(own.ceo, "post", `${path}/reset-password`)).status).toBe(202);
    expect(await access(account.accountId)).toEqual({ sessions: 0, links: 0, passwords: 0 });
    expect((await good(own.ceo, "get", path)).status).toBe("invited");
    expect((await answer(own.ceo, "post", `${path}/reset-password`, { now: true }))[0]).toBe(400);
  });
});

/** The module's subscribers as the worker builds them, each run in a unit of its own as ledger_worker. */
async function deliver(eventType: string, companyId: string, payload: Record<string, unknown>) {
  const mail: OutgoingEmail[] = [];
  const registries = buildRegistries({
    modules: [createIdentityModule(), tenantModule, createPortalModule()],
    process: "worker",
    pool: pools.worker,
    logger: createLogger({ service: "worker", level: "fatal" }),
    nodeEnv: "test",
    defaultLockTimeoutMs: 5000,
    appOrigin: "http://localhost:5000",
    emailTransport: { send: async (message) => void mail.push(message) },
  });
  const ran: string[] = [];
  for (const { module, subscriber } of registries.subscribers.subscribersFor(eventType)) {
    if (module !== "portal") continue;
    ran.push(subscriber.name);
    await registries.runner.run(module, createSystemContext(companyId, "outbox-worker"), (uow) =>
      subscriber.handle(
        {
          eventId: randomUUID(),
          eventType,
          eventVersion: "1",
          occurredAt: new Date().toISOString(),
          companyId: uow.context.companyId,
          actorId: null,
          sourceObjectId: companyId,
          sourceObjectType: "Company",
          jobId: null,
          payload,
        },
        uow,
      ),
    );
  }
  return { ran, mail };
}

describe("the worker's subscribers", () => {
  it("sends a link of the portal's own kind, then stores it", async () => {
    const own = await company();
    const { account, email } = await provisioned(own);
    const { ran, mail } = await deliver("PortalPasswordLinkRequested", own.companyId, {
      accountId: account.accountId,
      purpose: "invitation",
    });
    expect(ran).toEqual(["portal.sendLink"]);
    expect(mail.map((message) => message.to)).toEqual([email]);
    expect(JSON.stringify(mail)).toContain("/portal/set-password#token=");
    expect(await access(account.accountId)).toEqual({ sessions: 0, links: 1, passwords: 0 });
  });

  it("ends a suspended company's older sessions and records it", async () => {
    const own = await company();
    const { account } = await provisioned(own);
    await letIn(own, account.accountId);
    const { ran } = await deliver("TenantSuspended", own.companyId, { lifecycleVersion: 2 });
    expect(ran).toEqual(["portal.revokeTenantSessions"]);
    expect((await access(account.accountId)).sessions).toBe(0);
    const [row] = await owner("SELECT revoked_reason FROM portal.sessions WHERE account_id = $1", [account.accountId]);
    expect(row).toEqual({ revoked_reason: "tenant_suspended" });
  });
});
