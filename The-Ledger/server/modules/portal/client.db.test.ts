import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import {
  buildRegistries,
  createApiApp,
  createLogger,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  signPortalToken,
  type AuthKeys,
  type TestPools,
} from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { tenantModule } from "../tenant";
import { createPortalModule, PORTAL_RESPONSE_SCHEMAS } from "./index";

// UC6a-06, 07 and 12 (Phase 6a §4.4) through the real routes and database. Every column a client
// must not see holds a marker of its own, and every answer is searched for all of them. The rows of
// other modules are written by the owner with triggers off.

let pools: TestPools;
let auth: AuthKeys;
let app: ReturnType<typeof createApiApp>;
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
const seeded = (text: string, values: unknown[]) =>
  pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });

/** Every text a client must never be sent. */
const hidden: string[] = [];
const secret = (label: string) => {
  const value = `zz-${label}-${randomBytes(5).toString("hex")}`;
  hidden.push(value);
  return value;
};

type Role = "ceo" | "pm" | "worker";
interface Person {
  readonly companyId: string;
  readonly userId: string;
  readonly role: Role;
}

async function user(companyId: string, role: Role, displayName = secret("name")): Promise<Person> {
  const userId = randomUUID();
  hidden.push(userId);
  await owner(
    `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
     VALUES ($1, $2, $3, 'active', now())`,
    [companyId, userId, displayName],
  );
  await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
  await owner("INSERT INTO identity.sign_in_addresses (user_id, company_id, email) VALUES ($1, $2, $3)", [
    userId,
    companyId,
    `${secret("mail").toLowerCase()}@x.test`,
  ]);
  return { companyId, userId, role };
}

async function company() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  await owner(
    `INSERT INTO tenant.configurations (company_id, legal_name, default_currency, contact_email, contact_phone)
     VALUES ($1, $2, 'GBP', 'office@acme.test', '+44 1234 567890')`,
    [companyId, secret("legal")],
  );
  await owner(
    "INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1, plan_id FROM tenant.plans WHERE code = 'standard'",
    [companyId],
  );
  const ceo = await user(companyId, "ceo");
  const pm = await user(companyId, "pm", `Pat ${randomBytes(3).toString("hex")}`);
  const worker = await user(companyId, "worker");
  await seeded(
    "INSERT INTO operational.worker_profiles (company_id, user_id, classification, profile_label, created_by) VALUES ($1, $2, 'employee', $3, $4)",
    [companyId, worker.userId, secret("label"), ceo.userId],
  );
  await seeded(
    "INSERT INTO operational.worker_rates (company_id, worker_id, rate, rate_currency, set_by) VALUES ($1, $2, 8117.13, 'GBP', $3)",
    [companyId, worker.userId, ceo.userId],
  );
  hidden.push("8117.13");
  return { companyId, ceo, pm, worker };
}
type Company = Awaited<ReturnType<typeof company>>;

