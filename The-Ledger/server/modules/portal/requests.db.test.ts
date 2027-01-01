import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bind,
  buildRegistries,
  createApiApp,
  createExecutionContext,
  createLogger,
  createTestPools,
  createUnitOfWorkRunner,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  portalAuthorityPort,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  signPortalToken,
  toCompanyId,
  type AuthKeys,
  type TestPools,
} from "../../platform/testing/index";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { createReviewCentreModule, type UsageCatalogue } from "../review_centre";
import { tenantModule } from "../tenant";
import { readPortalScope } from "./application/portal-scope";
import { createPortalModule } from "./index";
import { accountRepository } from "./infrastructure/account-repository";

// UC6a-10, 12, 13 and 15 (Phase 6a spec §4.4, §5.2, §5.3) through the real routes and database. The
// sign-in that makes sessions and the port that admits them are not here: accounts and sessions are
// made as the owner, and the port is a stub that admits every session, so that what a use case
// refuses is its own doing.

/** A catalogue that holds nothing: no case here submits a report. */
const usageCatalogue: UsageCatalogue = {
  resolveStock: async () => [],
  resolveAssets: async () => [],
  describeUsage: async () => ({ stock: [], assets: [] }),
  suggestStockLocations: async () => [],
  judgeNamedLocations: async () => null,
};

/** The values of every statement sent: the history and events are read from the writers' own inserts. */
const sent: unknown[][] = [];
let stopRecording: (() => void) | undefined;
let recording: Promise<unknown>;