async function site(of: Company, clientId: string, status: "active" | "inactive" | "archived") {
  const siteId = randomUUID();
  await seeded(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city, address_postcode,
       address_country, site_type, status, access_notes, latitude, longitude, assigned_pm_id, created_by, archived_at, archived_by)
     VALUES ($1, $2, $3, 'Yard', '1 Road', 'Leeds', 'LS1 1AA', 'GB', 'office', $4::text, $5, 51.1234567, -1.7654321, $6, $7,
       CASE WHEN $4::text = 'archived' THEN now() END, CASE WHEN $4::text = 'archived' THEN $7::uuid END)`,
    [of.companyId, siteId, clientId, status, secret("access"), of.pm.userId, of.ceo.userId],
  );
  hidden.push("51.1234567", "1.7654321");
  await seeded(
    `INSERT INTO operational.site_contacts (company_id, contact_id, site_id, kind, name, role, phone, email, created_by)
     VALUES ($1, $2, $3, 'site', $4, $5, '+44 7000 111222', $6, $7)`,
    [of.companyId, randomUUID(), siteId, secret("cname"), secret("crole"), `${secret("cmail")}@x.test`, of.ceo.userId],
  );
  return siteId;
}

const STATUSES = ["draft", "scheduled", "active", "pending_closure", "closed", "cancelled"] as const;
type Status = (typeof STATUSES)[number];
const VISIBLE: readonly Status[] = ["scheduled", "active", "pending_closure", "closed"];

/** `title` is shown for a visible job and hidden for a draft or cancelled one. */
async function job(of: Company, clientId: string, siteId: string, status: Status, date: string) {
  const jobId = randomUUID();
  const title = VISIBLE.includes(status) ? `Job ${randomBytes(4).toString("hex")}` : secret(`${status}-title`);
  if (!VISIBLE.includes(status)) hidden.push(jobId);
  await seeded(
    `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, description, assigned_pm_id,
       scheduled_date, status, created_by, closed_at, closed_by, closure_notes, cancelled_at, cancelled_by, cancellation_reason, completed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text, $10,
       CASE WHEN $9::text = 'closed' THEN now() END, CASE WHEN $9::text = 'closed' THEN $10::uuid END,
       CASE WHEN $9::text = 'closed' THEN $11 END,
       CASE WHEN $9::text = 'cancelled' THEN now() END, CASE WHEN $9::text = 'cancelled' THEN $10::uuid END,
       CASE WHEN $9::text = 'cancelled' THEN $12 END,
       CASE WHEN $9::text IN ('pending_closure', 'closed') THEN now() END)`,
    [of.companyId, jobId, clientId, siteId, title, secret("desc"), of.pm.userId, date, status, of.ceo.userId,
      secret("closure"), secret("reason")],
  );
  return { jobId, title, siteId, status, date };
}

async function assign(of: Company, jobId: string, workerId: string, { removed = false, onSite = false } = {}) {
  const assignmentId = randomUUID();
  await seeded(
    `INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by, removed_at, removed_by, items_until)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() + interval '1 second' END, CASE WHEN $6 THEN $5::uuid END, CASE WHEN $6 THEN now() + interval '1 second' END)`,
    [of.companyId, assignmentId, jobId, workerId, of.ceo.userId, removed],
  );
  if (onSite) {
    await seeded(
      `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, offline_queued, recorded_by)
       VALUES ($1, $2, $3, $4, $5, 'in_progress', now(), false, $5) ON CONFLICT DO NOTHING`,
      [of.companyId, randomUUID(), assignmentId, jobId, workerId],
    );
  }
}

async function item(of: Company, table: "job_milestones" | "job_deliverables", jobId: string, removed = false) {
  const title = removed ? secret("removed-item") : `Item ${randomBytes(4).toString("hex")}`;
  await seeded(
    `INSERT INTO operational.${table} (company_id, ${table === "job_milestones" ? "milestone_id" : "deliverable_id"}, job_id, title, description, status, created_by, removed_at, removed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8 THEN now() END, CASE WHEN $8 THEN $7::uuid END)`,
    [of.companyId, randomUUID(), jobId, title, secret("item-desc"), table === "job_milestones" ? "upcoming" : "pending", of.ceo.userId, removed],
  );
  return title;
}

/** A client with a site of each status and a job of each status; one more job on the archived site. */
async function client(of: Company) {
  const clientId = randomUUID();
  const name = `Client ${randomBytes(4).toString("hex")}`;
  await seeded(
    `INSERT INTO operational.clients (company_id, client_id, name, email, phone, billing_address, payment_terms_days, created_by)
     VALUES ($1, $2, $3, $4, '+44 7999 888777', $5, 97, $6)`,
    [of.companyId, clientId, name, `${secret("billmail")}@x.test`, secret("billing"), of.ceo.userId],
  );
  hidden.push("7999 888777", "7000 111222");
  const sites = {
    active: await site(of, clientId, "active"),
    inactive: await site(of, clientId, "inactive"),
    archived: await site(of, clientId, "archived"),
  };
  const jobs = {
    draft: await job(of, clientId, sites.active, "draft", "2030-01-01"),
    scheduled: await job(of, clientId, sites.active, "scheduled", "2030-01-02"),
    active: await job(of, clientId, sites.inactive, "active", "2030-01-03"),
    pending_closure: await job(of, clientId, sites.active, "pending_closure", "2030-01-04"),
    closed: await job(of, clientId, sites.inactive, "closed", "2030-01-05"),
    cancelled: await job(of, clientId, sites.active, "cancelled", "2030-01-06"),
    archived: await job(of, clientId, sites.archived, "closed", "2030-01-07"),
  };
  await assign(of, jobs.scheduled.jobId, of.worker.userId);
  // A worker has one open shift: the company's first client has it.
  await assign(of, jobs.active.jobId, of.worker.userId, { onSite: true });
  await assign(of, jobs.closed.jobId, of.worker.userId);
  const gone = await user(of.companyId, "worker");
  await assign(of, jobs.active.jobId, gone.userId, { removed: true });
  const milestone = await item(of, "job_milestones", jobs.active.jobId);
  const deliverable = await item(of, "job_deliverables", jobs.active.jobId);
  await item(of, "job_milestones", jobs.active.jobId, true);
  await item(of, "job_deliverables", jobs.active.jobId, true);
  return { clientId, name, sites, jobs, milestone, deliverable };
}

/** An active account of the client with a live session, and its token. */
async function account(of: Company, clientId: string, siteIds?: readonly string[]) {
  const accountId = randomUUID();
  const sessionId = randomUUID();
  const email = `${randomUUID()}@example.com`;
  await seeded(
    `INSERT INTO portal.accounts (company_id, account_id, client_id, email, contact_name, status, all_sites, created_by)
     VALUES ($1, $2, $3, $4, 'Bea', 'active', $5, $6)`,
    [of.companyId, accountId, clientId, email, siteIds === undefined, of.ceo.userId],
  );
  for (const siteId of siteIds ?? []) {
    await seeded(
      "INSERT INTO portal.account_sites (company_id, account_id, site_id, added_by) VALUES ($1, $2, $3, $4)",
      [of.companyId, accountId, siteId, of.ceo.userId],
    );
  }
  await seeded(
    `INSERT INTO portal.sessions (company_id, session_id, account_id, absolute_expires_at, lifecycle_version, client_switch_offs)
     SELECT $1, $2, $3, now() + interval '1 day', lifecycle_version, 0 FROM tenant.companies WHERE company_id = $1`,
    [of.companyId, sessionId, accountId],
  );
  const token = await signPortalToken(
    { sub: accountId, company_id: of.companyId, client_id: clientId, role: "client", sid: sessionId },
    auth.portal,
  );
  return { accountId, sessionId, email, token };
}

const portal = (who: { token: string }, path: string) =>
  supertest(app).get(`/portal/v1${path}`).set("Authorization", `Bearer ${who.token}`);

async function seen(who: { token: string }, path: string) {
  const res = await portal(who, path);
  expect([path, res.status, res.body.error]).toEqual([path, 200, undefined]);
  return res.body;
}

async function staff(who: Person, method: "get" | "put", path: string, body?: object) {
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
const answer = async (who: Person, method: "get" | "put", path: string, body?: object) => {
  const res = await staff(who, method, path, body);
  return [res.status, res.body?.error?.code];
};

/** The audit entries of one type, by the values their inserts sent. */
const audits = (companyId: string, type: string) =>
  sent.filter((values) => values[0] === companyId && values[1] === type);

/** X with its account, beside Y and a client of another company. */
async function world() {
  const own = await company();
  const x = await client(own);
  const y = await client(own);
  const other = await company();
  const z = await client(other);
  return { own, x, y, other, z, me: await account(own, x.clientId) };
}
type World = Awaited<ReturnType<typeof world>>;

const submit = (who: { token: string }, jobId: string) =>
  supertest(app)
    .post("/portal/v1/requests")
    .set("Authorization", `Bearer ${who.token}`)
    .send({ requestKey: randomUUID(), type: "general_enquiry", subject: "Gate", details: "Please call.", jobId });

/** A photo shared from the job, as the row stands; no file is behind it: a link is only signed. */
async function shareOf(of: Company, its: Awaited<ReturnType<typeof client>>, status: "active" | "revoked" = "active") {
  const shareId = randomUUID();
  const title = status === "active" ? `Photo ${randomBytes(4).toString("hex")}` : secret("revoked-share");
  await seeded(
    `INSERT INTO portal.document_shares (company_id, share_id, client_id, site_id, job_id, kind, category, title,
       report_submission_id, source_file_id, storage_key, content_type, size_bytes, status, shared_by, revoked_by, revoked_at)
     VALUES ($1, $2, $3, $4, $5, 'report_photo', 'site_photo', $6, $7, $8, $9, 'image/jpeg', 10, $10, $11,
       CASE WHEN $10 = 'revoked' THEN $11::uuid END, CASE WHEN $10 = 'revoked' THEN now() END)`,
    [
      of.companyId, shareId, its.clientId, its.sites.active, its.jobs.scheduled.jobId, title, randomUUID(), randomUUID(),
      `${of.companyId}/files/${randomUUID()}`, status, of.ceo.userId,
    ],
  );
  return { shareId, title };
}

type Asked = World & { requestId: string; shareId: string };
const ROUTES: Record<keyof typeof PORTAL_RESPONSE_SCHEMAS, (w: Asked) => string> = {
  "GET /me": () => "/me",
  "GET /dashboard": () => "/dashboard",
  "GET /sites": () => "/sites",
  "GET /sites/:siteId": (w) => `/sites/${w.x.sites.active}`,
  "GET /jobs": () => "/jobs",
  "GET /jobs/:jobId": (w) => `/jobs/${w.x.jobs.active.jobId}`,
  "GET /documents": () => "/documents",
  "GET /documents/:shareId": (w) => `/documents/${w.shareId}`,
  "POST /documents/:shareId/download": (w) => `/documents/${w.shareId}/download`,
  "GET /requests": () => "/requests",
  "GET /requests/:requestId": (w) => `/requests/${w.requestId}`,
  "POST /requests": () => "/requests",
};

describe("every portal route", () => {
  let w: Asked;
  let others: string[];
  beforeAll(async () => {
    const made = await world();
    // So that the summary's and the crew name's writers are stored too.
    await staff(made.own.ceo, "put", `/job-summaries/${made.x.jobs.active.jobId}`, { summary: "Work planned." });
    await staff(made.own.ceo, "put", `/crew-names/${made.own.worker.userId}`, { firstName: "Sam", roleLabel: "Fitter" });
    const requestId = (await submit(made.me, made.x.jobs.active.jobId)).body.data.requestId;
    const { shareId } = await shareOf(made.own, made.x);
    await shareOf(made.own, made.x, "revoked");
    const theirs = [await shareOf(made.own, made.y), await shareOf(made.other, made.z)];
    others = theirs.flatMap((share) => [share.shareId, share.title]);
    w = { ...made, requestId, shareId };
  });

  it.each(Object.entries(ROUTES))("%s answers its schema and no hidden or foreign text", async (route, path) => {
    const submits = route === "POST /requests";
    const asked = route.startsWith("POST")
      ? supertest(app).post(`/portal/v1${path(w)}`).set("Authorization", `Bearer ${w.me.token}`)
      : portal(w.me, path(w));
    const res = submits ? await submit(w.me, w.x.jobs.active.jobId) : await asked;
    expect(res.status).toBe(submits ? 201 : 200);
    expect(PORTAL_RESPONSE_SCHEMAS[route as keyof typeof PORTAL_RESPONSE_SCHEMAS].safeParse(res.body).success).toBe(true);
    const whole = JSON.stringify(res.headers) + res.text;
    const foreign = [w.y, w.z].flatMap((c) => [
      c.clientId,
      c.name,
      c.milestone,
      c.deliverable,
      ...Object.values(c.sites),
      ...Object.values(c.jobs).flatMap((j) => [j.jobId, j.title]),
    ]);
    expect([...hidden, ...foreign, ...others].filter((text) => whole.includes(text))).toEqual([]);
    expect(whole).not.toMatch(/internal|UserId|rate|switchOffs|latitude|accessNotes/i);
  });

  it("answers a closed job, which holds closure notes, with none of them", async () => {
    const res = await portal(w.me, `/jobs/${w.x.jobs.closed.jobId}`);
    expect(res.status).toBe(200);
    expect(hidden.filter((text) => res.text.includes(text))).toEqual([]);
  });

  it.each(Object.entries(ROUTES))("%s refuses a staff token", async (route, path) => {
    const sid = randomUUID();
    await owner(
      `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
       SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
      [sid, w.own.companyId, w.own.ceo.userId],
    );
    const { companyId, userId, role } = w.own.ceo;
    const token = await signPlatformToken(
      { sub: userId, company_id: companyId, role, email: "x@example.invalid", sid },
      auth.platform,
    );
    const url = `/portal/v1${path(w)}`;
    const request = route.startsWith("POST") ? supertest(app).post(url).send({}) : supertest(app).get(url);
    expect((await request.set("Authorization", `Bearer ${token}`)).status).toBe(401);
  });

  it("takes no query but its own", async () => {
    for (const path of ["/me?x=1", "/dashboard?siteId=1", "/sites?status=active", "/jobs?clientId=x", `/jobs/${w.x.jobs.active.jobId}?a=1`, "/jobs?status=draft", "/jobs?siteId=a&siteId=b"]) {
      expect([path, (await portal(w.me, path)).status]).toEqual([path, 400]);
    }
  });
});

describe("what a client sees", () => {
  it("shows their own company, client and account", async () => {
    const w = await world();
    const { data } = await seen(w.me, "/me");
    expect(data).toEqual({
      company: { name: expect.any(String), contactEmail: "office@acme.test", contactPhone: "+44 1234 567890" },
      emergencyAvailable: true,
      account: { email: w.me.email, contactName: "Bea" },
      client: { name: w.x.name },
    });
    await owner("UPDATE tenant.configurations SET contact_phone = NULL WHERE company_id = $1", [w.own.companyId]);
    expect((await seen(w.me, "/me")).data.emergencyAvailable).toBe(false);
  });

  it("lists active and inactive sites, and an archived site's jobs but not the site", async () => {
    const w = await world();
    const { active, inactive, archived } = w.x.sites;
    expect((await seen(w.me, "/sites")).data.map((s: { siteId: string }) => s.siteId)).toEqual([active, inactive].sort());
    expect((await seen(w.me, `/sites/${inactive}`)).data.status).toBe("inactive");
    expect((await portal(w.me, `/sites/${archived}`)).status).toBe(404);
    expect((await seen(w.me, `/jobs?siteId=${archived}`)).data.map((j: { jobId: string }) => j.jobId)).toEqual([w.x.jobs.archived.jobId]);
  });

  it("lists the four statuses, filters, and counts the same on the dashboard", async () => {
    const w = await world();
    const { jobs } = w.x;
    const visible = [jobs.scheduled, jobs.active, jobs.pending_closure, jobs.closed, jobs.archived];
    expect((await seen(w.me, "/jobs")).data.map((j: { jobId: string }) => j.jobId)).toEqual(visible.map((j) => j.jobId));
    expect((await seen(w.me, "/jobs?status=closed")).data).toHaveLength(2);
    const { data } = await seen(w.me, "/dashboard");
    expect([data.sites, data.jobs]).toEqual([2, { scheduled: 1, active: 1, pending_closure: 1, closed: 2 }]);
    expect(data.openRequests).toBe(0);
    await submit(w.me, jobs.active.jobId);
    expect((await seen(w.me, "/dashboard")).data.openRequests).toBe(1);
    expect(data.nextJobs.map((j: { jobId: string }) => j.jobId)).toEqual([jobs.scheduled.jobId, jobs.active.jobId]);
  });

  it("shows crew by the staff's names only, on scheduled and active jobs, with milestones and deliverables", async () => {
    const w = await world();
    const detail = async (jobId: string) => (await seen(w.me, `/jobs/${jobId}`)).data;
    const before = await detail(w.x.jobs.active.jobId);
    expect(before.crew).toEqual([{ name: null, role: null, onSite: true }]);
    expect([before.milestones.map((m: { title: string }) => m.title), before.deliverables.map((d: { title: string }) => d.title)])
      .toEqual([[w.x.milestone], [w.x.deliverable]]);
    expect(before.summary).toBeNull();
    expect(before.managerName).toMatch(/^Pat /);

    await staff(w.own.ceo, "put", `/crew-names/${w.own.worker.userId}`, { firstName: " Sam ", roleLabel: "Fitter" });
    await staff(w.own.ceo, "put", `/job-summaries/${w.x.jobs.active.jobId}`, { summary: "New boiler.\nTwo days." });
    const after = await detail(w.x.jobs.active.jobId);
    expect(after.crew).toEqual([{ name: "Sam", role: "Fitter", onSite: true }]);
    expect(after.summary).toBe("New boiler.\nTwo days.");
    expect((await detail(w.x.jobs.scheduled.jobId)).crew).toEqual([{ name: "Sam", role: "Fitter", onSite: false }]);
    expect((await detail(w.x.jobs.closed.jobId)).crew).toEqual([]);
    // An erased entry is shown as no name.
    await owner("UPDATE portal.staff_client_names SET first_name = '[erased]' WHERE company_id = $1", [w.own.companyId]);
    expect((await detail(w.x.jobs.active.jobId)).crew).toEqual([{ name: null, role: "Fitter", onSite: true }]);
  });

  it.each([
    ["deactivated", "UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1"],
    ["made a worker", "UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1"],
  ])("names no manager who has been %s", async (_, change) => {
    const w = await world();
    await seeded(change, [w.own.pm.userId]);
    expect((await seen(w.me, `/jobs/${w.x.jobs.active.jobId}`)).data.managerName).toBeNull();
  });

  it("answers every id outside the scope as one that does not exist", async () => {
    const w = await world();
    const narrowed = await account(w.own, w.y.clientId, [w.y.sites.active]);
    const refusal = async (who: { token: string }, path: string) => {
      const res = await portal(who, path);
      return [res.status, { ...res.body.error, requestId: undefined }];
    };
    const none = await refusal(w.me, `/jobs/${randomUUID()}`);
    expect(none[0]).toBe(404);
    for (const path of [
      `/jobs/${w.y.jobs.active.jobId}`,
      `/jobs/${w.z.jobs.active.jobId}`,
      `/jobs/${w.x.jobs.draft.jobId}`,
      `/jobs/${w.x.jobs.cancelled.jobId}`,
      "/jobs/nonsense",
      `/sites/${w.y.sites.active}`,
      `/sites/${w.z.sites.active}`,
      `/sites/${w.x.sites.archived}`,
      `/sites/${randomUUID()}`,
      `/jobs?siteId=${w.y.sites.active}`,
      `/jobs?siteId=${w.z.sites.active}`,
      `/jobs?siteId=${randomUUID()}`,
    ]) {
      expect([path, await refusal(w.me, path)]).toEqual([path, none]);
    }
    for (const path of [`/sites/${w.y.sites.inactive}`, `/jobs/${w.y.jobs.active.jobId}`, `/jobs?siteId=${w.y.sites.inactive}`]) {
      expect([path, await refusal(narrowed, path)]).toEqual([path, none]);
    }
    expect((await seen(narrowed, "/sites")).data).toHaveLength(1);
    expect((await seen(narrowed, "/dashboard")).data.jobs).toEqual({ scheduled: 1, active: 0, pending_closure: 1, closed: 0 });
  });

  it("shows nothing to an account narrowed to no site", async () => {
    const w = await world();
    const empty = await account(w.own, w.y.clientId, []);
    expect((await seen(empty, "/sites")).data).toEqual([]);
    expect((await seen(empty, "/jobs")).data).toEqual([]);
    expect((await seen(empty, "/dashboard")).data).toEqual({
      sites: 0,
      jobs: { scheduled: 0, active: 0, pending_closure: 0, closed: 0 },
      openRequests: 0,
      nextJobs: [],
      latestDocuments: [],
    });
    expect((await portal(empty, `/jobs/${w.y.jobs.active.jobId}`)).status).toBe(404);
  });

  it("pages by a cursor that gives another account nothing more", async () => {
    const w = await world();
    const all: string[] = [];
    let cursor: string | null = "";
    let first = "";
    while (cursor !== null) {
      const body: { data: { jobId: string }[]; pagination: { nextCursor: string | null } } = await seen(
        w.me,
        `/jobs?limit=2&cursor=${cursor}`,
      );
      all.push(...body.data.map((j) => j.jobId));
      cursor = body.pagination.nextCursor;
      first ||= cursor!;
    }
    expect(all).toHaveLength(5);
    const theirs = await account(w.own, w.y.clientId);
    const got = (await seen(theirs, `/jobs?cursor=${first}`)).data.map((j: { jobId: string }) => j.jobId);
    expect(got.filter((id: string) => !Object.values(w.y.jobs).some((j) => j.jobId === id))).toEqual([]);
    const bad = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    for (const value of ["x", bad({ scheduledDate: "2030-02-30", jobId: randomUUID() }), bad({ scheduledDate: "0000-01-01", jobId: randomUUID() }), bad({ scheduledDate: "10000-01-01", jobId: randomUUID() }), bad({ siteId: randomUUID() })]) {
      expect((await portal(w.me, `/jobs?cursor=${value}`)).status).toBe(400);
    }
    expect((await portal(w.me, "/sites?cursor=x")).status).toBe(400);
  });

  it("records each detail read and the dashboard, and no list, refusal or HEAD", async () => {
    const w = await world();
    const of = () =>
      ["client_viewed_dashboard", "client_viewed_site", "client_viewed_job"].map((type) => audits(w.own.companyId, type).length);
    for (const path of ["/me", "/sites", "/jobs"]) await seen(w.me, path);
    await portal(w.me, `/jobs/${w.y.jobs.active.jobId}`);
    await supertest(app).head(`/portal/v1/jobs/${w.x.jobs.active.jobId}`).set("Authorization", `Bearer ${w.me.token}`);
    expect(of()).toEqual([0, 0, 0]);
    await seen(w.me, "/dashboard");
    await seen(w.me, `/sites/${w.x.sites.active}`);
    await seen(w.me, `/jobs/${w.x.jobs.active.jobId}`);
    expect(of()).toEqual([1, 1, 1]);
    const [entry] = audits(w.own.companyId, "client_viewed_job");
    expect(entry).toEqual(expect.arrayContaining(["client", w.me.accountId, w.x.clientId, w.x.jobs.active.jobId, w.x.sites.inactive]));
  });
});