let pools: TestPools;
let auth: AuthKeys;
let app: ReturnType<typeof createApiApp>;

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
  const portal = {
    ...createPortalModule(),
    providesPorts: [
      bind(portalAuthorityPort, () => ({
        check: async (uow, accountId) => {
          const [row] = await owner<{ client_id: string; lifecycle_version: number }>(
            `SELECT a.client_id, c.lifecycle_version FROM portal.accounts a
               JOIN tenant.companies c USING (company_id) WHERE a.company_id = $1 AND a.account_id = $2`,
            [uow.context.companyId, accountId],
          );
          return row === undefined
            ? null
            : { clientId: row.client_id, session: { live: true, tenantLifecycleVersion: row.lifecycle_version } };
        },
      })),
    ],
  };
  app = createApiApp({
    config,
    logger,
    db: pools.app,
    auth,
    registries: buildRegistries({
      modules: [createIdentityModule({ provideCeoReentry: true }), tenantModule, operationalModule, createReviewCentreModule({ usageCatalogue, requireApprovalEffects: false }), portal],
      process: "api",
      pool: pools.app,
      logger,
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      tokenKeys: auth.platform,
      portalTokenKey: auth.portal,
      twoFactorKeys: config.twoFactorKeys,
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

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };
type Portal = {
  readonly companyId: string;
  readonly accountId: string;
  readonly clientId: string;
  readonly sessionId: string;
};
type Method = "get" | "post";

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
  const request = supertest(app)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
  return body === undefined ? request : request.send(body);
}

async function portalCall(who: Portal, method: Method, path: string, body?: object) {
  const token = await signPortalToken(
    { sub: who.accountId, company_id: who.companyId, client_id: who.clientId, role: "client", sid: who.sessionId },
    auth.portal,
  );
  const request = supertest(app)[method](`/portal/v1${path}`).set("Authorization", `Bearer ${token}`);
  return body === undefined ? request : request.send(body);
}

async function ok(who: Person, path: string, body: object) {
  const res = await call(who, "post", path, body);
  expect([path, res.status, res.body.error]).toEqual([path, 201, undefined]);
  return res.body.data;
}

async function user(companyId: string, role: Role, name = "Ada"): Promise<Person> {
  const userId = randomUUID();
  await owner(
    `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
     VALUES ($1, $2, $3, 'active', now())`,
    [companyId, userId, name],
  );
  await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
  return { companyId, userId, role };
}

async function portalOf(companyId: string, clientId: string, createdBy: string): Promise<Portal> {
  const [accountId, sessionId] = [randomUUID(), randomUUID()];
  await owner(
    `INSERT INTO portal.accounts (account_id, company_id, client_id, email, contact_name, status, created_by)
     VALUES ($1, $2, $3, $4, 'Cleo Client', 'active', $5)`,
    [accountId, companyId, clientId, `${accountId}@example.com`, createdBy],
  );
  await newSession({ companyId, accountId, sessionId, clientId });
  return { companyId, accountId, clientId, sessionId };
}

const newSession = (who: Portal) =>
  owner(
    `INSERT INTO portal.sessions (session_id, company_id, account_id, absolute_expires_at, lifecycle_version, client_switch_offs)
     SELECT $1, $2, $3, now() + interval '1 day', 1, switch_offs FROM operational.clients WHERE client_id = $4`,
    [who.sessionId, who.companyId, who.accountId, who.clientId],
  );

let day = 0;
/** A company: two managers and two clients, the first with two sites and jobs, the second with one. */
async function world() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  await owner("INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, 'Us', 'GBP')", [companyId]);
  const ceo = await user(companyId, "ceo", "Cara");
  const [pm, otherPm, worker] = [
    await user(companyId, "pm", "Pat"),
    await user(companyId, "pm", "Omar"),
    await user(companyId, "worker", "Wes"),
  ];
  const client = async (name: string) => {
    const clientId = randomUUID();
    await ok(ceo, "/clients", { clientId, name });
    return clientId;
  };
  const site = async (clientId: string, name: string, manager: Person) => {
    const siteId = randomUUID();
    await ok(ceo, "/sites", {
      siteId, clientId, name, siteType: "office", assignedPmId: manager.userId,
      address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
    });
    return siteId;
  };
  const job = async (clientId: string, siteId: string, manager: Person, status = "scheduled", title = "Rewire") => {
    const jobId = randomUUID();
    day += 1;
    await ok(ceo, "/jobs", {
      jobId, siteId, clientId, title, assignedPmId: manager.userId,
      scheduledDate: new Date(Date.UTC(2031, 0, 1) + day * 86_400_000).toISOString().slice(0, 10),
    });
    if (status === "scheduled") {
      await owner("UPDATE operational.jobs SET status = 'scheduled', updated_at = now() WHERE job_id = $1", [jobId]);
    } else if (status === "cancelled") {
      await owner(
        "UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2 WHERE job_id = $1",
        [jobId, ceo.userId],
      );
    }
    return jobId;
  };
  const [acme, other] = [await client("Acme"), await client("Other")];
  const [depot, yard, theirs] = [
    await site(acme, "Depot", pm),
    await site(acme, "Yard", otherPm),
    await site(other, "Theirs", pm),
  ];
  const [live, draft, theirJob] = [
    await job(acme, depot, pm),
    await job(acme, depot, pm, "draft"),
    await job(other, theirs, pm),
  ];
  return {
    companyId, ceo, pm, otherPm, worker, acme, other, depot, yard, theirs, live, draft, theirJob, job,
    client: await portalOf(companyId, acme, ceo.userId),
    otherClient: await portalOf(companyId, other, ceo.userId),
  };
}

const ask = (change: Record<string, unknown> = {}) => ({
  requestKey: randomUUID(), type: "general_enquiry", subject: "A question", details: "Line one\nLine two", ...change,
});

async function submit(who: Portal, change: Record<string, unknown> = {}) {
  const res = await portalCall(who, "post", "/requests", ask(change));
  expect([res.status, res.body.error]).toEqual([201, undefined]);
  return res.body.data.requestId as string;
}

const count = async (companyId: string) =>
  Number((await owner<{ n: string }>("SELECT count(*) AS n FROM portal.client_requests WHERE company_id = $1", [companyId]))[0]!.n);

// The writers' inserts, by the values they send: an audit entry has its type second and its source
// sixth, an event its type second and its source seventh.
const audits = (requestId: string) =>
  sent.filter((values) => values[4] === "ClientRequest" && values[5] === requestId);
const history = (requestId: string) => audits(requestId).map((values) => String(values[1])).sort();
const events = (requestId: string) =>
  sent
    .filter((values) => values[5] === "ClientRequest" && values[6] === requestId)
    .map((values) => ({ event_type: String(values[1]), payload: JSON.parse(String(values[8])) as unknown }))
    .sort((a, b) => a.event_type.localeCompare(b.event_type));

/** A request as the owner, triggers off: for counts and ages no route can make. */
async function seedRequest(who: Portal, change: Record<string, unknown> = {}) {
  const row = {
    request_id: randomUUID(), company_id: who.companyId, request_key: randomUUID(), client_id: who.clientId,
    account_id: who.accountId, type: "general_enquiry", subject: "Old", details: "Old", status: "open", ...change,
  } as Record<string, unknown>;
  const columns = Object.keys(row);
  await pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(
      `INSERT INTO portal.client_requests (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(row),
    );
  });
  return row.request_id as string;
}

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

/** Holds `statement`'s locks in a transaction while `work` runs, then commits. */
async function whileHolding<T>(statements: [string, unknown[]][], work: () => Promise<T>): Promise<T> {
  let pending!: Promise<T>;
  await pools.owner.inTransaction(async (client) => {
    for (const [text, values] of statements) await client.query(text, values);
    pending = work();
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  return pending;
}

describe("submitting a request", () => {
  it("takes one about a job, a site or neither, and answers only what a client may see", async () => {
    const w = await world();
    const res = await portalCall(w.client, "post", "/requests", ask({ jobId: w.live, type: "quality_complaint" }));
    expect(res.status).toBe(201);
    expect(res.body.data).toStrictEqual({
      requestId: expect.any(String), type: "quality_complaint", subject: "A question",
      details: "Line one\nLine two", site: { siteId: w.depot, name: "Depot" },
      job: { jobId: w.live, title: "Rewire" }, status: "open", submittedAt: expect.any(String),
      resolutionNote: null, declineReason: null, resolvedAt: null, declinedAt: null,
    });
    const id = res.body.data.requestId as string;
    expect(history(id)).toEqual(["client_request_submitted"]);
    expect(events(id)).toEqual([
      {
        event_type: "ClientRequestSubmitted",
        payload: { requestId: id, clientId: w.acme, type: "quality_complaint", siteId: w.depot, jobId: w.live },
      },
    ]);
    await submit(w.client, { siteId: w.yard });
    await submit(w.client);
    const [stored] = await owner<{ account_id: string; client_id: string }>(
      "SELECT account_id, client_id FROM portal.client_requests WHERE request_id = $1",
      [id],
    );
    expect(stored).toEqual({ account_id: w.client.accountId, client_id: w.acme });
  });

  it("answers another client's site or job, and one it cannot see, exactly as none at all", async () => {
    const w = await world();
    const stranger = await world();
    const cancelled = await w.job(w.acme, w.depot, w.pm, "cancelled");
    const answers: unknown[] = [];
    for (const change of [
      { jobId: randomUUID() }, { jobId: w.theirJob }, { jobId: stranger.live }, { jobId: w.draft }, { jobId: cancelled },
      { siteId: randomUUID() }, { siteId: w.theirs }, { siteId: stranger.depot },
      { jobId: w.live, siteId: w.yard }, { jobId: w.live, siteId: w.theirs },
    ]) {
      const res = await portalCall(w.client, "post", "/requests", ask(change));
      answers.push([res.status, res.body.error.code, res.body.error.message]);
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]).toEqual([404, "NOT_FOUND", expect.any(String)]);
    expect((await portalCall(w.client, "post", "/requests", ask({ clientId: w.other }))).status).toBe(400);
    expect(await count(w.companyId)).toBe(0);
  });

  it("keeps to the account's sites, and takes a job of an archived site but not the site", async () => {
    const w = await world();
    await owner("UPDATE portal.accounts SET all_sites = false WHERE account_id = $1", [w.client.accountId]);
    await owner("INSERT INTO portal.account_sites (company_id, account_id, site_id, added_by) VALUES ($1, $2, $3, $4)", [
      w.companyId, w.client.accountId, w.depot, w.ceo.userId,
    ]);
    for (const change of [{ siteId: w.yard }, { jobId: await w.job(w.acme, w.yard, w.otherPm) }]) {
      expect((await portalCall(w.client, "post", "/requests", ask(change))).status).toBe(404);
    }
    await owner("UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2 WHERE site_id = $1", [
      w.depot, w.ceo.userId,
    ]);
    expect((await portalCall(w.client, "post", "/requests", ask({ siteId: w.depot }))).status).toBe(404);
    const res = await portalCall(w.client, "post", "/requests", ask({ jobId: w.live }));
    expect([res.status, res.body.data.site.name]).toEqual([201, "Depot"]);
  });

  it("makes one request of one key, at once or later, and refuses the key with other content", async () => {
    const w = await world();
    const sent = ask({ jobId: w.live });
    const all = await Promise.all(Array.from({ length: 6 }, () => portalCall(w.client, "post", "/requests", sent)));
    expect(all.map((res) => res.status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    expect(new Set(all.map((res) => res.body.data.requestId)).size).toBe(1);
    expect(await count(w.companyId)).toBe(1);
    const id = all[0]!.body.data.requestId as string;
    expect(history(id)).toEqual(["client_request_submitted"]);
    expect(events(id)).toHaveLength(1);
    // Later, with the job gone from view, and with its own site named.
    await owner("UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x' WHERE job_id = $1", [w.live, w.ceo.userId]);
    const again = await portalCall(w.client, "post", "/requests", { ...sent, siteId: w.depot });
    expect([again.status, again.body.data.job]).toEqual([200, null]);
    for (const change of [
      { subject: "Other" }, { details: "Other" }, { type: "emergency" }, { siteId: w.yard }, { jobId: undefined },
    ]) {
      const res = await portalCall(w.client, "post", "/requests", { ...sent, ...change });
      expect([res.status, res.body.error.code]).toEqual([409, "ID_IN_USE"]);
    }
    // The key is the client's own: another's is free.
    const theirs = await portalCall(w.otherClient, "post", "/requests", { ...sent, jobId: w.theirJob });
    expect(theirs.status).toBe(201);
    expect(await count(w.companyId)).toBe(2);
  });

  it("refuses text that is not text of the length, and writes nothing", async () => {
    const w = await world();
    for (const change of [
      { subject: "" }, { subject: "a".repeat(151) }, { subject: "two\nlines" }, { details: " " },
      { details: "a".repeat(2001) }, { type: "complaint" }, { requestKey: "x" }, { extra: 1 },
      { subject: "half \ud800 pair" }, { details: "\udc00" },
    ]) {
      expect((await portalCall(w.client, "post", "/requests", ask(change))).status).toBe(400);
    }
    expect(await count(w.companyId)).toBe(0);
    const id = await submit(w.client, { subject: "a".repeat(150), details: "d".repeat(2000) });
    expect((await portalCall(w.client, "get", `/requests/${id}?x=1`)).status).toBe(400);
    expect((await portalCall(w.client, "post", "/requests?x=1", ask())).status).toBe(400);
  });

  it("takes an emergency only where there is a number to ring, and answers with it", async () => {
    const w = await world();
    const none = await portalCall(w.client, "post", "/requests", ask({ type: "emergency" }));
    expect([none.status, none.body.error.code]).toEqual([422, "EMERGENCY_UNAVAILABLE"]);
    expect(await count(w.companyId)).toBe(0);
    const set = await owner(
      "UPDATE tenant.configurations SET contact_phone = '0113 496 0000' WHERE company_id = $1 RETURNING company_id",
      [w.companyId],
    );
    expect(set).toHaveLength(1);
    const res = await portalCall(w.client, "post", "/requests", ask({ type: "emergency" }));
    expect([res.status, res.body.data.companyPhone]).toEqual([201, "0113 496 0000"]);
  });

  it("holds 20 a day under parallel submits, and says when to come back", async () => {
    const w = await world();
    for (let i = 0; i < 18; i += 1) await seedRequest(w.client, { submitted_at: ago(1) });
    await seedRequest(w.client, { submitted_at: ago(25) });
    const all = await Promise.all(Array.from({ length: 5 }, () => portalCall(w.client, "post", "/requests", ask())));
    expect(all.map((res) => res.status).sort()).toEqual([201, 201, 429, 429, 429]);
    const refused = all.find((res) => res.status === 429)!;
    expect(refused.body.error.code).toBe("RATE_LIMITED");
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(22 * 3600);
    // Another client's count is its own.
    await submit(w.otherClient);
  });

  it("holds 100 open under parallel submits", async () => {
    const w = await world();
    for (let i = 0; i < 99; i += 1) await seedRequest(w.client, { submitted_at: ago(48) });
    const all = await Promise.all(Array.from({ length: 4 }, () => portalCall(w.client, "post", "/requests", ask())));
    expect(all.map((res) => res.status).sort()).toEqual([201, 429, 429, 429]);
    await owner("UPDATE portal.client_requests SET status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now() WHERE company_id = $1 AND subject = 'Old'", [w.companyId, w.ceo.userId]);
    await submit(w.client);
  });

  it("is refused to a deactivated account, an inactive client and an ended session", async () => {
    const w = await world();
    const refused = async () => {
      const res = await portalCall(w.client, "post", "/requests", ask());
      expect(res.status).toBe(401);
      expect(await count(w.companyId)).toBe(0);
    };
    await owner("UPDATE portal.sessions SET revoked_at = now(), revoked_reason = 'logout' WHERE session_id = $1", [w.client.sessionId]);
    await refused();
    Object.assign(w.client, { sessionId: randomUUID() });
    await newSession(w.client);
    await owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [w.acme]);
    await refused();
    // Active again, the session made before the switch-off stays dead.
    await owner("UPDATE operational.clients SET status = 'active' WHERE client_id = $1", [w.acme]);
    await refused();
    Object.assign(w.client, { sessionId: randomUUID() });
    await newSession(w.client);
    await submit(w.client);
    await owner(
      "UPDATE portal.accounts SET status = 'deactivated', deactivated_at = now(), deactivated_by = $2 WHERE account_id = $1",
      [w.client.accountId, w.ceo.userId],
    );
    expect((await portalCall(w.client, "post", "/requests", ask())).status).toBe(401);
    expect((await portalCall(w.client, "get", "/requests")).status).toBe(401);
    expect(await count(w.companyId)).toBe(1);
  });

  it("waits for a deactivation or a switch-off in progress and then refuses", async () => {
    const w = await world();
    const deactivated = await whileHolding(
      [
        [
          "UPDATE portal.accounts SET status = 'deactivated', deactivated_at = now(), deactivated_by = $2 WHERE account_id = $1",
          [w.client.accountId, w.ceo.userId],
        ],
      ],
      () => portalCall(w.client, "post", "/requests", ask()),
    );
    expect(deactivated.status).toBe(401);
    // A switch-off committed while the submit waits for its account.
    const switched = await whileHolding(
      [
        ["SELECT 1 FROM portal.accounts WHERE account_id = $1 FOR UPDATE", [w.otherClient.accountId]],
        ["UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [w.other]],
      ],
      () => portalCall(w.otherClient, "post", "/requests", ask()),
    );
    expect(switched.status).toBe(401);
    expect(await count(w.companyId)).toBe(0);
  });
});

describe("what a client reads of its requests", () => {
  it("is its own in scope, newest first and paged, and another's is as none", async () => {
    const w = await world();
    const stranger = await world();
    const [first, second, third] = [
      await submit(w.client, { jobId: w.live }),
      await submit(w.client, { siteId: w.yard }),
      await submit(w.client),
    ];
    const theirs = await submit(w.otherClient);
    const page = async (cursor?: string) =>
      (await portalCall(w.client, "get", `/requests?limit=2${cursor === undefined ? "" : `&cursor=${cursor}`}`)).body;
    const one = await page();
    const two = await page(one.pagination.nextCursor);
    expect([...one.data, ...two.data].map((r: { requestId: string }) => r.requestId)).toEqual([third, second, first]);
    expect(one.data[0]).not.toHaveProperty("details");
    const missing = await portalCall(w.client, "get", `/requests/${randomUUID()}`);
    for (const id of [theirs, await submit(stranger.client), "nonsense"]) {
      const res = await portalCall(w.client, "get", `/requests/${id}`);
      expect([res.status, res.body.error.code, res.body.error.message]).toEqual([
        missing.status, missing.body.error.code, missing.body.error.message,
      ]);
    }
    const about = async (jobId: string) =>
      (await portalCall(w.client, "get", `/requests?jobId=${jobId}`)).body.data.map((r: { requestId: string }) => r.requestId);
    expect(await about(w.live)).toEqual([first]);
    const absent = async (jobId: string) => {
      const res = await portalCall(w.client, "get", `/requests?jobId=${jobId}`);
      return [res.status, { ...res.body.error, requestId: undefined }];
    };
    const unknown = await absent(randomUUID());
    expect(unknown[0]).toBe(404);
    for (const jobId of [w.theirJob, "nonsense"]) expect(await absent(jobId)).toEqual(unknown);
    for (const query of ["status=open", "cursor=nonsense", "limit=201"]) {
      expect((await portalCall(w.client, "get", `/requests?${query}`)).status).toBe(400);
    }
    // Narrowed: the Yard's goes, the job no longer visible stays with no job.
    await owner("UPDATE portal.accounts SET all_sites = false WHERE account_id = $1", [w.client.accountId]);
    await owner("INSERT INTO portal.account_sites (company_id, account_id, site_id, added_by) VALUES ($1, $2, $3, $4)", [
      w.companyId, w.client.accountId, w.depot, w.ceo.userId,
    ]);
    await owner("UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2 WHERE job_id = $1", [w.live, w.ceo.userId]);
    const narrowed = (await portalCall(w.client, "get", "/requests")).body.data;
    expect(narrowed.map((r: { requestId: string }) => r.requestId)).toEqual([third, first]);
    expect([narrowed[1].job, narrowed[1].site.name]).toEqual([null, "Depot"]);
    expect((await portalCall(w.client, "get", `/requests/${second}`)).status).toBe(404);
    // The job is cancelled now, so not there.
    expect((await portalCall(w.client, "get", `/requests?jobId=${w.live}`)).status).toBe(404);
  });

  it("shows the answer, never who gave it or any linked job, and reads as closed after seven days", async () => {
    const w = await world();
    const id = await submit(w.client, { type: "additional_service", siteId: w.depot });
    await ok2(w.ceo, `/client-requests/${id}/acknowledge`);
    await ok2(w.ceo, `/client-requests/${id}/job`, { jobId: w.live });
    await ok2(w.ceo, `/client-requests/${id}/resolve`, { note: "Booked" });
    const read = async () => (await portalCall(w.client, "get", `/requests/${id}`)).body.data;
    const resolved = await read();
    expect(Object.keys(resolved).sort()).toEqual([
      "declineReason", "declinedAt", "details", "job", "requestId", "resolutionNote", "resolvedAt", "site",
      "status", "subject", "submittedAt", "type",
    ]);
    expect([resolved.status, resolved.resolutionNote, resolved.job]).toEqual(["resolved", "Booked", null]);
    expect(JSON.stringify(resolved)).not.toContain(w.ceo.userId);
    expect(JSON.stringify(resolved)).not.toContain(w.live);
    expect(history(id)).toContain("client_viewed_request");
    await age(id, "resolved_at", 7 * 24 + 1);
    expect((await read()).status).toBe("closed");
  });
});

/** A time of a request moved into the past: stamps are set once, so the triggers are off. */
const age = (requestId: string, column: "resolved_at" | "submitted_at", hours: number) =>
  pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(`UPDATE portal.client_requests SET ${column} = $2 WHERE request_id = $1`, [requestId, ago(hours)]);
  });

async function ok2(who: Person, path: string, body?: object) {
  const res = await call(who, "post", path, body);
  expect([path, res.status, res.body.error]).toEqual([path, 200, undefined]);
  return res.body.data;
}

const refusal = async (who: Person, path: string, body?: object) => {
  const res = await call(who, "post", path, body);
  return `${res.status} ${res.body.error?.code}`;
};

describe("staff and a request", () => {
  it("is taken step by step in order, a note or reason shown, each written once", async () => {
    const w = await world();
    const id = await submit(w.client, { jobId: w.live });
    const path = `/client-requests/${id}`;
    for (const [step, body] of [["start"], ["resolve", { note: "Done" }], ["close"]] as const) {
      expect(await refusal(w.pm, `${path}/${step}`, body)).toBe("409 STEP_NOT_ALLOWED");
    }
    const acknowledged = await ok2(w.pm, `${path}/acknowledge`);
    expect(acknowledged.acknowledged.by).toEqual({ userId: w.pm.userId, name: "Pat" });
    expect((await ok2(w.ceo, `${path}/acknowledge`)).acknowledged).toEqual(acknowledged.acknowledged);
    await ok2(w.pm, `${path}/start`);
    for (const body of [{}, { note: "" }, { note: "a".repeat(2001) }, { note: "Done", by: w.ceo.userId }]) {
      expect((await call(w.pm, "post", `${path}/resolve`, body)).status).toBe(400);
    }
    const resolved = await ok2(w.pm, `${path}/resolve`, { note: "Done" });
    expect(resolved).toMatchObject({ status: "resolved", resolved: { note: "Done" }, escalated: false });
    await ok2(w.pm, `${path}/resolve`, { note: "Done" });
    expect(await refusal(w.pm, `${path}/resolve`, { note: "Other" })).toBe("409 STEP_NOT_ALLOWED");
    expect(await refusal(w.pm, `${path}/decline`, { reason: "No" })).toBe("409 STEP_NOT_ALLOWED");
    expect((await ok2(w.pm, `${path}/close`)).status).toBe("closed");
    await ok2(w.pm, `${path}/close`);
    expect(history(id)).toEqual([
      "client_request_acknowledged", "client_request_closed", "client_request_in_progress",
      "client_request_resolved", "client_request_submitted",
    ]);
    expect((events(id)).map((e) => e.event_type)).toEqual([
      "ClientRequestAcknowledged", "ClientRequestInProgress", "ClientRequestResolved", "ClientRequestSubmitted",
    ]);
    const entry = audits(id).find((values) => values[1] === "client_request_resolved")!;
    // Job, previous and new value.
    expect([entry[8], JSON.parse(String(entry[11])), JSON.parse(String(entry[12]))]).toEqual([
      w.live, { status: "in_progress" }, { status: "resolved" },
    ]);
    expect(JSON.stringify(entry)).not.toContain("Done");

    const declined = await submit(w.client, { jobId: w.live });
    expect((await call(w.pm, "post", `/client-requests/${declined}/decline`, {})).status).toBe(400);
    await ok2(w.pm, `/client-requests/${declined}/decline`, { reason: "Not ours" });
    expect(await refusal(w.pm, `/client-requests/${declined}/acknowledge`)).toBe("409 STEP_NOT_ALLOWED");
    const seen = (await portalCall(w.client, "get", `/requests/${declined}`)).body.data;
    expect([seen.status, seen.declineReason]).toEqual(["declined", "Not ours"]);
  });

  it("belongs to the CEO and the manager it is routed to at that moment, and to nobody else", async () => {
    const w = await world();
    const stranger = await world();
    const byJob = await submit(w.client, { jobId: w.live });
    const bySite = await submit(w.client, { siteId: w.yard });
    const plain = await submit(w.client);
    const list = async (who: Person) =>
      (await call(who, "get", "/client-requests")).body.data.map((r: { requestId: string }) => r.requestId);
    expect(await list(w.ceo)).toEqual([plain, bySite, byJob]);
    expect(await list(w.pm)).toEqual([byJob]);
    expect(await list(w.otherPm)).toEqual([bySite]);
    expect(await list(stranger.ceo)).toEqual([]);
    const routes = (await call(w.ceo, "get", "/client-requests")).body.data.map((r: { routedTo: unknown }) => r.routedTo);
    expect(routes).toEqual([null, { userId: w.otherPm.userId, name: "Omar" }, { userId: w.pm.userId, name: "Pat" }]);
    for (const [who, id] of [[w.otherPm, byJob], [w.pm, bySite], [w.pm, plain], [stranger.ceo, byJob]] as const) {
      expect((await call(who, "get", `/client-requests/${id}`)).status).toBe(404);
      expect(await refusal(who, `/client-requests/${id}/acknowledge`)).toBe("404 NOT_FOUND");
      expect(await refusal(who, `/client-requests/${id}/decline`, { reason: "No" })).toBe("404 NOT_FOUND");
    }
    expect((await call(w.worker, "get", "/client-requests")).status).toBe(403);
    expect((await call(w.worker, "get", `/client-requests/${byJob}`)).status).toBe(403);
    expect(await refusal(w.worker, `/client-requests/${byJob}/acknowledge`)).toBe("403 FORBIDDEN");
    const detail = (await call(w.pm, "get", `/client-requests/${byJob}`)).body.data;
    expect(detail).toMatchObject({
      details: "Line one\nLine two",
      client: { clientId: w.acme, name: "Acme" }, job: { jobId: w.live, title: "Rewire" },
    });
    // The job given to another manager, the request goes with it.
    await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.otherPm.userId]);
    expect(await list(w.pm)).toEqual([]);
    expect(await refusal(w.pm, `/client-requests/${byJob}/acknowledge`)).toBe("404 NOT_FOUND");
    expect(await list(w.otherPm)).toEqual([bySite, byJob]);
    // A manager who is one no longer: the CEO's.
    await owner("UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1", [w.otherPm.userId]);
    const now = (await call(w.ceo, "get", "/client-requests")).body.data.map((r: { routedTo: unknown }) => r.routedTo);
    expect(now).toEqual([null, null, null]);
    expect(history(byJob)).toEqual(["client_request_submitted"]);
  });

  it("stands escalated after its type's hours, and reads closed after seven days, with no row changed", async () => {
    const w = await world();
    const made = new Map<string, boolean>();
    for (const [type, hours, escalated] of [
      ["emergency", 0, true], ["scheduling_change", 3.9, false], ["scheduling_change", 4.1, true],
      ["additional_service", 23.9, false], ["additional_service", 24.1, true],
      ["general_enquiry", 47.9, false], ["billing_query", 48.1, true],
    ] as const) {
      made.set(await seedRequest(w.client, { type, submitted_at: ago(hours) }), escalated);
    }
    const resolved = (hours: number) =>
      seedRequest(w.client, {
        status: "resolved", submitted_at: ago(500), resolved_by: w.ceo.userId, resolved_at: ago(hours), resolution_note: "x",
      });
    const [fresh, aged] = [await resolved(7 * 24 - 1), await resolved(7 * 24 + 1)];
    const before = await owner("SELECT * FROM portal.client_requests WHERE company_id = $1 ORDER BY request_id", [w.companyId]);
    const list = async (query: string) =>
      (await call(w.ceo, "get", `/client-requests?${query}`)).body.data as { requestId: string; escalated: boolean; status: string }[];
    const all = await list("limit=200");
    for (const [id, escalated] of made) expect(all.find((r) => r.requestId === id)?.escalated).toBe(escalated);
    const ids = async (query: string) => (await list(query)).map((r) => r.requestId).sort();
    const want = (escalated: boolean) => [...made].filter(([, e]) => e === escalated).map(([id]) => id).sort();
    expect(await ids("escalated=true")).toEqual(want(true));
    expect(await ids("escalated=false")).toEqual([...want(false), fresh, aged].sort());
    expect(await ids("status=resolved")).toEqual([fresh]);
    expect(await ids("status=closed")).toEqual([aged]);
    expect((await list("status=closed"))[0]!.status).toBe("closed");
    await ok2(w.ceo, `/client-requests/${aged}/close`);
    expect(await owner("SELECT * FROM portal.client_requests WHERE company_id = $1 ORDER BY request_id", [w.companyId])).toEqual(before);
    expect((await call(w.ceo, "get", "/client-requests?status=open&escalated=maybe")).status).toBe(400);
  });

  it("is taken once when two people take a step at once", async () => {
    const w = await world();
    const id = await submit(w.client, { jobId: w.live });
    const path = `/client-requests/${id}`;
    const both = await Promise.all([call(w.ceo, "post", `${path}/acknowledge`), call(w.pm, "post", `${path}/acknowledge`)]);
    expect(both.map((res) => res.status)).toEqual([200, 200]);
    expect(both[0]!.body.data.acknowledged).toEqual(both[1]!.body.data.acknowledged);
    const answers = await Promise.all([
      call(w.ceo, "post", `${path}/resolve`, { note: "Done" }),
      call(w.pm, "post", `${path}/decline`, { reason: "No" }),
    ]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    expect((history(id)).filter((type) => type !== "client_request_submitted")).toHaveLength(2);
  });

  it.each([
    ["job", "UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1"],
    ["site", "UPDATE operational.sites SET assigned_pm_id = $2, updated_at = now() WHERE site_id = $1"],
  ] as const)("is refused to a manager whose %s is being given away as they answer", async (of, give) => {
    const w = await world();
    const about = of === "job" ? { jobId: w.live } : { siteId: w.depot };
    const id = await submit(w.client, about);
    const res = await whileHolding([[give, [of === "job" ? w.live : w.depot, w.otherPm.userId]]], () =>
      call(w.pm, "post", `/client-requests/${id}/acknowledge`),
    );
    expect(res.status).toBe(404);
    expect(history(id)).toEqual(["client_request_submitted"]);
  });

  it("is read without waiting for a change of its job, and keeps the names of people since gone", async () => {
    const w = await world();
    const id = await submit(w.client, { jobId: w.live });
    await ok2(w.pm, `/client-requests/${id}/acknowledge`);
    const held = await whileHolding(
      [["SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR UPDATE", [w.live]]],
      () => {
        const read = call(w.pm, "get", `/client-requests/${id}`).then((res) => res.status);
        return Promise.race([read, new Promise<string>((resolve) => setTimeout(() => resolve("waited"), 300))]);
      },
    );
    expect(held).toBe(200);
    await owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [w.pm.userId]);
    const detail = (await call(w.ceo, "get", `/client-requests/${id}`)).body.data;
    expect([detail.acknowledged.by, detail.routedTo]).toEqual([{ userId: w.pm.userId, name: "Pat" }, null]);
  });

  it("names an invited manager as the one it is routed to, and a deactivated one not", async () => {
    const w = await world();
    const byJob = await submit(w.client, { jobId: w.live });
    const bySite = await submit(w.client, { siteId: w.yard });
    const routes = async () =>
      (await call(w.ceo, "get", "/client-requests")).body.data.map((r: { routedTo: unknown }) => r.routedTo);
    const invited = randomUUID();
    await owner("INSERT INTO identity.users (company_id, user_id, display_name, status) VALUES ($1, $2, 'Ines', 'invited')", [
      w.companyId, invited,
    ]);
    await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, 'pm')", [w.companyId, invited]);
    await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, invited]);
    await owner("UPDATE operational.sites SET assigned_pm_id = $2, updated_at = now() WHERE site_id = $1", [w.yard, invited]);
    const ines = { userId: invited, name: "Ines" };
    expect(await routes()).toEqual([ines, ines]);
    for (const id of [byJob, bySite]) {
      expect((await call(w.ceo, "get", `/client-requests/${id}`)).body.data.routedTo).toEqual(ines);
    }
    await owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [invited]);
    expect(await routes()).toEqual([null, null]);
  });

  it("lists a page with the same number of statements however many it holds", async () => {
    const w = await world();
    const statements = async () => {
      const found = await statementsDuring(pools.app, async () => {
        expect((await call(w.ceo, "get", "/client-requests")).status).toBe(200);
      });
      return found.length;
    };
    await submit(w.client, { jobId: w.live });
    const one = await statements();
    await submit(w.otherClient, { jobId: w.theirJob });
    await submit(w.client, { siteId: w.yard });
    await submit(w.client);
    // One more read for the routing of a site with no job.
    expect((await statements()) - one).toBeLessThanOrEqual(1);
  });

  it("links one job of the same client and site, by hand, and changes nothing outside the portal", async () => {
    const w = await world();
    const id = await submit(w.client, { type: "additional_service", siteId: w.depot });
    const path = `/client-requests/${id}/job`;
    const jobs = async () =>
      (await owner("SELECT job_id, status, updated_at FROM operational.jobs WHERE company_id = $1 ORDER BY job_id", [w.companyId]));
    const yardJob = await w.job(w.acme, w.yard, w.otherPm);
    const notMine = await w.job(w.acme, w.depot, w.otherPm);
    const before = await jobs();
    for (const jobId of [w.theirJob, yardJob, randomUUID()]) {
      expect(await refusal(w.ceo, path, { jobId })).toBe("404 NOT_FOUND");
    }
    // With no site named, the client is all that keeps another client's job out.
    const anywhere = await submit(w.client, { type: "additional_service" });
    expect(await refusal(w.ceo, `/client-requests/${anywhere}/job`, { jobId: w.theirJob })).toBe("404 NOT_FOUND");
    expect(await refusal(w.pm, path, { jobId: notMine })).toBe("404 NOT_FOUND");
    expect(await refusal(w.otherPm, path, { jobId: notMine })).toBe("404 NOT_FOUND");
    const linked = await ok2(w.pm, path, { jobId: w.live });
    expect(linked.linked).toMatchObject({ by: { name: "Pat" }, job: { jobId: w.live, title: "Rewire" } });
    expect(linked.status).toBe("open");
    await ok2(w.pm, path, { jobId: w.live });
    expect(await refusal(w.ceo, path, { jobId: notMine })).toBe("409 ALREADY_LINKED");
    const second = await submit(w.client, { type: "additional_service" });
    expect(await refusal(w.ceo, `/client-requests/${second}/job`, { jobId: w.live })).toBe("409 ALREADY_LINKED");
    const enquiry = await submit(w.client);
    expect(await refusal(w.ceo, `/client-requests/${enquiry}/job`, { jobId: notMine })).toBe("409 STEP_NOT_ALLOWED");
    await ok2(w.ceo, `/client-requests/${second}/decline`, { reason: "No" });
    expect(await refusal(w.ceo, `/client-requests/${second}/job`, { jobId: notMine })).toBe("409 STEP_NOT_ALLOWED");
    expect(await jobs()).toEqual(before);
    expect((history(id)).filter((type) => type === "job_created_from_client_request")).toHaveLength(1);
    expect((events(id)).find((e) => e.event_type === "ClientRequestJobCreated")?.payload).toEqual({
      requestId: id, clientId: w.acme, jobId: w.live,
    });
  });

  it("links no cancelled job, and not the job the request is about", async () => {
    const w = await world();
    const about = await submit(w.client, { type: "additional_service", jobId: w.live });
    const cancelled = await w.job(w.acme, w.depot, w.pm, "cancelled");
    for (const jobId of [w.live, cancelled]) {
      expect(await refusal(w.ceo, `/client-requests/${about}/job`, { jobId })).toBe("409 STEP_NOT_ALLOWED");
    }
    await ok2(w.ceo, `/client-requests/${about}/job`, { jobId: await w.job(w.acme, w.depot, w.pm) });
  });

  it("refuses a job given to another manager while the link waits for its lock", async () => {
    const w = await world();
    const id = await submit(w.client, { type: "additional_service", siteId: w.depot });
    let pending!: Promise<{ status: number }>;
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR UPDATE", [w.live]);
      pending = call(w.pm, "post", `/client-requests/${id}/job`, { jobId: w.live });
      await new Promise((resolve) => setTimeout(resolve, 500));
      await client.query("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [
        w.live, w.otherPm.userId,
      ]);
    });
    expect((await pending).status).toBe(404);
  });

  it("puts no subject, details, note or reason in any history entry or event", async () => {
    const w = await world();
    const marked = { subject: "MARK-subject", details: "MARK-details" };
    const done = await submit(w.client, { ...marked, type: "additional_service", siteId: w.depot });
    for (const step of ["acknowledge", "start"]) await ok2(w.ceo, `/client-requests/${done}/${step}`);
    await ok2(w.ceo, `/client-requests/${done}/job`, { jobId: w.live });
    await ok2(w.ceo, `/client-requests/${done}/resolve`, { note: "MARK-note" });
    await ok2(w.ceo, `/client-requests/${done}/close`);
    const no = await submit(w.client, marked);
    await ok2(w.ceo, `/client-requests/${no}/acknowledge`);
    await ok2(w.ceo, `/client-requests/${no}/start`);
    // From in progress too.
    expect((await ok2(w.ceo, `/client-requests/${no}/decline`, { reason: "MARK-reason" })).status).toBe("declined");
    await portalCall(w.client, "get", `/requests/${no}`);
    const written = JSON.stringify([audits(done), audits(no), events(done), events(no)]);
    expect(history(done).length).toBeGreaterThanOrEqual(6);
    expect(written).not.toContain("MARK");
  });

  it("pages the staff list across requests sent at the same moment", async () => {
    const w = await world();
    const submitted_at = ago(1);
    const made = [];
    for (let n = 0; n < 3; n += 1) made.push(await seedRequest(w.client, { submitted_at }));
    const seen: string[] = [];
    let cursor = "";
    do {
      const res = await call(w.ceo, "get", `/client-requests?limit=1${cursor}`);
      seen.push(...res.body.data.map((r: { requestId: string }) => r.requestId));
      cursor = res.body.pagination.nextCursor === null ? "" : `&cursor=${res.body.pagination.nextCursor}`;
    } while (cursor !== "" && seen.length < 10);
    expect([...seen].sort()).toEqual([...made].sort());
  });

  it("answers a repeated key whose site has left the account's list as none, and reads the list after its lock", async () => {
    const w = await world();
    const sent = ask({ siteId: w.yard });
    expect((await portalCall(w.client, "post", "/requests", sent)).status).toBe(201);
    const narrow = [
      ["UPDATE portal.accounts SET all_sites = false WHERE account_id = $1", [w.client.accountId]],
      [
        "INSERT INTO portal.account_sites (company_id, account_id, site_id, added_by) VALUES ($1, $2, $3, $4)",
        [w.companyId, w.client.accountId, w.depot, w.ceo.userId],
      ],
    ] as const;
    let pending!: Promise<{ status: number }>;
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT 1 FROM portal.accounts WHERE account_id = $1 FOR UPDATE", [w.client.accountId]);
      pending = portalCall(w.client, "post", "/requests", ask({ siteId: w.yard }));
      await new Promise((resolve) => setTimeout(resolve, 500));
      for (const [text, values] of narrow) await client.query(text, [...values]);
    });
    expect((await pending).status).toBe(404);
    expect((await portalCall(w.client, "post", "/requests", sent)).status).toBe(404);
    expect(await count(w.companyId)).toBe(1);
  });

  it("gives one job to one of two requests linked at once", async () => {
    const w = await world();
    const ids = [
      await submit(w.client, { type: "additional_service" }),
      await submit(w.client, { type: "additional_service" }),
    ];
    const answers = await Promise.all(ids.map((id) => call(w.ceo, "post", `/client-requests/${id}/job`, { jobId: w.live })));
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(answers.find((res) => res.status === 409)!.body.error.code).toBe("ALREADY_LINKED");
  });
});

describe("the portal account's scope", () => {
  const read = (who: Portal, actor: Parameters<typeof createExecutionContext>[0]["actor"]) =>
    createUnitOfWorkRunner({ pool: pools.app }).run(
      "portal",
      createExecutionContext({ companyId: toCompanyId(who.companyId), actor }),
      (uow) => readPortalScope(accountRepository, uow),
    );
  const actor = (who: Portal, clientId = who.clientId) => ({
    kind: "portal_user" as const, portalAccountId: who.accountId, clientId, role: "client" as const,
  });

  it("is the active account of the actor's own client, and otherwise not authenticated", async () => {
    const w = await world();
    expect(await read(w.client, actor(w.client))).toEqual({
      accountId: w.client.accountId, clientId: w.acme, contactName: "Cleo Client", siteIds: "all",
    });
    const refused = { status: 401 };
    await expect(read(w.client, actor(w.client, w.other))).rejects.toMatchObject(refused);
    await expect(read(w.client, { kind: "user", userId: w.ceo.userId, role: "ceo" })).rejects.toMatchObject(refused);
    await owner("UPDATE portal.accounts SET status = 'invited' WHERE account_id = $1", [w.client.accountId]);
    await expect(read(w.client, actor(w.client))).rejects.toMatchObject(refused);
  });
});

describe("the table itself", () => {
  const attempt = async (text: string, values: unknown[], role: "app" | "owner" = "owner") => {
    try {
      await pools[role].withClient((client) => client.query(text, values));
      return "accepted";
    } catch (error) {
      const found = ((error as { cause?: unknown }).cause ?? error) as { code?: string; constraint?: string };
      return found.constraint ?? String(found.code);
    }
  };

  it("keeps the content, the order of the steps, a set stamp and every row", async () => {
    const w = await world();
    const id = await submit(w.client, { jobId: w.live });
    const set = (change: string, role?: "app", values: unknown[] = []) =>
      attempt(`UPDATE portal.client_requests SET ${change} WHERE request_id = $1`, [id, ...values], role);
    expect(await set("details = 'Rewritten'")).toBe("portal_column_frozen");
    expect(await set("type = 'emergency'")).toBe("portal_column_frozen");
    expect(await set("type = 'emergency'", "app")).toBe("42501");
    expect(await set("status = 'in_progress'")).toBe("client_requests_status_transition");
    expect(await set("status = 'resolved'")).toBe("client_requests_status_transition");
    expect(await set("status = 'declined'")).toBe("client_requests_declined_check");
    expect(await set("status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now()", "app", [w.ceo.userId])).toBe("accepted");
    expect(await set("acknowledged_by = $2", "app", [w.pm.userId])).toBe("portal_column_once");
    expect(await set("resulting_job_id = $2, linked_by = $3, linked_at = now()", "app", [w.theirJob, w.ceo.userId])).toBe(
      "client_requests_linked_job",
    );
    expect(await set("details = '[erased]', subject = '[erased]'", "app")).toBe("accepted");
    expect(await attempt("DELETE FROM portal.client_requests WHERE request_id = $1", [id])).toBe("portal_no_delete");
    expect(await attempt("DELETE FROM portal.client_requests WHERE request_id = $1", [id], "app")).toBe("42501");
  });

  it("holds no request of one client's site, job or account for another", async () => {
    const w = await world();
    const add = (change: Record<string, unknown>) => {
      const row = {
        company_id: w.companyId, request_key: randomUUID(), client_id: w.acme, account_id: w.client.accountId,
        type: "general_enquiry", subject: "s", details: "d", ...change,
      };
      const columns = Object.keys(row);
      return attempt(
        `INSERT INTO portal.client_requests (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
        "app",
      );
    };
    expect(await add({ site_id: w.theirs })).toBe("client_requests_site_id_fkey");
    expect(await add({ site_id: w.depot, job_id: w.theirJob })).toBe("client_requests_job_id_fkey");
    expect(await add({ job_id: w.live })).toBe("client_requests_job_site_check");
    expect(await add({ account_id: w.otherClient.accountId })).toBe("client_requests_account_client");
    expect(await add({ site_id: w.depot, job_id: w.live })).toBe("accepted");
  });
});