/** Resolves once a statement of the application waits for a lock. */
async function lockWaiter(): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    const [row] = await owner<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND usename = 'ledger_app' AND wait_event_type = 'Lock'",
    );
    if (row!.n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("No statement waited for a lock");
}

async function shiftEnded(of: Company, jobId: string, workerId: string) {
  await seeded(
    `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at,
       break_minutes, offline_queued, recorded_by, start_received_at, end_received_at)
     SELECT company_id, gen_random_uuid(), assignment_id, job_id, worker_id, 'ended', now() - interval '3 hours',
       now() - interval '2 hours', 0, false, worker_id, now(), now()
       FROM operational.job_assignments WHERE company_id = $1 AND job_id = $2 AND worker_id = $3`,
    [of.companyId, jobId, workerId],
  );
}

describe("what else a client is shown", () => {
  const ids = (jobs: readonly { jobId: string }[]) => jobs.map((job) => job.jobId);

  it("gives every value of a job's detail", async () => {
    const w = await world();
    const { jobId, title } = w.x.jobs.active;
    await seeded("UPDATE operational.jobs SET scheduled_end_date = '2030-01-20' WHERE job_id = $1", [jobId]);
    await seeded(
      "UPDATE operational.job_milestones SET status = 'completed', target_date = '2030-02-01', completed_date = '2030-02-03' WHERE job_id = $1 AND title = $2",
      [jobId, w.x.milestone],
    );
    await seeded(
      "UPDATE operational.job_deliverables SET status = 'submitted', issued_date = '2030-02-04' WHERE job_id = $1 AND title = $2",
      [jobId, w.x.deliverable],
    );
    expect((await seen(w.me, `/jobs/${jobId}`)).data).toEqual({
      jobId,
      title,
      site: { siteId: w.x.sites.inactive, name: "Yard" },
      scheduledDate: "2030-01-03",
      scheduledEndDate: "2030-01-20",
      status: "active",
      summary: null,
      managerName: expect.stringMatching(/^Pat /),
      crew: [{ name: null, role: null, onSite: true }],
      milestones: [{ title: w.x.milestone, status: "completed", targetDate: "2030-02-01", completedDate: "2030-02-03" }],
      deliverables: [{ title: w.x.deliverable, status: "submitted", issuedDate: "2030-02-04" }],
    });
    expect((await seen(w.me, `/sites/${w.x.sites.active}`)).data).toEqual({
      siteId: w.x.sites.active,
      name: "Yard",
      address: { street: "1 Road", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
      siteType: "office",
      status: "active",
    });
  });

  it("shows no crew on a job awaiting closure, and nobody on site for an ended shift", async () => {
    const w = await world();
    const other = await user(w.own.companyId, "worker");
    await assign(w.own, w.x.jobs.pending_closure.jobId, other.userId);
    await assign(w.own, w.x.jobs.scheduled.jobId, other.userId);
    await shiftEnded(w.own, w.x.jobs.scheduled.jobId, other.userId);
    expect((await seen(w.me, `/jobs/${w.x.jobs.pending_closure.jobId}`)).data.crew).toEqual([]);
    const { crew } = (await seen(w.me, `/jobs/${w.x.jobs.scheduled.jobId}`)).data;
    expect(crew.map((member: { onSite: boolean }) => member.onSite)).toEqual([false, false]);
  });

  it("gives at most five next jobs, none of the past", async () => {
    const w = await world();
    const past = await job(w.own, w.x.clientId, w.x.sites.active, "scheduled", "2000-01-01");
    const more = [];
    for (const day of ["11", "12", "13", "14"]) {
      more.push(await job(w.own, w.x.clientId, w.x.sites.active, "scheduled", `2030-01-${day}`));
    }
    const next = ids((await seen(w.me, "/dashboard")).data.nextJobs);
    expect(next).toEqual([w.x.jobs.scheduled, w.x.jobs.active, ...more.slice(0, 3)].map((j) => j.jobId));
    expect(next).not.toContain(past.jobId);
  });

  it("counts the open requests of the sites an account reaches", async () => {
    const w = await world();
    await submit(w.me, w.x.jobs.scheduled.jobId);
    await submit(w.me, w.x.jobs.active.jobId);
    const narrowed = await account(w.own, w.y.clientId, []);
    expect((await seen(narrowed, "/dashboard")).data.openRequests).toBe(0);
    await owner("UPDATE portal.accounts SET all_sites = false WHERE account_id = $1", [w.me.accountId]);
    await seeded("INSERT INTO portal.account_sites (company_id, account_id, site_id, added_by) VALUES ($1, $2, $3, $4)", [
      w.own.companyId, w.me.accountId, w.x.sites.active, w.own.ceo.userId,
    ]);
    expect((await seen(w.me, "/dashboard")).data.openRequests).toBe(1);
  });

  it("pages sites, and jobs of one date, across every break", async () => {
    const w = await world();
    for (const day of ["02", "02", "03"]) await job(w.own, w.x.clientId, w.x.sites.active, "scheduled", `2030-01-${day}`);
    // A year Operational accepts, long before this one.
    await job(w.own, w.x.clientId, w.x.sites.active, "scheduled", "0206-05-01");
    for (const [path, key] of [["/jobs", "jobId"], ["/sites", "siteId"]] as const) {
      const whole = (await seen(w.me, path)).data.map((row: Record<string, string>) => row[key]);
      const paged: string[] = [];
      let cursor: string | null = "";
      while (cursor !== null) {
        const body: { data: Record<string, string>[]; pagination: { nextCursor: string | null } } = await seen(
          w.me,
          `${path}?limit=1&cursor=${cursor}`,
        );
        paged.push(...body.data.map((row) => row[key]!));
        cursor = body.pagination.nextCursor;
      }
      expect(paged).toEqual(whole);
    }
  });
});

describe("UC6a-06 job summaries", () => {
  it("are the CEO's and the job's manager's, on any status, recorded without their text", async () => {
    const w = await world();
    const other = await user(w.own.companyId, "pm");
    const path = `/job-summaries/${w.x.jobs.draft.jobId}`;
    const text = "Words the history must not hold";
    expect((await staff(w.own.pm, "put", path, { summary: ` ${text} ` })).body.data.summary).toBe(text);
    expect((await staff(w.own.ceo, "get", path)).body.data).toEqual({
      jobId: w.x.jobs.draft.jobId,
      summary: text,
      updatedAt: expect.any(String),
    });
    expect((await staff(w.own.pm, "put", path, { summary: text })).status).toBe(200);
    expect(await answer(other, "put", path, { summary: "Mine" })).toEqual([403, "FORBIDDEN"]);
    expect(await answer(other, "get", path)).toEqual([403, "FORBIDDEN"]);
    expect(await answer(w.own.worker, "put", path, { summary: "Mine" })).toEqual([403, "FORBIDDEN"]);
    expect(await answer(w.other.ceo, "put", path, { summary: "Mine" })).toEqual([404, "NOT_FOUND"]);
    for (const summary of ["", "a\rb", "x".repeat(2001)]) {
      expect((await answer(w.own.ceo, "put", path, { summary }))[0]).toBe(400);
    }
    expect((await answer(w.own.ceo, "put", path, { summary: "a", jobId: "b" }))[0]).toBe(400);
    const entries = audits(w.own.companyId, "client_job_summary_changed");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual(expect.arrayContaining([w.x.clientId, w.x.jobs.draft.jobId]));
    expect(JSON.stringify(entries)).not.toContain(text);
  });

  it("refuse a manager removed from the job while their request waits", async () => {
    const w = await world();
    const next = await user(w.own.companyId, "pm");
    const jobId = w.x.jobs.active.jobId;
    let release!: () => void;
    const freed = new Promise<void>((resolve) => (release = resolve));
    let taken!: () => void;
    const locked = new Promise<void>((resolve) => (taken = resolve));
    const change = pools.owner.inTransaction(async (client) => {
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query("UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1", [jobId, next.userId]);
      taken();
      await freed;
    });
    await locked;
    const writing = staff(w.own.pm, "put", `/job-summaries/${jobId}`, { summary: "Too late" }).then((res) => res);
    await lockWaiter();
    release();
    await change;
    expect((await writing).status).toBe(403);
    expect(audits(w.own.companyId, "client_job_summary_changed")).toHaveLength(0);
  });
});

describe("UC6a-07 client names", () => {
  it("refuses a PM removed from the only job of that worker while their request waits", async () => {
    const w = await world();
    const next = await user(w.own.companyId, "pm");
    const starter = await user(w.own.companyId, "worker");
    const jobId = w.x.jobs.scheduled.jobId;
    await assign(w.own, jobId, starter.userId);
    let release!: () => void;
    const freed = new Promise<void>((resolve) => (release = resolve));
    let taken!: () => void;
    const locked = new Promise<void>((resolve) => (taken = resolve));
    const change = pools.owner.inTransaction(async (client) => {
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query("UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1", [jobId, next.userId]);
      taken();
      await freed;
    });
    await locked;
    const writing = staff(w.own.pm, "put", `/crew-names/${starter.userId}`, { firstName: "Al", roleLabel: "Fitter" }).then(
      (res) => res,
    );
    await lockWaiter();
    release();
    await change;
    expect((await writing).status).toBe(403);
  });

  it("refuses a PM whose worker is taken off the job while their request waits", async () => {
    const w = await world();
    const starter = await user(w.own.companyId, "worker");
    const jobId = w.x.jobs.scheduled.jobId;
    await assign(w.own, jobId, starter.userId);
    let release!: () => void;
    const freed = new Promise<void>((resolve) => (release = resolve));
    let taken!: () => void;
    const locked = new Promise<void>((resolve) => (taken = resolve));
    const change = pools.owner.inTransaction(async (client) => {
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query("SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR UPDATE", [jobId]);
      await client.query(
        `UPDATE operational.job_assignments SET removed_at = now() + interval '1 second', removed_by = $3,
           items_until = now() + interval '1 second' WHERE job_id = $1 AND worker_id = $2`,
        [jobId, starter.userId, w.own.ceo.userId],
      );
      taken();
      await freed;
    });
    await locked;
    const writing = staff(w.own.pm, "put", `/crew-names/${starter.userId}`, { firstName: "Al", roleLabel: "Fitter" }).then(
      (res) => res,
    );
    await lockWaiter();
    release();
    await change;
    expect((await writing).status).toBe(403);
  });

  it("gives a PM the crew of draft jobs and of jobs awaiting closure", async () => {
    const w = await world();
    const [drafted, finishing] = [await user(w.own.companyId, "worker"), await user(w.own.companyId, "worker")];
    await assign(w.own, w.x.jobs.draft.jobId, drafted.userId);
    await assign(w.own, w.x.jobs.pending_closure.jobId, finishing.userId);
    for (const who of [drafted, finishing]) {
      await staff(w.own.ceo, "put", `/crew-names/${who.userId}`, { firstName: "Al", roleLabel: "Fitter" });
    }
    const { body } = await staff(w.own.pm, "get", "/crew-names");
    expect(body.data.map((row: { userId: string }) => row.userId)).toEqual([drafted.userId, finishing.userId].sort());
  });

  it("takes no query but the page's", async () => {
    const w = await world();
    expect(await answer(w.own.ceo, "get", "/crew-names?userId=x")).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("are the CEO's for any worker, and a PM's for those now on their own unfinished jobs", async () => {
    const w = await world();
    const idle = await user(w.own.companyId, "worker");
    const past = await user(w.own.companyId, "worker");
    await assign(w.own, w.x.jobs.closed.jobId, past.userId);
    await assign(w.own, w.x.jobs.active.jobId, idle.userId, { removed: true });
    const other = await user(w.own.companyId, "pm");
    const entry = { firstName: "Sam", roleLabel: "Fitter" };
    const path = (who: Person) => `/crew-names/${who.userId}`;

    expect((await staff(w.own.pm, "put", path(w.own.worker), entry)).body.data).toEqual({
      userId: w.own.worker.userId,
      ...entry,
      updatedAt: expect.any(String),
    });
    for (const [who, target] of [[w.own.pm, idle], [w.own.pm, past], [other, w.own.worker], [w.own.ceo, w.own.pm], [w.own.worker, w.own.worker]] as const) {
      expect(await answer(who, "put", path(target), entry)).toEqual([403, "FORBIDDEN"]);
    }
    expect(await answer(w.own.ceo, "put", path(w.other.worker), entry)).toEqual([404, "NOT_FOUND"]);
    expect((await answer(w.own.ceo, "put", path(idle), { firstName: "x".repeat(51), roleLabel: "a" }))[0]).toBe(400);
    expect((await answer(w.own.ceo, "put", path(idle), entry))[0]).toBe(200);

    await staff(w.own.ceo, "put", path(w.own.worker), entry);
    await staff(w.own.ceo, "put", path(w.own.worker), { ...entry, roleLabel: "Joiner" });
    const written = audits(w.own.companyId, "client_crew_name_changed").filter((values) => values.includes(w.own.worker.userId));
    expect(written).toHaveLength(2);
    expect(JSON.stringify(written)).not.toContain("Joiner");

    const listed = async (who: Person) =>
      (await staff(who, "get", "/crew-names")).body.data.map((row: { userId: string }) => row.userId);
    expect(await listed(w.own.ceo)).toEqual([w.own.worker.userId, idle.userId].sort());
    expect(await listed(w.own.pm)).toEqual([w.own.worker.userId]);
    expect(await listed(other)).toEqual([]);
    expect(await listed(w.other.ceo)).toEqual([]);
  });
});

describe("a staff list", () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });
  const list = async (who: Person, path: string) => {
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
    const res = await supertest(app).get(`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return [res.status, res.body?.error?.code];
  };

  it.each([
    "/client-portal/accounts",
    "/client-portal/crew-names",
    "/client-portal/shares",
    "/client-portal/shareable",
    "/client-requests",
  ])("%s refuses a query field it does not know, after the role", async (path) => {
    expect(await list(w.own.ceo, `${path}?companyId=x`)).toEqual([400, "VALIDATION_ERROR"]);
    expect(await list(w.own.worker, `${path}?companyId=x`)).toEqual([403, "FORBIDDEN"]);
  });

  it("still pages the accounts", async () => {
    expect((await list(w.own.ceo, "/client-portal/accounts?limit=1&cursor="))[0]).toBe(200);
  });
});
