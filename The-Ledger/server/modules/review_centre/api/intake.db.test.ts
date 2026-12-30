import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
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
  seedCompanies,
  createTestFileStorage,
  signPlatformToken,
  type AuthKeys,
  type TestPools,
} from "../../../platform/testing/index";
import { AppError } from "../../../platform";
import { createIdentityModule } from "../../identity";
import { operationalModule } from "../../operational";
import { tenantModule } from "../../tenant";
import { seedCatalogued } from "../catalogue-fixture.test";
import { createReviewCentreModule, type UsageCatalogue } from "../index";

// Intake (UC4-03 to 05), the limits, the sender's own lists and their files (UC4-14, 15, Q4-07),
// against the real database and through real HTTP.

const CABLE = randomUUID();
const catalogue: UsageCatalogue = {
  resolveStock: async (_uow, ids) => ids.filter((id) => id === CABLE).map((id) => ({ id, unit: "metres", active: false })),
  resolveAssets: async () => [],
  describeUsage: async () => ({ stock: [], assets: [] }),
  suggestStockLocations: async () => [],
  judgeNamedLocations: async () => null,
};

let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
let auth: AuthKeys;

/** The store's folder, and what a test lets happen between a confirm's copy and its locks. */
let root: string;
let beforeInspect: () => Promise<unknown> = async () => {};
/** As the adapter refuses in production: nowhere to keep a file. */
let storeRefuses = false;
const refuse = () => {
  if (storeRefuses) throw new AppError("FILES_UNAVAILABLE", 503, "File storage is not available.");
};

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
  root = mkdtempSync(path.join(os.tmpdir(), "ledger-files-"));
  const disk = createTestFileStorage({ root });
  const registries = buildRegistries({
    fileStorage: {
      ...disk,
      signUpload: async (...args) => (refuse(), disk.signUpload(...args)),
      signDownload: async (...args) => (refuse(), disk.signDownload(...args)),
      copy: async (...args) => (refuse(), disk.copy(...args)),
      inspect: async (key) => (await beforeInspect(), disk.inspect(key)),
    },
    modules: [
      createIdentityModule({ provideCeoReentry: true }),
      tenantModule,
      operationalModule,
      createReviewCentreModule({ usageCatalogue: catalogue, requireApprovalEffects: false }),
    ],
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
  rmSync(root, { recursive: true, force: true });
});

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };
type Body = Record<string, unknown>;

async function owner<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}

async function call(who: Person, method: "get" | "post", path: string, body?: object) {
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

async function ok(who: Person, path: string, body: object, status = 201) {
  const res = await call(who, "post", path, body);
  expect([path, res.status, res.body.error]).toEqual([path, status, undefined]);
  return res.body.data;
}

const send = (who: Person, what: "reports" | "expenses" | "issues", body: Body) =>
  call(who, "post", `/review-centre/me/${what}`, body);
const taken = (who: Person, what: "reports" | "expenses" | "issues", body: Body, status = 201) =>
  ok(who, `/review-centre/me/${what}`, body, status);
const refusedWith = async (answer: ReturnType<typeof send>) => {
  const res = await answer;
  return [res.status, res.body.error?.code];
};
const read = async (who: Person, path: string) => {
  const res = await call(who, "get", `/review-centre/me${path}`);
  expect([path, res.status]).toEqual([path, 200]);
  return res.body;
};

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

/** A company with a site and two workers; `job` makes a scheduled job with both on it. */
async function world() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const [ceo, pm, worker, other] = [
    await user(companyId, "ceo"),
    await user(companyId, "pm"),
    await user(companyId, "worker"),
    await user(companyId, "worker"),
  ];
  await seedCatalogued(pools.owner, companyId, ceo.userId, { stock: [CABLE] });
  const [clientId, siteId] = [randomUUID(), randomUUID()];
  await ok(ceo, "/clients", { clientId, name: "Acme" });
  await ok(ceo, "/sites", {
    siteId, clientId, name: "Depot", siteType: "office", assignedPmId: pm.userId,
    address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
  });
  for (const w of [worker, other]) await ok(ceo, "/workers", { userId: w.userId, classification: "employee", rate: "10.00" });
  let day = 10;
  const job = async (status = "scheduled") => {
    const jobId = randomUUID();
    await ok(ceo, "/jobs", {
      jobId, siteId, clientId, title: "Rewire", assignedPmId: pm.userId, scheduledDate: `2031-01-${(day += 1)}`,
    });
    await ok(pm, `/jobs/${jobId}/assignments`, { workerId: worker.userId });
    await ok(pm, `/jobs/${jobId}/assignments`, { workerId: other.userId });
    await move(jobId, status);
    return jobId;
  };
  return { companyId, siteId, ceo, pm, worker, other, job, jobId: await job() };
}

type World = Awaited<ReturnType<typeof world>>;

/** As the owner, whom no command stops: the job-state triggers allow one step at a time. */
async function move(jobId: string, to: string): Promise<void> {
  const steps = ["draft", "scheduled", "active", "pending_closure", "closed"];
  const [{ status }] = (await owner<{ status: string }>("SELECT status FROM operational.jobs WHERE job_id = $1", [
    jobId,
  ])) as [{ status: string }];
  const path = to === "cancelled" ? ["cancelled"] : steps.slice(steps.indexOf(status) + 1, steps.indexOf(to) + 1);
  for (const next of path) {
    // With the stamps each status asks for, in the name of the job's creator.
    await owner(
      `UPDATE operational.jobs SET status = $2::text, updated_at = now(),
              completed_at = CASE WHEN $2::text IN ('pending_closure', 'closed') THEN coalesce(completed_at, now()) END,
              closed_at = CASE WHEN $2::text = 'closed' THEN now() END,
              closed_by = CASE WHEN $2::text = 'closed' THEN created_by END,
              cancelled_at = CASE WHEN $2::text = 'cancelled' THEN now() END,
              cancelled_by = CASE WHEN $2::text = 'cancelled' THEN created_by END
        WHERE job_id = $1`,
      [jobId, next],
    );
  }
}

const expense = (jobId: string, change: Body = {}): Body => ({
  submissionId: randomUUID(), jobId, amount: "12.5", category: "travel", dateIncurred: "2026-03-02",
  description: "Parking", billableToClient: false, offlineQueued: false, ...change,
});
const issue = (jobId: string, change: Body = {}): Body => ({
  issueId: randomUUID(), jobId, issueType: "access", severity: "operational", title: "Gate", description: "Locked",
  costRequest: false, photos: [], offlineQueued: false, ...change,
});
const report = (shiftId: string, change: Body = {}): Body => ({
  submissionId: randomUUID(), shiftId, workSummary: "Done", stockLines: [], equipmentLines: [], observations: [],
  photos: [], offlineQueued: false, ...change,
});
const photo = (fileId: string = randomUUID()) => ({ fileId, contentType: "image/jpeg", byteSize: 1000 });

async function shiftOf(w: World, who: Person, jobId: string, ended = true, hours = 1, breakMinutes = 0): Promise<string> {
  const shiftId = randomUUID();
  const now = Math.floor(Date.now() / 1000) * 1000;
  const at = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
  const whole = ended ? { endedAt: at(1), breakMinutes } : {};
  await ok(who, "/workers/me/shifts", { shiftId, jobId, startedAt: at(hours + 1), offlineQueued: false, ...whole });
  return shiftId;
}

const stored = async (w: World) =>
  (
    await owner(
      `SELECT (SELECT count(*) FROM review.submissions WHERE company_id = $1 AND submission_type <> 'timesheet')::int AS s,
              (SELECT count(*) FROM review.issue_logs WHERE company_id = $1)::int AS i,
              (SELECT count(*) FROM review.files WHERE company_id = $1)::int AS f`,
      [w.companyId],
    )
  )[0];
const late = async (submissionId: unknown) =>
  (await owner<{ arrived_late: boolean }>("SELECT arrived_late FROM review.submissions WHERE submission_id = $1", [submissionId]))[0]!
    .arrived_late;
const bulkIssues = (w: World, who: Person, jobId: string, n: number) =>
  owner(
    `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description)
     SELECT $1, gen_random_uuid(), $2, $3, $4, 'access', 'operational', 'Seeded', 'Seeded' FROM generate_series(1, $5)`,
    [w.companyId, jobId, w.siteId, who.userId, n],
  );
/** Removed now with this many days of grace; 0 days has passed by the next statement. */
const remove = (jobId: string, who: Person, by: Person, grace: number) =>
  owner(
    `UPDATE operational.job_assignments AS a
        SET removed_at = t.at, items_until = t.at + make_interval(hours => $4 * 24), removed_by = $3, updated_at = now()
       FROM (SELECT date_trunc('milliseconds', clock_timestamp()) AS at) AS t
      WHERE a.job_id = $1 AND a.worker_id = $2`,
    [jobId, who.userId, by.userId, grace],
  );

describe("a cost", () => {
  it("is stored once, answered again for the same content, and refused for any other", async () => {
    const w = await world();
    const sent = expense(w.jobId, { receipt: photo(), currency: "GBP" });
    const first = await taken(w.worker, "expenses", sent);
    expect(first).toMatchObject({
      type: "expense", amount: "12.50", currency: "GBP", status: "pending_review", canWithdraw: true,
      canCorrect: false, shiftId: null, receipt: { arrived: false, purpose: "receipt" },
    });
    expect(Object.keys(first).join()).not.toMatch(/rate|gross|requiresCeo|arrivedLate|assignmentRemovedAt/);
    // The retry may state another device time, and the same amount otherwise written.
    const retry = { ...sent, amount: "12.50", capturedAt: "2026-03-02T08:00:00Z", offlineQueued: true };
    expect(await taken(w.worker, "expenses", retry, 200)).toEqual(first);
    for (const change of [{ amount: "12.51" }, { receipt: photo() }, { billableToClient: true }]) {
      expect(await refusedWith(send(w.worker, "expenses", { ...sent, ...change }))).toEqual([409, "SUBMISSION_KEY_REUSED"]);
    }
    expect(await refusedWith(send(w.other, "expenses", sent))).toEqual([409, "SUBMISSION_KEY_REUSED"]);
    expect(await late(sent.submissionId)).toBe(false);
    const [row] = await owner("SELECT requires_ceo FROM review.submissions WHERE submission_id = $1", [sent.submissionId]);
    expect(row).toEqual({ requires_ceo: false });
  });

  it("is a late cost on a finished job, where a problem and a report are not taken", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const early = expense(w.jobId);
    await taken(w.worker, "expenses", early);
    await move(w.jobId, "closed");
    const after = expense(w.jobId);
    await taken(w.worker, "expenses", after);
    expect([await late(early.submissionId), await late(after.submissionId)]).toEqual([false, true]);
    const before = await stored(w);
    expect(await refusedWith(send(w.worker, "issues", issue(w.jobId)))).toEqual([422, "JOB_NOT_OPEN"]);
    expect(await refusedWith(send(w.worker, "reports", report(shiftId)))).toEqual([422, "JOB_NOT_OPEN"]);
    expect(await stored(w)).toEqual(before);
    const draft = await w.job("draft");
    for (const [what, body] of [["expenses", expense(draft)], ["issues", issue(draft)]] as const) {
      expect(await refusedWith(send(w.worker, what, body))).toEqual([422, "JOB_NOT_ACTIVE"]);
    }
  });

  it("names only the sender's own problem on the job, and a date that is not to come", async () => {
    const w = await world();
    const theirs = issue(w.jobId);
    await taken(w.other, "issues", theirs);
    const elsewhere = issue(await w.job());
    await taken(w.worker, "issues", elsewhere);
    const before = await stored(w);
    for (const sourceIssueId of [theirs.issueId, elsewhere.issueId, randomUUID()]) {
      expect(await refusedWith(send(w.worker, "expenses", expense(w.jobId, { sourceIssueId })))).toEqual([404, "ISSUE_NOT_FOUND"]);
    }
    expect(await refusedWith(send(w.worker, "expenses", expense(w.jobId, { dateIncurred: "2999-01-01" })))).toEqual([
      400,
      "VALIDATION_ERROR",
    ]);
    expect(await stored(w)).toEqual(before);
  });

  it("takes nothing from a person never on the job", async () => {
    const w = await world();
    const before = await stored(w);
    for (const who of [w.ceo, w.pm]) {
      expect(await refusedWith(send(who, "expenses", expense(w.jobId)))).toEqual([404, "NOT_FOUND"]);
      expect(await refusedWith(send(who, "issues", issue(w.jobId)))).toEqual([404, "NOT_FOUND"]);
    }
    expect(await stored(w)).toEqual(before);
  });
});

describe("the grace period", () => {
  it("takes a first item inside it, none after it, and answers a stored one again", async () => {
    const w = await world();
    const sent = expense(w.jobId);
    await taken(w.other, "expenses", sent);
    await remove(w.jobId, w.worker, w.pm, 3);
    const inside = issue(w.jobId);
    await taken(w.worker, "issues", inside);
    const [row] = await owner("SELECT assignment_removed_at IS NOT NULL AS marked FROM review.issue_logs WHERE issue_id = $1", [inside.issueId]);
    expect(row).toEqual({ marked: true });
    await remove(w.jobId, w.other, w.pm, 0);
    for (const [what, body] of [["expenses", expense(w.jobId)], ["issues", issue(w.jobId)]] as const) {
      expect(await refusedWith(send(w.other, what, body))).toEqual([422, "GRACE_PERIOD_ENDED"]);
    }
    // The period is judged before the job's state, so a late cost is held to it too.
    await move(w.jobId, "closed");
    expect(await refusedWith(send(w.other, "expenses", expense(w.jobId)))).toEqual([422, "GRACE_PERIOD_ENDED"]);
    await taken(w.other, "expenses", sent, 200);
  });
});

describe("a report", () => {
  it("is the sender's ended shift's one, with the catalogue's unit, and needs no assignment", async () => {
    const w = await world();
    const open = await shiftOf(w, w.other, w.jobId, false);
    expect(await refusedWith(send(w.other, "reports", report(open)))).toEqual([422, "SHIFT_NOT_ENDED"]);
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    expect(await refusedWith(send(w.other, "reports", report(shiftId)))).toEqual([404, "SHIFT_NOT_FOUND"]);
    await remove(w.jobId, w.worker, w.pm, 0);
    const line = { stockItemId: CABLE, quantity: "2", notes: "  " };
    expect(await refusedWith(send(w.worker, "reports", report(shiftId, { stockLines: [{ ...line, stockItemId: randomUUID() }] })))).toEqual([
      422,
      "USAGE_NOT_AVAILABLE",
    ]);
    expect(await refusedWith(send(w.worker, "reports", report(shiftId, { stockLines: [{ ...line, unit: "each" }] })))).toEqual([
      400,
      "VALIDATION_ERROR",
    ]);
    const sent = report(shiftId, {
      stockLines: [line],
      observations: [{ type: "completed", description: "All of it", photos: [photo()] }],
      photos: [photo(), photo()],
    });
    const first = await taken(w.worker, "reports", sent);
    expect(first).toMatchObject({
      type: "report", shiftId, stockLines: [{ stockItemId: CABLE, quantity: "2.000", notes: null }],
      observations: [{ type: "completed", photos: [{ observationNo: 1 }] }], photos: [{ position: 1 }, { position: 2 }],
    });
    const [kept] = await owner("SELECT unit FROM review.report_stock_lines WHERE submission_id = $1", [sent.submissionId]);
    expect(kept).toEqual({ unit: "metres" });
    expect(await taken(w.worker, "reports", sent, 200)).toEqual(first);
    expect(await refusedWith(send(w.worker, "reports", { ...sent, workSummary: "Other" }))).toEqual([409, "SUBMISSION_KEY_REUSED"]);
    expect(await refusedWith(send(w.worker, "reports", report(shiftId)))).toEqual([409, "REPORT_EXISTS"]);
  });
});

describe("a problem", () => {
  it("carries no file, and takes no date the database cannot hold", async () => {
    const w = await world();
    const before = await stored(w);
    const carried = [{ fileId: randomUUID(), copiedFromFileId: randomUUID() }];
    expect(await refusedWith(send(w.worker, "issues", issue(w.jobId, { photos: carried })))).toEqual([404, "NOT_FOUND"]);
    for (const [what, body] of [
      ["issues", issue(w.jobId, { capturedAt: "0001-01-01T00:00:00+14:00" })],
      ["expenses", expense(w.jobId, { dateIncurred: "0000-01-01" })],
    ] as const) {
      expect(await refusedWith(send(w.worker, what, body))).toEqual([400, "VALIDATION_ERROR"]);
    }
    expect(await stored(w)).toEqual(before);
  });
});

describe("a file id in use", () => {
  it("takes the whole item back", async () => {
    const w = await world();
    const fileId = randomUUID();
    await taken(w.worker, "issues", issue(w.jobId, { photos: [photo(fileId)] }));
    const before = await stored(w);
    const second = expense(w.jobId, { receipt: photo(fileId) });
    expect(await refusedWith(send(w.worker, "expenses", second))).toEqual([409, "FILE_ID_IN_USE"]);
    expect(await refusedWith(send(w.worker, "issues", issue(w.jobId, { photos: [photo(fileId)] })))).toEqual([
      409,
      "FILE_ID_IN_USE",
    ]);
    expect(await stored(w)).toEqual(before);
  });
});

const notices = async (who: Person) =>
  (
    await owner<{ limit_code: string }>(
      "SELECT limit_code FROM review.submission_limit_notices WHERE account_id = $1 ORDER BY 1",
      [who.userId],
    )
  ).map((row) => row.limit_code);
describe("the limits", () => {
  it("refuse with a notice that stays, store nothing, and let a repeat pass", async () => {
    const w = await world();
    await bulkIssues(w, w.worker, w.jobId, 79);
    const last = expense(w.jobId);
    await taken(w.worker, "expenses", last);
    const before = await stored(w);
    for (let i = 0; i < 2; i += 1) {
      const res = await send(w.worker, "expenses", expense(w.jobId));
      expect([res.status, res.body.error.code]).toEqual([429, "SUBMISSION_LIMIT_REACHED"]);
      expect(res.body.error.details).toMatchObject({ limits: ["job_items_day"], jobId: w.jobId });
      expect(Number(res.headers["retry-after"])).toBe(res.body.error.details.retryAfterSeconds);
    }
    expect(await stored(w)).toEqual(before);
    expect(await notices(w.worker)).toEqual(["job_items_day"]);
    await taken(w.worker, "expenses", last, 200);
    await taken(w.worker, "expenses", expense(await w.job()));
  });

  it("hold a report's photos to the file limit, and store nothing of it", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    // 299 files declared today, on a problem of its own, as the database asks: with their owner.
    const issueId = randomUUID();
    await pools.owner.inTransaction(async (client) => {
      await client.query(
        `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description)
         VALUES ($1, $2, $3, $4, $5, 'access', 'operational', 'Seeded', 'Seeded')`,
        [w.companyId, issueId, w.jobId, w.siteId, w.worker.userId],
      );
      await client.query(
        `INSERT INTO review.files (company_id, file_id, issue_id, purpose, position, content_type, byte_size, uploaded_by)
         SELECT $1, gen_random_uuid(), $2, 'issue_photo', n, 'image/jpeg', 100, $3 FROM generate_series(1, 299) AS n`,
        [w.companyId, issueId, w.worker.userId],
      );
    });
    const before = await stored(w);
    const res = await send(w.worker, "reports", report(shiftId, { photos: [photo(), photo()] }));
    expect([res.status, res.body.error.details?.limits]).toEqual([429, ["files_day"]]);
    expect(await stored(w)).toEqual(before);
    await taken(w.worker, "reports", report(shiftId, { photos: [photo()] }));
  });

  it("do not count the timesheet of a shift end", async () => {
    const w = await world();
    await bulkIssues(w, w.worker, w.jobId, 79);
    await shiftOf(w, w.worker, w.jobId);
    await taken(w.worker, "issues", issue(w.jobId));
  });

  it("do not count a row before the latest lift", async () => {
    const w = await world();
    await bulkIssues(w, w.worker, w.jobId, 80);
    expect((await send(w.worker, "issues", issue(w.jobId))).status).toBe(429);
    await owner(
      `INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by)
       VALUES ($1, gen_random_uuid(), $2, $3)`,
      [w.companyId, w.worker.userId, w.ceo.userId],
    );
    await taken(w.worker, "issues", issue(w.jobId));
  });

  it("take one of two requests sent at once with room for one", async () => {
    const w = await world();
    await bulkIssues(w, w.worker, w.jobId, 79);
    const answers = await Promise.all([0, 1].map(() => send(w.worker, "issues", issue(w.jobId))));
    expect(answers.map((r) => r.status).sort()).toEqual([201, 429]);
  });
});

describe("the sender's own lists", () => {
  it("still answer once a reviewer has opened an item, which can then not be withdrawn", async () => {
    const w = await world();
    const sent = expense(w.jobId);
    await taken(w.worker, "expenses", sent);
    await owner("UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1", [
      sent.submissionId,
      w.pm.userId,
    ]);
    const shut = { status: "pending_review", canWithdraw: false };
    expect((await read(w.worker, "/submissions")).data).toMatchObject([shut]);
    expect((await read(w.worker, `/submissions/${sent.submissionId}`)).data).toMatchObject(shut);
    expect(await taken(w.worker, "expenses", sent, 200)).toMatchObject(shut);
    expect((await call(w.worker, "get", "/review-centre/me/submissions/abc")).status).toBe(400);
  });

  it("page newest first, hold only their own rows, and read an old resolved problem as closed", async () => {
    const w = await world();
    const [older, newer] = [expense(w.jobId), expense(w.jobId)];
    await taken(w.worker, "expenses", older);
    await taken(w.worker, "expenses", newer);
    await taken(w.other, "expenses", expense(w.jobId));
    await shiftOf(w, w.worker, w.jobId);
    const all = await read(w.worker, "/submissions");
    expect(all.data.map((row: Body) => row.type)).toEqual(["timesheet", "expense", "expense"]);
    expect(Object.keys(all.data[0]).join()).not.toMatch(/rate|gross|billable|value/i);
    const first = await read(w.worker, "/submissions?type=expense&limit=1");
    const second = await read(w.worker, `/submissions?type=expense&limit=1&cursor=${first.pagination.nextCursor}`);
    expect([first.data[0].submissionId, second.data[0].submissionId, second.pagination.hasMore]).toEqual([
      newer.submissionId,
      older.submissionId,
      false,
    ]);
    expect((await read(w.worker, `/submissions/${older.submissionId}`)).data).toEqual(second.data[0]);
    const theirs = await call(w.other, "get", `/review-centre/me/submissions/${older.submissionId}`);
    expect(theirs.status).toBe(404);
    expect((await read(w.worker, "/submissions?status=approved")).data).toEqual([]);
    // A cursor that names no real time is the caller's mistake, on both lists.
    for (const at of ["2026-02-30T00:00:00.000000Z", "0000-01-01T00:00:00.000000Z", "2026-99-99T99:99:99.000000Z"]) {
      const cursor = Buffer.from(JSON.stringify({ at, id: older.submissionId })).toString("base64url");
      for (const list of ["submissions", "issues"]) {
        const res = await call(w.worker, "get", `/review-centre/me/${list}?cursor=${cursor}`);
        expect([list, at, res.status]).toEqual([list, at, 400]);
      }
    }

    const problem = issue(w.jobId, { photos: [photo()] });
    await taken(w.worker, "issues", problem);
    await owner(
      `UPDATE review.issue_logs SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2 WHERE issue_id = $1`,
      [problem.issueId, w.pm.userId],
    );
    await owner(
      `UPDATE review.issue_logs SET status = 'resolved', resolved_at = now() - interval '8 days', resolved_by = $2 WHERE issue_id = $1`,
      [problem.issueId, w.pm.userId],
    );
    expect((await read(w.worker, "/issues?status=resolved")).data).toEqual([]);
    expect((await read(w.worker, "/issues?status=closed")).data).toMatchObject([
      { issueId: problem.issueId, status: "closed", photos: [{ arrived: false }] },
    ]);
    expect((await read(w.worker, `/issues/${problem.issueId}`)).data.status).toBe("closed");
    expect((await call(w.other, "get", `/review-centre/me/issues/${problem.issueId}`)).status).toBe(404);
  });
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(996, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(992, 1)]);

describe("a file", () => {
  const ask = (who: Person, fileId: string, step: "upload" | "confirm") =>
    call(who, "post", `/review-centre/me/files/${fileId}/${step}`);
  const code = async (answer: ReturnType<typeof ask>) => {
    const res = await answer;
    return [res.status, res.body.error?.code];
  };
  const put = async (who: Person, fileId: string, bytes: Buffer) => {
    const to = (await ask(who, fileId, "upload")).body.data;
    expect([to.arrived, to.method]).toEqual([false, "PUT"]);
    expect((await supertest(app).put(to.url).set(to.headers).send(bytes)).status).toBe(204);
  };
  const objects = (companyId: string, place: "incoming" | "files") => {
    try {
      return readdirSync(path.join(root, companyId, place));
    } catch {
      return [];
    }
  };
  const row = async (fileId: string) =>
    (await owner("SELECT storage_key, uploaded_at IS NOT NULL AS uploaded FROM review.files WHERE file_id = $1", [fileId]))[0];
  /** A cost with its receipt declared. */
  const receiptOf = async (w: World, jobId = w.jobId) => {
    const receipt = photo();
    const body = expense(jobId, { receipt });
    await taken(w.worker, "expenses", body);
    return { fileId: receipt.fileId, submissionId: body.submissionId as string };
  };

  it("goes up, is confirmed once and comes down, for its sender only", async () => {
    const w = await world();
    const { fileId } = await receiptOf(w);
    expect(await code(ask(w.worker, fileId, "confirm"))).toEqual([422, "UPLOAD_MISSING"]);
    await put(w.worker, fileId, JPEG);
    for (const who of [w.other, w.pm, w.ceo]) {
      expect(await code(ask(who, fileId, "upload"))).toEqual([404, "NOT_FOUND"]);
      expect(await code(ask(who, fileId, "confirm"))).toEqual([404, "NOT_FOUND"]);
    }
    expect((await call(w.worker, "get", `/review-centre/me/files/${fileId}`)).status).toBe(404);

    const answers = await Promise.all([ask(w.worker, fileId, "confirm"), ask(w.worker, fileId.toUpperCase(), "confirm")]);
    const ref = { fileId, purpose: "receipt", position: 1, observationNo: null, contentType: "image/jpeg", byteSize: 1000, arrived: true };
    expect(answers.map((res) => [res.status, res.body.data])).toEqual([[200, ref], [200, ref]]);
    const kept = objects(w.companyId, "files");
    expect([kept.length, objects(w.companyId, "incoming")]).toEqual([1, []]);
    expect(await row(fileId)).toEqual({ storage_key: `${w.companyId}/files/${kept[0]}`, uploaded: true });
    expect((await ask(w.worker, fileId, "upload")).body.data).toEqual({ arrived: true });

    for (const who of [w.other, w.pm]) {
      expect((await call(who, "get", `/review-centre/me/files/${fileId}`)).status).toBe(404);
    }
    const link = (await read(w.worker, `/files/${fileId}`)).data;
    const got = await supertest(app).get(link.url).buffer(true);
    expect([got.status, got.headers["content-type"], got.body]).toEqual([200, "image/jpeg", JPEG]);
  });

  it("that is not as declared is refused, and neither object is left", async () => {
    const w = await world();
    const { fileId } = await receiptOf(w);
    await put(w.worker, fileId, Buffer.concat([PNG, Buffer.alloc(1000 - PNG.length)]));
    expect(await code(ask(w.worker, fileId, "confirm"))).toEqual([422, "UPLOAD_MISMATCH"]);
    expect([objects(w.companyId, "files"), objects(w.companyId, "incoming")]).toEqual([[], []]);
    expect(await row(fileId)).toEqual({ storage_key: null, uploaded: false });
  });

  it("is refused where its cost was decided between the copy and the locks", async () => {
    const w = await world();
    const { fileId, submissionId } = await receiptOf(w);
    await put(w.worker, fileId, JPEG);
    beforeInspect = async () => {
      await owner("UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1", [
        submissionId, w.ceo.userId,
      ]);
      await owner("UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1", [
        submissionId, w.ceo.userId,
      ]);
    };
    try {
      expect(await code(ask(w.worker, fileId, "confirm"))).toEqual([422, "UPLOAD_CLOSED"]);
    } finally {
      beforeInspect = async () => {};
    }
    expect([objects(w.companyId, "files"), objects(w.companyId, "incoming")]).toEqual([[], []]);
    expect(await code(ask(w.worker, fileId, "upload"))).toEqual([422, "UPLOAD_CLOSED"]);
  });

  it("of a finished job is taken for a late cost only", async () => {
    const w = await world();
    const jobId = await w.job("active");
    const early = await receiptOf(w, jobId);
    const reported = issue(jobId, { photos: [photo()] });
    await taken(w.worker, "issues", reported);
    await move(jobId, "closed");
    const photoId = (reported.photos as { fileId: string }[])[0]!.fileId;
    for (const fileId of [early.fileId, photoId]) {
      expect(await code(ask(w.worker, fileId, "upload"))).toEqual([422, "JOB_NOT_OPEN"]);
      expect(await code(ask(w.worker, fileId, "confirm"))).toEqual([422, "JOB_NOT_OPEN"]);
    }
    const lateCost = await receiptOf(w, jobId);
    await put(w.worker, lateCost.fileId, JPEG);
    expect((await ask(w.worker, lateCost.fileId, "confirm")).status).toBe(200);
  });

  /** A problem with its photo declared. */
  const problemOf = async (w: World) => {
    const declared = photo();
    const body = issue(w.jobId, { photos: [declared] });
    await taken(w.worker, "issues", body);
    return { fileId: declared.fileId, issueId: body.issueId as string };
  };
  type Change = [string, unknown[]];
  const decided = (w: World, submissionId: string): Change[] => [
    ["UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1", [submissionId, w.ceo.userId]],
    [
      "UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1",
      [submissionId, w.ceo.userId],
    ],
  ];
  const dismissed = (w: World, issueId: string): Change[] => [
    [
      `UPDATE review.issue_logs SET status = 'closed', closed_at = now(), closed_by = $2, close_reason = 'Duplicate report'
        WHERE issue_id = $1`,
      [issueId, w.ceo.userId],
    ],
  ];
  const resolvedLongAgo = (w: World, issueId: string): Change[] =>
    ["acknowledged", "resolved"].map((step) => [
      `UPDATE review.issue_logs SET status = '${step}', ${step}_at = now() - interval '8 days', ${step}_by = $2
        WHERE issue_id = $1`,
      [issueId, w.ceo.userId],
    ]);
  const finished = (w: World): Change[] => [
    [
      "UPDATE operational.jobs SET status = 'closed', closed_at = now(), closed_by = $2, updated_at = now() WHERE job_id = $1",
      [w.jobId, w.ceo.userId],
    ],
  ];
  const deactivated = (w: World): Change[] => [
    ["UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [w.worker.userId]],
  ];
  const apply = async (changes: Change[]) => {
    for (const [text, values] of changes) await owner(text, values);
  };

  it.each([
    ["the job is closed", "cost", finished, [422, "JOB_NOT_OPEN"], false],
    ["the problem is closed", "problem", dismissed, [422, "UPLOAD_CLOSED"], false],
    ["the problem passes 7 days", "problem", resolvedLongAgo, [422, "UPLOAD_CLOSED"], false],
    ["the account is deactivated", "cost", deactivated, [403, "FORBIDDEN"], true],
  ] as const)("is refused where %s between the copy and the locks", async (_name, kind, change, answer, incomingStays) => {
    const w = await world();
    await move(w.jobId, "pending_closure");
    const item = kind === "cost" ? await receiptOf(w) : await problemOf(w);
    await put(w.worker, item.fileId, JPEG);
    const changes = change(w, "issueId" in item ? item.issueId : "");
    beforeInspect = () => apply(changes);
    try {
      expect(await code(ask(w.worker, item.fileId, "confirm"))).toEqual(answer);
    } finally {
      beforeInspect = async () => {};
    }
    expect([objects(w.companyId, "files"), objects(w.companyId, "incoming")]).toEqual([
      [],
      incomingStays ? [item.fileId] : [],
    ]);
    expect(await row(item.fileId)).toEqual({ storage_key: null, uploaded: false });
  });

  /** Makes the changes in a transaction that stays open until the request is seen waiting on it. */
  async function whileHeld<T>(changes: Change[], request: () => Promise<T>): Promise<T> {
    const { answer } = await pools.owner.inTransaction(async (client) => {
      for (const [text, values] of changes) await client.query(text, values);
      const { pid } = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0] as { pid: number };
      const answer = request();
      let waiting = false;
      for (let tries = 0; tries < 300 && !waiting; tries += 1) {
        await new Promise((done) => setTimeout(done, 30));
        waiting = (await owner("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).length > 0;
      }
      expect(waiting).toBe(true);
      return { answer };
    });
    return answer;
  }

  it("waits for a decision, a problem's closing and a job's closure held open, and then is refused", async () => {
    const w = await world();
    await move(w.jobId, "pending_closure");
    const cost = await receiptOf(w);
    const problem = await problemOf(w);
    const other = await problemOf(w);
    for (const { fileId } of [cost, problem, other]) await put(w.worker, fileId, JPEG);
    const confirm = (fileId: string) => () => code(ask(w.worker, fileId, "confirm"));
    expect(await whileHeld(decided(w, cost.submissionId), confirm(cost.fileId))).toEqual([422, "UPLOAD_CLOSED"]);
    expect(await whileHeld(dismissed(w, problem.issueId), confirm(problem.fileId))).toEqual([422, "UPLOAD_CLOSED"]);
    expect(await whileHeld(finished(w), confirm(other.fileId))).toEqual([422, "JOB_NOT_OPEN"]);
    expect(objects(w.companyId, "files")).toEqual([]);
  });

  it("takes a problem's photo, and answers 503 on all three routes where the store refuses", async () => {
    const w = await world();
    const { fileId } = await problemOf(w);
    await put(w.worker, fileId, JPEG);
    storeRefuses = true;
    try {
      expect(await code(ask(w.worker, fileId, "upload"))).toEqual([503, "FILES_UNAVAILABLE"]);
      expect(await code(ask(w.worker, fileId, "confirm"))).toEqual([503, "FILES_UNAVAILABLE"]);
      expect(objects(w.companyId, "incoming")).toEqual([fileId]);
    } finally {
      storeRefuses = false;
    }
    expect((await ask(w.worker, fileId, "confirm")).status).toBe(200);
    storeRefuses = true;
    try {
      const res = await call(w.worker, "get", `/review-centre/me/files/${fileId}`);
      expect([res.status, res.body.error.code]).toEqual([503, "FILES_UNAVAILABLE"]);
    } finally {
      storeRefuses = false;
    }
  });

  it("takes no body, query or other id", async () => {
    const w = await world();
    const { fileId } = await receiptOf(w);
    const statuses = async (answers: ReturnType<typeof ask>[]) => (await Promise.all(answers)).map((res) => res.status);
    expect(
      await statuses([
        call(w.worker, "post", `/review-centre/me/files/${fileId}/upload`, { byteSize: 1 }),
        call(w.worker, "post", `/review-centre/me/files/${fileId}/confirm?x=1`),
        ask(w.worker, "not-a-file", "upload"),
        ask(w.worker, randomUUID(), "confirm"),
      ]),
    ).toEqual([400, 400, 400, 404]);
  });
});

// Corrections (UC4-02, and the reference of UC4-03 and 04).

const hours = (shiftId: string, change: Body = {}): Body => ({
  submissionId: randomUUID(), shiftId, workedSeconds: 3000, breakMinutes: 10, offlineQueued: false, ...change,
});
const correctHours = (who: Person, body: Body) => call(who, "post", "/review-centre/me/timesheets", body);
const timesheetOf = async (shiftId: string) =>
  (
    await owner<{ id: string }>(
      `SELECT submission_id AS id FROM review.submissions
        WHERE shift_id = $1 AND submission_type = 'timesheet' ORDER BY submitted_at DESC LIMIT 1`,
      [shiftId],
    )
  )[0]!.id;
const withdraw = (who: Person, id: unknown) => ok(who, `/review-centre/me/submissions/${id}/withdraw`, {}, 200);
async function reject(w: World, type: "timesheets" | "reports" | "expenses", id: unknown): Promise<void> {
  await ok(w.ceo, `/review-centre/${type}/${id}/open`, {}, 200);
  await ok(w.ceo, `/review-centre/${type}/${id}/reject`, { reason: "Please send this again" }, 200);
}
const canCorrect = async (who: Person, id: unknown) => (await read(who, `/submissions/${id}`)).data.canCorrect;
/** The bytes have arrived: a confirm is not what these tests are about. */
const arrive = (w: World, fileId: unknown) =>
  owner("UPDATE review.files SET storage_key = $1 || '/files/' || file_id, uploaded_at = now() WHERE file_id = $2", [
    w.companyId,
    fileId,
  ]);
const fileRow = async (fileId: unknown) =>
  (
    await owner(
      `SELECT purpose, content_type, byte_size::int AS bytes, storage_key, copied_from_file_id AS source
         FROM review.files WHERE file_id = $1`,
      [fileId],
    )
  )[0]!;
const header = async (id: unknown) =>
  (
    await owner(
      `SELECT job_id, requires_ceo, arrived_late, rejected_submission_ref AS ref
         FROM review.submissions WHERE submission_id = $1`,
      [id],
    )
  )[0]!;
const rowsOfShift = async (shiftId: string) =>
  (await owner("SELECT 1 FROM review.submissions WHERE shift_id = $1", [shiftId])).length;

type Query = (text: string, values: unknown[]) => Promise<unknown>;

/**
 * Starts `request` while the owner's open transaction has run `hold`, waits until the database shows
 * it blocked by that transaction, runs `meanwhile` in it and lets it commit.
 */
async function whileHeld(
  hold: (query: Query) => Promise<void>,
  request: () => ReturnType<typeof send>,
  meanwhile: (query: Query) => Promise<void> = async () => {},
) {
  let answer: ReturnType<typeof send> | undefined;
  await pools.owner.inTransaction(async (client) => {
    const query: Query = (text, values) => client.query(text, values);
    await hold(query);
    const { pid } = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0] as { pid: number };
    answer = request();
    // Sends it now: a supertest request starts when it is awaited.
    void answer.then(
      () => {},
      () => {},
    );
    let waiting = false;
    for (let tries = 0; tries < 300 && !waiting; tries += 1) {
      await new Promise((done) => setTimeout(done, 30));
      waiting = (await owner("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).length > 0;
    }
    expect(waiting, "waits for the holder").toBe(true);
    await meanwhile(query);
  });
  return answer!;
}

const locked = (table: string, column: string, id: unknown) => async (query: Query) => {
  await query(`SELECT 1 FROM ${table} WHERE ${column} = $1 FOR NO KEY UPDATE`, [id]);
};
/** Whether another transaction holds the job's row. */
const jobIsLocked = (jobId: string): Promise<boolean> =>
  owner("SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE NOWAIT", [jobId]).then(
    () => false,
    (error: { code?: string }) => {
      if (error.code !== "55P03") throw error;
      return true;
    },
  );

/** A correction of the hours `first` stated, stored as the route would store it. */
const insertHours = (first: string, id: unknown) => async (query: Query) => {
  await query(
    `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id,
       requires_ceo, rejected_submission_ref)
     SELECT company_id, $2, submission_type, job_id, submitter_id, shift_id, requires_ceo, submission_id
       FROM review.submissions WHERE submission_id = $1`,
    [first, id],
  );
  const facts = `worker_id, assignment_id, started_at, ended_at, recorded_by, start_received_at, end_received_at,
    pm_closed, starts_before_assignment, ends_after_removal, ends_after_completion`;
  await query(
    `INSERT INTO review.timesheet_submissions (company_id, submission_id, break_minutes, worked_seconds, notes, ${facts})
     SELECT company_id, $2, 10, 3000, NULL, ${facts} FROM review.timesheet_submissions WHERE submission_id = $1`,
    [first, id],
  );
  const price = "rate, rate_currency, rate_source, rate_set_by";
  await query(
    `INSERT INTO review.timesheet_pricing (company_id, submission_id, worked_seconds, billable_seconds, gross_value, ${price})
     SELECT company_id, $2, 3000, 3000, round(rate * 3000 / 3600, 2), ${price}
       FROM review.timesheet_pricing WHERE submission_id = $1`,
    [first, id],
  );
};
/** A correction of the cost `first`, stored with the content of `expense()`'s defaults. */
const insertCost = (first: string, id: unknown) => async (query: Query) => {
  await query(
    `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id,
       requires_ceo, rejected_submission_ref)
     SELECT company_id, $2, submission_type, job_id, submitter_id, requires_ceo, submission_id
       FROM review.submissions WHERE submission_id = $1`,
    [first, id],
  );
  const content = "amount, currency, category, date_incurred, description, billable_to_client";
  await query(
    `INSERT INTO review.expense_submissions (company_id, submission_id, ${content})
     SELECT company_id, $2, ${content} FROM review.expense_submissions WHERE submission_id = $1`,
    [first, id],
  );
};

describe("a correction of hours", () => {
  it("copies the shift and the price from the rejected row, and shows the sender no money", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const first = await timesheetOf(shiftId);
    expect(await refusedWith(correctHours(w.worker, hours(shiftId)))).toEqual([409, "TIMESHEET_EXISTS"]);
    expect(await canCorrect(w.worker, first)).toBe(false);
    await reject(w, "timesheets", first);
    expect(await canCorrect(w.worker, first)).toBe(true);

    const bare = await correctHours(w.worker, hours(shiftId));
    expect([bare.status, bare.body.error.code, bare.body.error.details]).toEqual([
      422, "CORRECTION_REQUIRED", { rejectedSubmissionId: first },
    ]);
    const long = await correctHours(w.worker, hours(shiftId, { rejectedSubmissionRef: first, workedSeconds: 57_601 }));
    expect([long.status, long.body.error.code, long.body.error.details]).toEqual([
      422, "HOURS_ABOVE_LIMIT", { maxSeconds: 57_600 },
    ]);
    expect(await refusedWith(correctHours(w.other, hours(shiftId, { rejectedSubmissionRef: first })))).toEqual([
      404, "SHIFT_NOT_FOUND",
    ]);
    expect(await rowsOfShift(shiftId)).toBe(1);

    const sent = hours(shiftId, { rejectedSubmissionRef: first, workedSeconds: 57_600, notes: "Stayed late" });
    const res = await correctHours(w.worker, sent);
    expect([res.status, res.body.error]).toEqual([201, undefined]);
    expect(res.body.data).toMatchObject({
      type: "timesheet", status: "pending_review", rejectedSubmissionRef: first, workedSeconds: 57_600,
      breakMinutes: 10, notes: "Stayed late", canCorrect: false,
    });
    expect(Object.keys(res.body.data).join()).not.toMatch(/rate|gross|billable|requiresCeo/i);
    expect(await canCorrect(w.worker, first)).toBe(false);

    const copied = async (id: unknown) =>
      (
        await owner(
          `SELECT t.assignment_id, t.started_at, t.ended_at, t.recorded_by, t.start_received_at, p.rate,
                  p.rate_currency, p.rate_source, p.rate_set_by
             FROM review.timesheet_submissions AS t JOIN review.timesheet_pricing AS p USING (company_id, submission_id)
            WHERE t.submission_id = $1`,
          [id],
        )
      )[0];
    expect(await copied(sent.submissionId)).toEqual(await copied(first));
    const [price] = await owner(
      `SELECT billable_seconds::int AS billable, gross_value AS gross FROM review.timesheet_pricing
        WHERE submission_id = $1`,
      [sent.submissionId],
    );
    expect(price).toEqual({ billable: 57_600, gross: "160.00" });

    const again = await correctHours(w.worker, sent);
    expect([again.status, again.body.data]).toEqual([200, res.body.data]);
    for (const change of [{ notes: "Other" }, { workedSeconds: 1 }, { breakMinutes: 11 }]) {
      expect(await refusedWith(correctHours(w.worker, { ...sent, ...change }))).toEqual([409, "SUBMISSION_KEY_REUSED"]);
    }
  });

  it("replaces a withdrawn row, naming the latest rejected one if there is one", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const first = await timesheetOf(shiftId);
    await withdraw(w.worker, first);
    expect(await canCorrect(w.worker, first)).toBe(true);
    const replacement = hours(shiftId);
    expect((await correctHours(w.worker, replacement)).status).toBe(201);
    await reject(w, "timesheets", replacement.submissionId);
    const corrected = hours(shiftId, { rejectedSubmissionRef: replacement.submissionId });
    expect((await correctHours(w.worker, corrected)).status).toBe(201);
    await withdraw(w.worker, corrected.submissionId);
    expect(await canCorrect(w.worker, replacement.submissionId)).toBe(true);
    expect(await canCorrect(w.worker, corrected.submissionId)).toBe(false);
    expect(await refusedWith(correctHours(w.worker, hours(shiftId)))).toEqual([422, "CORRECTION_REQUIRED"]);
    const third = hours(shiftId, { rejectedSubmissionRef: replacement.submissionId });
    expect((await correctHours(w.worker, third)).status).toBe(201);
  });

  it("is taken on an open job only, for a shift that has a timesheet", async () => {
    const w = await world();
    const open = await shiftOf(w, w.other, w.jobId, false);
    expect(await refusedWith(correctHours(w.other, hours(open)))).toEqual([422, "CORRECTION_NOT_ALLOWED"]);
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const first = await timesheetOf(shiftId);
    await reject(w, "timesheets", first);
    const stored = hours(shiftId, { rejectedSubmissionRef: first });
    expect((await correctHours(w.worker, stored)).status).toBe(201);
    await reject(w, "timesheets", stored.submissionId);
    await move(w.jobId, "closed");
    // A repeat is answered before the job's state is looked at.
    expect((await correctHours(w.worker, stored)).status).toBe(200);
    expect(await canCorrect(w.worker, stored.submissionId)).toBe(false);
    expect(await refusedWith(correctHours(w.worker, hours(shiftId, { rejectedSubmissionRef: stored.submissionId })))).toEqual([
      422, "JOB_NOT_OPEN",
    ]);
  });

  it("counts towards the limits, and stores nothing at one", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const first = await timesheetOf(shiftId);
    await reject(w, "timesheets", first);
    await bulkIssues(w, w.worker, w.jobId, 80);
    const res = await correctHours(w.worker, hours(shiftId, { rejectedSubmissionRef: first }));
    expect([res.status, res.body.error.code, res.body.error.details.limits]).toEqual([
      429, "SUBMISSION_LIMIT_REACHED", ["job_items_day"],
    ]);
    expect(Number(res.headers["retry-after"])).toBeGreaterThanOrEqual(60);
    expect(await rowsOfShift(shiftId)).toBe(1);
  });

  it("sets the ceiling by the shift's own break, and takes a break shorter than the shift", async () => {
    const w = await world();
    // 20 hours with an hour's break: 68,400 seconds clocked.
    const shiftId = await shiftOf(w, w.worker, w.jobId, true, 20, 60);
    const first = await timesheetOf(shiftId);
    await reject(w, "timesheets", first);
    const ref = { rejectedSubmissionRef: first };
    const over = await correctHours(w.worker, hours(shiftId, { ...ref, workedSeconds: 72_000 }));
    expect([over.body.error.code, over.body.error.details]).toEqual(["HOURS_ABOVE_LIMIT", { maxSeconds: 68_400 }]);
    expect(await refusedWith(correctHours(w.worker, hours(shiftId, { ...ref, breakMinutes: 1200 })))).toEqual([
      400,
      "VALIDATION_ERROR",
    ]);
    expect((await correctHours(w.worker, hours(shiftId, { ...ref, breakMinutes: 1199, workedSeconds: 68_400 }))).status).toBe(201);
  });

  it("copies how the shift was closed, its removal and its flags", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const first = await timesheetOf(shiftId);
    await pools.owner.inTransaction(async (client) => {
      await client.query("ALTER TABLE review.timesheet_submissions DISABLE TRIGGER USER");
      await client.query(
        `UPDATE review.timesheet_submissions
            SET pm_closed = true, pm_closed_by = $2, pm_close_reason = 'Left early', removed_at = '2026-03-02T09:00:00Z',
                starts_before_assignment = true, ends_after_removal = true, ends_after_completion = true
          WHERE submission_id = $1`,
        [first, w.pm.userId],
      );
      await client.query("ALTER TABLE review.timesheet_submissions ENABLE TRIGGER USER");
    });
    await reject(w, "timesheets", first);
    const sent = hours(shiftId, { rejectedSubmissionRef: first });
    expect((await correctHours(w.worker, sent)).status).toBe(201);
    const [copy] = await owner(
      `SELECT pm_closed, pm_closed_by, pm_close_reason, removed_at, starts_before_assignment, ends_after_removal,
              ends_after_completion
         FROM review.timesheet_submissions WHERE submission_id = $1`,
      [sent.submissionId],
    );
    expect(copy).toEqual({
      pm_closed: true, pm_closed_by: w.pm.userId, pm_close_reason: "Left early",
      removed_at: new Date("2026-03-02T09:00:00Z"), starts_before_assignment: true, ends_after_removal: true,
      ends_after_completion: true,
    });
  });

  it("waits for the rejected row's lock, and sees what was stored while it waited", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const first = await timesheetOf(shiftId);
    await reject(w, "timesheets", first);
    const res = await whileHeld(
      locked("review.submissions", "submission_id", first),
      () => correctHours(w.worker, hours(shiftId, { rejectedSubmissionRef: first })),
      insertHours(first, randomUUID()),
    );
    expect([res.status, res.body.error?.code]).toEqual([409, "TIMESHEET_EXISTS"]);
  });

  it("meets a row stored but not yet committed at its insert: a repeat is answered, another refused", async () => {
    const w = await world();
    for (const [sameId, expected] of [[true, [200, undefined]], [false, [409, "TIMESHEET_EXISTS"]]] as const) {
      const shiftId = await shiftOf(w, sameId ? w.worker : w.other, w.jobId);
      const who = sameId ? w.worker : w.other;
      const first = await timesheetOf(shiftId);
      await reject(w, "timesheets", first);
      const sent = hours(shiftId, { rejectedSubmissionRef: first });
      const res = await whileHeld(insertHours(first, sameId ? sent.submissionId : randomUUID()), () => correctHours(who, sent));
      expect([res.status, res.body.error?.code]).toEqual(expected);
      expect(await rowsOfShift(shiftId)).toBe(2);
    }
  });

  it("answers the same item sent twice at once with one row", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const first = await timesheetOf(shiftId);
    await reject(w, "timesheets", first);
    const sent = hours(shiftId, { rejectedSubmissionRef: first });
    const both = await Promise.all([correctHours(w.worker, sent), correctHours(w.worker, sent)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await rowsOfShift(shiftId)).toBe(2);
  });
});

describe("a correction of a cost", () => {
  async function rejected(w: World, change: Body = {}) {
    const receipt = photo();
    const sent = expense(w.jobId, { receipt, ...change });
    await taken(w.worker, "expenses", sent);
    await arrive(w, receipt.fileId);
    await reject(w, "expenses", sent.submissionId);
    return { id: sent.submissionId as string, fileId: receipt.fileId };
  }
  const carried = (copiedFromFileId: string) => ({ fileId: randomUUID(), copiedFromFileId });

  it("carries the receipt, keeps the CEO's rule, and is the one correction of the rejection", async () => {
    const w = await world();
    const first = await rejected(w, { billableToClient: true });
    expect(await canCorrect(w.worker, first.id)).toBe(true);
    const receipt = carried(first.fileId);
    const sent = expense(w.jobId, { rejectedSubmissionRef: first.id, receipt, amount: "1" });
    const made = await taken(w.worker, "expenses", sent);
    expect(made).toMatchObject({
      rejectedSubmissionRef: first.id, canCorrect: false,
      receipt: { fileId: receipt.fileId, contentType: "image/jpeg", byteSize: 1000, arrived: true },
    });
    const { storage_key } = await fileRow(first.fileId);
    expect(await fileRow(receipt.fileId)).toEqual({
      purpose: "receipt", content_type: "image/jpeg", bytes: 1000, storage_key, source: first.fileId,
    });
    expect(await header(sent.submissionId)).toMatchObject({ requires_ceo: true, ref: first.id, arrived_late: false });
    expect(await taken(w.worker, "expenses", sent, 200)).toEqual(made);
    expect(await canCorrect(w.worker, first.id)).toBe(false);
    expect(await refusedWith(send(w.worker, "expenses", expense(w.jobId, { rejectedSubmissionRef: first.id })))).toEqual([
      409, "CORRECTION_EXISTS",
    ]);
    await withdraw(w.worker, sent.submissionId);
    expect(await canCorrect(w.worker, first.id)).toBe(true);
    await taken(w.worker, "expenses", expense(w.jobId, { rejectedSubmissionRef: first.id }));
  });

  it("names the sender's own rejected cost, and carries only an arrived file of it", async () => {
    const w = await world();
    const first = await rejected(w);
    const another = await rejected(w);
    const pending = expense(w.jobId, { receipt: photo() });
    await taken(w.worker, "expenses", pending);
    const bare = photo();
    const absent = expense(w.jobId, { receipt: bare });
    await taken(w.worker, "expenses", absent);
    await reject(w, "expenses", absent.submissionId);
    const before = await stored(w);
    for (const [name, who, change, expected] of [
      ["another's", w.other, { rejectedSubmissionRef: first.id }, [404, "NOT_FOUND"]],
      ["unknown", w.worker, { rejectedSubmissionRef: randomUUID() }, [404, "NOT_FOUND"]],
      ["pending", w.worker, { rejectedSubmissionRef: pending.submissionId }, [422, "CORRECTION_NOT_ALLOWED"]],
      ["another item's file", w.worker, { rejectedSubmissionRef: first.id, receipt: carried(another.fileId) }, [404, "NOT_FOUND"]],
      ["never arrived", w.worker, { rejectedSubmissionRef: absent.submissionId, receipt: carried(bare.fileId) }, [404, "NOT_FOUND"]],
      ["no reference", w.worker, { receipt: carried(first.fileId) }, [404, "NOT_FOUND"]],
    ] as const) {
      expect.soft(await refusedWith(send(who, "expenses", expense(w.jobId, change))), name).toEqual(expected);
    }
    expect(await stored(w)).toEqual(before);
  });

  it("takes its job from the new row: a finished one makes a late cost, and no grace holds its own", async () => {
    const w = await world();
    const [first, second, third, inTime] = [await rejected(w), await rejected(w), await rejected(w), await rejected(w)];
    const elsewhere = await w.job();
    await remove(elsewhere, w.worker, w.pm, 0);
    const after = await rejected(w);
    await remove(w.jobId, w.worker, w.pm, 0);
    const onto = (ref: string, jobId: string) => expense(jobId, { rejectedSubmissionRef: ref });
    // Sent after the period there was over, it is first-time for that job; sent before, it is not.
    expect(await refusedWith(send(w.worker, "expenses", onto(after.id, elsewhere)))).toEqual([422, "GRACE_PERIOD_ENDED"]);
    await taken(w.worker, "expenses", onto(inTime.id, elsewhere));
    await taken(w.worker, "expenses", onto(first.id, w.jobId));
    await move(w.jobId, "closed");
    const late = onto(second.id, w.jobId);
    await taken(w.worker, "expenses", late);
    expect(await header(late.submissionId)).toMatchObject({ arrived_late: true });
    const moved = onto(third.id, await w.job("active"));
    await taken(w.worker, "expenses", moved);
    expect(await header(moved.submissionId)).toMatchObject({ arrived_late: false, job_id: moved.jobId });
  });

  it("is judged by when its chain began, not by the entry it corrects", async () => {
    const w = await world();
    const root = await rejected(w);
    const elsewhere = await w.job();
    await remove(elsewhere, w.worker, w.pm, 0);
    const again = expense(w.jobId, { rejectedSubmissionRef: root.id });
    await taken(w.worker, "expenses", again);
    await reject(w, "expenses", again.submissionId);
    await taken(w.worker, "expenses", expense(elsewhere, { rejectedSubmissionRef: again.submissionId }));
  });

  it("onto another job locks both jobs, the lower id first", async () => {
    const w = await world();
    const elsewhere = await w.job();
    const [low, high] = [w.jobId, elsewhere].sort() as [string, string];
    // Once from the lower id to the higher, and once back.
    for (const [from, to] of [[low, high], [high, low]] as const) {
      const sent = expense(from);
      await taken(w.worker, "expenses", sent);
      await reject(w, "expenses", sent.submissionId);
      const res = await whileHeld(
        locked("operational.jobs", "job_id", high),
        () => send(w.worker, "expenses", expense(to, { rejectedSubmissionRef: sent.submissionId })),
        async () => expect(await jobIsLocked(low)).toBe(true),
      );
      expect(res.status).toBe(201);
    }
  });

  it("meets a correction not yet committed at its insert: a repeat is answered, another refused", async () => {
    const w = await world();
    for (const [sameId, expected] of [[true, [200, undefined]], [false, [409, "CORRECTION_EXISTS"]]] as const) {
      const first = await rejected(w, { receipt: undefined });
      const sent = expense(w.jobId, { rejectedSubmissionRef: first.id });
      // With no receipt and the stored content, so that the repeat is equal.
      const res = await whileHeld(insertCost(first.id, sameId ? sent.submissionId : randomUUID()), () =>
        send(w.worker, "expenses", sent),
      );
      expect([res.status, res.body.error?.code]).toEqual(expected);
    }
  });

  it("refuses a reference to an approved or a withdrawn cost, and keeps a moved one from hiding a CEO cost here", async () => {
    const w = await world();
    const approved = expense(w.jobId);
    const gone = expense(w.jobId);
    await taken(w.worker, "expenses", approved);
    await taken(w.worker, "expenses", gone);
    await ok(w.ceo, `/review-centre/expenses/${approved.submissionId}/open`, {}, 200);
    await owner(
      `UPDATE review.submissions SET status = 'approved', decided_by = $2, decided_at = now() WHERE submission_id = $1`,
      [approved.submissionId, w.ceo.userId],
    );
    await withdraw(w.worker, gone.submissionId);
    const before = await stored(w);
    for (const ref of [approved.submissionId, gone.submissionId]) {
      expect(await refusedWith(send(w.worker, "expenses", expense(w.jobId, { rejectedSubmissionRef: ref })))).toEqual([
        422,
        "CORRECTION_NOT_ALLOWED",
      ]);
    }
    expect(await stored(w)).toEqual(before);

    const elsewhere = await w.job();
    const listed = async (submissionId: unknown): Promise<string[]> => {
      const { flags } = (await call(w.ceo, "post", `/review-centre/expenses/${submissionId}/open`, {})).body.data as {
        flags: { code: string; rows?: { submissionId: string }[] }[];
      };
      return flags.find((f) => f.code === "uncorrected_ceo_expense")?.rows?.map((r) => r.submissionId) ?? [];
    };
    for (const [jobId, named] of [[w.jobId, false], [elsewhere, true]] as const) {
      const dear = await rejected(w, { amount: "600.00" });
      const token = expense(jobId, { rejectedSubmissionRef: dear.id, amount: "1.00" });
      await taken(w.worker, "expenses", token);
      const fresh = expense(w.jobId, { amount: "400.00" });
      await taken(w.worker, "expenses", fresh);
      expect([jobId, (await listed(fresh.submissionId)).includes(dear.id)]).toEqual([jobId, named]);
    }

    // Corrected here and withdrawn, then corrected onto another job: the second does not answer for
    // the first here.
    const dear = await rejected(w, { amount: "600.00" });
    const here = expense(w.jobId, { rejectedSubmissionRef: dear.id });
    await taken(w.worker, "expenses", here);
    await withdraw(w.worker, here.submissionId);
    await taken(w.worker, "expenses", expense(elsewhere, { rejectedSubmissionRef: dear.id }));
    const fresh = expense(w.jobId, { amount: "400.00" });
    await taken(w.worker, "expenses", fresh);
    expect(await listed(fresh.submissionId)).toEqual(expect.arrayContaining([dear.id, here.submissionId]));
  });

  it("onto another job locks the job it leaves too", async () => {
    const w = await world();
    const first = await rejected(w);
    const elsewhere = await w.job();
    const res = await whileHeld(locked("operational.jobs", "job_id", w.jobId), () =>
      send(w.worker, "expenses", expense(elsewhere, { rejectedSubmissionRef: first.id })),
    );
    expect(res.status).toBe(201);
  });

  it("waits for the rejected row's lock, and sees a correction stored while it waited", async () => {
    const w = await world();
    const first = await rejected(w);
    const res = await whileHeld(
      locked("review.submissions", "submission_id", first.id),
      () => send(w.worker, "expenses", expense(w.jobId, { rejectedSubmissionRef: first.id })),
      insertCost(first.id, randomUUID()),
    );
    expect([res.status, res.body.error?.code]).toEqual([409, "CORRECTION_EXISTS"]);
  });
});

describe("a correction of a report", () => {
  it("carries a photo under its own purpose, and is the shift's one live report", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const picture = photo();
    const first = report(shiftId, { photos: [picture] });
    await taken(w.worker, "reports", first);
    await arrive(w, picture.fileId);
    await reject(w, "reports", first.submissionId);
    expect(await canCorrect(w.worker, first.submissionId)).toBe(true);
    const again = () => ({ fileId: randomUUID(), copiedFromFileId: picture.fileId });
    const ref = { rejectedSubmissionRef: first.submissionId };
    const misplaced = report(shiftId, {
      ...ref, observations: [{ type: "defect", description: "Crack", photos: [again()] }],
    });
    expect(await refusedWith(send(w.worker, "reports", misplaced))).toEqual([404, "NOT_FOUND"]);
    // Carried and new files count together towards a report's ten.
    const eleven = report(shiftId, { ...ref, photos: [again(), ...Array.from({ length: 10 }, () => photo())] });
    expect(await refusedWith(send(w.worker, "reports", eleven))).toEqual([400, "VALIDATION_ERROR"]);
    const carried = again();
    const sent = report(shiftId, { ...ref, workSummary: "Done properly", photos: [carried, photo()] });
    const made = await taken(w.worker, "reports", sent);
    expect(made).toMatchObject({
      rejectedSubmissionRef: first.submissionId, canCorrect: false,
      photos: [{ fileId: carried.fileId, arrived: true, byteSize: 1000 }, { arrived: false }],
    });
    expect(await taken(w.worker, "reports", sent, 200)).toEqual(made);
    expect(await canCorrect(w.worker, first.submissionId)).toBe(false);
    expect(await refusedWith(send(w.worker, "reports", report(shiftId, ref)))).toEqual([409, "REPORT_EXISTS"]);
  });

  it("waits for the rejected row's lock, and sees a report stored while it waited", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const first = report(shiftId);
    await taken(w.worker, "reports", first);
    await reject(w, "reports", first.submissionId);
    const id = randomUUID();
    const res = await whileHeld(
      locked("review.submissions", "submission_id", first.submissionId),
      () => send(w.worker, "reports", report(shiftId, { rejectedSubmissionRef: first.submissionId })),
      async (query) => {
        await query(
          `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id,
             requires_ceo, rejected_submission_ref)
           SELECT company_id, $2, submission_type, job_id, submitter_id, shift_id, requires_ceo, submission_id
             FROM review.submissions WHERE submission_id = $1`,
          [first.submissionId, id],
        );
        await query(
          `INSERT INTO review.report_submissions (company_id, submission_id, work_summary)
           SELECT company_id, $2, work_summary FROM review.report_submissions WHERE submission_id = $1`,
          [first.submissionId, id],
        );
      },
    );
    expect([res.status, res.body.error?.code]).toEqual([409, "REPORT_EXISTS"]);
  });
});

// Re-entry (§4.16): a departed person's rejected report or cost entered again by a manager.

const leave = (who: Person) =>
  owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [who.userId]);
// An archived account returns as `invited` and is active once it has a password again.
const comeBack = async (who: Person) => {
  await owner("UPDATE identity.users SET status = 'invited', deactivated_at = NULL WHERE user_id = $1", [who.userId]);
  await owner("UPDATE identity.users SET status = 'active' WHERE user_id = $1", [who.userId]);
};
const detail = async (who: Person, kind: "reports" | "expenses", id: unknown) =>
  (await call(who, "get", `/review-centre/${kind}/${id}`)).body.data as Record<string, unknown>;
const mine = async (who: Person) => (await read(who, "/submissions")).data as Record<string, any>[];
const download = async (who: Person, fileId: string) => (await call(who, "get", `/review-centre/me/files/${fileId}`)).status;

describe("a re-entry", () => {
  async function rejectedCost(w: World, change: Body = {}, jobId = w.jobId): Promise<string> {
    const sent = expense(jobId, change);
    await taken(w.worker, "expenses", sent);
    await reject(w, "expenses", sent.submissionId);
    return sent.submissionId as string;
  }
  const again = (jobId: string, ref: string, change: Body = {}) => expense(jobId, { rejectedSubmissionRef: ref, ...change });

  it("is taken from the job's manager once the author has left, past any grace, and once", async () => {
    const w = await world();
    const otherPm = await user(w.companyId, "pm");
    const [cost, moving] = [await rejectedCost(w), await rejectedCost(w)];
    const before = await stored(w);
    expect(await refusedWith(send(w.pm, "expenses", again(w.jobId, cost)))).toEqual([422, "CORRECTION_NOT_ALLOWED"]);
    expect((await detail(w.pm, "expenses", cost)).canReenter).toBe(false);
    await remove(w.jobId, w.worker, w.pm, 0);
    await leave(w.worker);
    expect((await detail(w.pm, "expenses", cost)).canReenter).toBe(true);
    for (const who of [otherPm, w.other]) {
      expect(await refusedWith(send(who, "expenses", again(w.jobId, cost)))).toEqual([404, "NOT_FOUND"]);
    }
    expect(await stored(w)).toEqual(before);

    const sent = again(w.jobId, cost);
    const made = await taken(w.pm, "expenses", sent);
    expect(made).toMatchObject({ rejectedSubmissionRef: cost, canCorrect: false });
    const [row] = await owner(
      `SELECT work_of, submitter_id, requires_ceo FROM review.submissions WHERE submission_id = $1`,
      [sent.submissionId],
    );
    expect(row).toEqual({ work_of: w.worker.userId, submitter_id: w.pm.userId, requires_ceo: false });
    // The assignment's end that the row carries is the author's.
    const [content] = await owner(
      "SELECT assignment_removed_at IS NOT NULL AS removed FROM review.expense_submissions WHERE submission_id = $1",
      [sent.submissionId],
    );
    expect(content).toEqual({ removed: true });
    expect(await taken(w.pm, "expenses", sent, 200)).toEqual(made);
    expect((await detail(w.pm, "expenses", cost)).canReenter).toBe(false);
    expect(await refusedWith(send(w.pm, "expenses", again(w.jobId, cost)))).toEqual([409, "CORRECTION_EXISTS"]);
    await comeBack(w.worker);
    expect(await refusedWith(send(w.worker, "expenses", again(w.jobId, cost)))).toEqual([409, "CORRECTION_EXISTS"]);
    expect((await mine(w.worker)).map((m) => [m.submissionId, m.canCorrect])).toEqual(
      expect.arrayContaining([[cost, false], [moving, true]]),
    );
    expect((await mine(w.worker)).map((m) => m.submissionId)).not.toContain(sent.submissionId);

    // Moved: a job the author never had is not found; on the closed one it is a late cost.
    await leave(w.worker);
    const never = randomUUID();
    await ok(w.ceo, "/jobs", {
      jobId: never, siteId: w.siteId, clientId: (await owner<{ id: string }>("SELECT client_id AS id FROM operational.jobs WHERE job_id = $1", [w.jobId]))[0]!.id,
      title: "Other", assignedPmId: w.pm.userId, scheduledDate: "2031-03-01",
    });
    expect(await refusedWith(send(w.pm, "expenses", again(never, moving)))).toEqual([404, "NOT_FOUND"]);
    await move(w.jobId, "closed");
    const lateOne = again(w.jobId, moving);
    await taken(w.pm, "expenses", lateOne);
    expect(await late(lateOne.submissionId)).toBe(true);
  });

  it("is the only CEO's to decide when nobody else could, on open and reject", async () => {
    const w = await world();
    const [plain, billable] = [await rejectedCost(w), await rejectedCost(w, { billableToClient: true })];
    await leave(w.worker);
    const forPm = again(w.jobId, plain);
    const forCeo = again(w.jobId, billable, { billableToClient: true });
    await taken(w.ceo, "expenses", forPm);
    await taken(w.ceo, "expenses", forCeo);
    const open = (who: Person, id: unknown) => call(who, "post", `/review-centre/expenses/${id}/open`, {});
    expect(await refusedWith(open(w.ceo, forPm.submissionId))).toEqual([403, "OWN_SUBMISSION"]);
    await reject(w, "expenses", forCeo.submissionId);
    const [decided] = await owner(
      "SELECT status, decided_by FROM review.submissions WHERE submission_id = $1",
      [forCeo.submissionId],
    );
    expect(decided).toEqual({ status: "rejected", decided_by: w.ceo.userId });
  });

  it("waits for the rejected row's lock, for a cost and for a report", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const written = report(shiftId);
    await taken(w.worker, "reports", written);
    await reject(w, "reports", written.submissionId);
    const cost = await rejectedCost(w);
    await leave(w.worker);
    // Another manager's entry of the same row: its sender is the CEO, its work the departed author's.
    const header = `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id,
        work_of, shift_id, requires_ceo, rejected_submission_ref)
      SELECT company_id, $2, submission_type, job_id, $3, submitter_id, shift_id, requires_ceo, submission_id
        FROM review.submissions WHERE submission_id = $1`;
    const entry = (first: unknown, table: string, columns: string) => async (query: Query) => {
      const id = randomUUID();
      await query(header, [first, id, w.ceo.userId]);
      await query(
        `INSERT INTO review.${table} (company_id, submission_id, ${columns})
         SELECT company_id, $2, ${columns} FROM review.${table} WHERE submission_id = $1`,
        [first, id],
      );
    };
    for (const [what, first, body, competing] of [
      ["expenses", cost, again(w.jobId, cost), entry(cost, "expense_submissions",
        "amount, currency, category, date_incurred, description, billable_to_client")],
      ["reports", written.submissionId, report(shiftId, { rejectedSubmissionRef: written.submissionId }),
        entry(written.submissionId, "report_submissions", "work_summary")],
    ] as const) {
      const res = await whileHeld(locked("review.submissions", "submission_id", first), () => send(w.pm, what, body), competing);
      expect([what, res.status, res.body.error?.code]).toEqual([what, 409, "CORRECTION_EXISTS"]);
    }
  });

  it("answers a PM of another job the same for a real cost as for an unknown one", async () => {
    const w = await world();
    const cost = await rejectedCost(w);
    // Once a worker of the job, now a PM who manages none of it, past their own grace period.
    await owner("UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [w.other.userId]);
    const who: Person = { ...w.other, role: "pm" };
    await remove(w.jobId, who, w.pm, 0);
    const answer = async (ref: string) => {
      const res = await send(who, "expenses", again(w.jobId, ref));
      return [res.status, res.body.error.code, res.body.error.message, res.body.error.details];
    };
    expect(await answer(cost)).toEqual(await answer(randomUUID()));
  });

  it("takes no row that is pending, approved or withdrawn", async () => {
    const w = await world();
    const rows = [expense(w.jobId), expense(w.jobId), expense(w.jobId)] as const;
    for (const row of rows) await taken(w.worker, "expenses", row);
    const [pending, approved, gone] = rows;
    await ok(w.ceo, `/review-centre/expenses/${approved.submissionId}/open`, {}, 200);
    await owner(
      `UPDATE review.submissions SET status = 'approved', decided_by = $2, decided_at = now() WHERE submission_id = $1`,
      [approved.submissionId, w.ceo.userId],
    );
    await withdraw(w.worker, gone.submissionId);
    await leave(w.worker);
    const before = await stored(w);
    for (const row of [pending, approved, gone]) {
      expect(await refusedWith(send(w.pm, "expenses", again(w.jobId, row.submissionId as string)))).toEqual([
        422,
        "CORRECTION_NOT_ALLOWED",
      ]);
    }
    expect(await stored(w)).toEqual(before);
  });

  it("takes a move only from a manager of both jobs", async () => {
    const w = await world();
    const second = await user(w.companyId, "pm");
    const elsewhere = await w.job();
    const cost = await rejectedCost(w);
    await ok(w.ceo, `/jobs/${elsewhere}/pm`, { assignedPmId: second.userId }, 200);
    await leave(w.worker);
    // One manages only the job it leaves, the other only the job it goes to.
    for (const who of [w.pm, second]) {
      expect(await refusedWith(send(who, "expenses", again(elsewhere, cost)))).toEqual([404, "NOT_FOUND"]);
    }
    // The job it leaves passes to another while the request waits for its lock: decided by the lock.
    await ok(w.ceo, `/jobs/${elsewhere}/pm`, { assignedPmId: w.pm.userId }, 200);
    const res = await whileHeld(
      async (query) => {
        await query("UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1", [w.jobId, second.userId]);
      },
      () => send(w.pm, "expenses", again(elsewhere, cost)),
    );
    expect([res.status, res.body.error?.code]).toEqual([404, "NOT_FOUND"]);
    // The author's grace period there is over: a re-entry is not a first-time cost.
    await remove(elsewhere, w.worker, w.pm, 0);
    await taken(w.ceo, "expenses", again(elsewhere, cost));
  });

  it("keeps the CEO's rule, takes the author's problem and counts against the sender", async () => {
    const w = await world();
    const problem = issue(w.jobId);
    await taken(w.worker, "issues", problem);
    const another = issue(w.jobId);
    await taken(w.other, "issues", another);
    const [dear, plain] = [await rejectedCost(w, { amount: "600.00" }), await rejectedCost(w)];
    await leave(w.worker);
    expect(await refusedWith(send(w.pm, "expenses", again(w.jobId, plain, { sourceIssueId: another.issueId })))).toEqual([
      404,
      "ISSUE_NOT_FOUND",
    ]);
    await bulkIssues(w, w.worker, w.jobId, 80);
    const small = again(w.jobId, dear, { amount: "10.00", sourceIssueId: problem.issueId });
    await taken(w.pm, "expenses", small);
    const [row] = await owner("SELECT requires_ceo FROM review.submissions WHERE submission_id = $1", [small.submissionId]);
    expect(row).toEqual({ requires_ceo: true });
    await bulkIssues(w, w.pm, w.jobId, 80);
    const res = await send(w.pm, "expenses", again(w.jobId, plain));
    expect([res.status, res.body.error.code]).toEqual([429, "SUBMISSION_LIMIT_REACHED"]);
  });

  it("lets the manager who sent it read its files only while they may review it", async () => {
    const w = await world();
    const otherPm = await user(w.companyId, "pm");
    const [mineToo, theirs] = [await rejectedCost(w), await rejectedCost(w)];
    await leave(w.worker);
    const enter = async (who: Person, ref: string) => {
      const receipt = photo();
      await taken(who, "expenses", again(w.jobId, ref, { receipt }));
      await arrive(w, receipt.fileId);
      return receipt.fileId;
    };
    const [sent, byCeo] = [await enter(w.pm, mineToo), await enter(w.ceo, theirs)];
    const links = async () => [await download(w.pm, sent), await download(w.ceo, byCeo)];
    expect(await links()).toEqual([200, 200]);

    const manage = (who: Person) =>
      owner("UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1", [w.jobId, who.userId]);
    await manage(otherPm);
    expect(await links()).toEqual([404, 200]);
    // Uploading stays the sender's.
    expect((await ok(w.pm, `/review-centre/me/files/${sent}/upload`, {}, 200)).arrived).toBe(true);

    // Made a worker, and still the one the job names.
    await manage(w.pm);
    await owner("UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1", [w.pm.userId]);
    expect(await download({ ...w.pm, role: "worker" }, sent)).toBe(404);
  });

  it("says a report can be entered again only while the job is open", async () => {
    const w = await world();
    const written = report(await shiftOf(w, w.worker, w.jobId));
    await taken(w.worker, "reports", written);
    await reject(w, "reports", written.submissionId);
    await leave(w.worker);
    expect((await detail(w.ceo, "reports", written.submissionId)).canReenter).toBe(true);
    await move(w.jobId, "closed");
    expect((await detail(w.ceo, "reports", written.submissionId)).canReenter).toBe(false);
  });

  it("shows a returned author their rejected report with their own files only, to read and carry", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const picture = photo();
    const written = report(shiftId, { photos: [picture] });
    await taken(w.worker, "reports", written);
    await arrive(w, picture.fileId);
    await reject(w, "reports", written.submissionId);
    const ref = { rejectedSubmissionRef: written.submissionId };
    expect(await refusedWith(send(w.pm, "reports", report(shiftId, ref)))).toEqual([422, "CORRECTION_NOT_ALLOWED"]);
    await leave(w.worker);
    expect(await refusedWith(send(w.pm, "reports", report(shiftId)))).toEqual([404, "SHIFT_NOT_FOUND"]);
    const carried = { fileId: randomUUID(), copiedFromFileId: picture.fileId };
    const theirs = photo();
    const first = report(shiftId, { ...ref, photos: [carried, theirs] });
    await taken(w.pm, "reports", first);
    await arrive(w, theirs.fileId);
    await reject(w, "reports", first.submissionId);
    // Entered once more with both carried: the author's photo stays theirs, the manager's stays not.
    const twice = { fileId: randomUUID(), copiedFromFileId: carried.fileId };
    const theirsTwice = { fileId: randomUUID(), copiedFromFileId: theirs.fileId };
    const second = report(shiftId, { rejectedSubmissionRef: first.submissionId, photos: [twice, theirsTwice] });
    await taken(w.pm, "reports", second);
    await comeBack(w.worker);
    // Pending: not listed, and none of its files is read.
    expect((await mine(w.worker)).map((m) => m.submissionId)).not.toContain(second.submissionId);
    expect(await download(w.worker, twice.fileId)).toBe(404);
    await reject(w, "reports", second.submissionId);

    const shown = (await mine(w.worker)).find((m) => m.submissionId === second.submissionId)!;
    expect([shown.status, shown.canCorrect, shown.canWithdraw]).toEqual(["rejected", true, false]);
    expect(shown.photos.map((p: { fileId: string }) => p.fileId)).toEqual([twice.fileId]);
    // The manager who sent it corrects nothing of it.
    expect((await mine(w.pm)).map((m) => m.canCorrect)).toEqual([false, false]);
    expect([await download(w.worker, twice.fileId), await download(w.worker, theirsTwice.fileId)]).toEqual([200, 404]);
    expect(await download(w.other, twice.fileId)).toBe(404);
    expect((await call(w.worker, "post", `/review-centre/me/files/${twice.fileId}/upload`, {})).status).toBe(404);
    const next = (copiedFromFileId: string) => ({
      rejectedSubmissionRef: second.submissionId, photos: [{ fileId: randomUUID(), copiedFromFileId }],
    });
    expect(await refusedWith(send(w.worker, "reports", report(shiftId, next(theirsTwice.fileId))))).toEqual([
      404,
      "NOT_FOUND",
    ]);
    await taken(w.worker, "reports", report(shiftId, next(twice.fileId)));
  });
});

describe("a correction on top", () => {
  const detail = async (who: Person, type: string, id: unknown) =>
    (await call(who, "get", `/review-centre/${type}/${id}`)).body.data;
  const note = (changes: Body[], after = 0, more: Body = {}): Body => ({
    correctionId: randomUUID(), afterCorrectionNo: after, reason: "The ticket says otherwise", changes, ...more,
  });
  const correct = (who: Person, id: unknown, body: Body) =>
    call(who, "post", `/review-centre/submissions/${id}/corrections`, body);
  const answered = async (answer: ReturnType<typeof correct>) => {
    const res = await answer;
    return [res.status, res.body.error?.code];
  };

  it("numbers each, takes the last value as previous, shows the reviewer alone and counts them", async () => {
    const w = await world();
    const sent = expense(w.jobId);
    await taken(w.worker, "expenses", sent);
    const id = sent.submissionId;
    await reject(w, "expenses", id);
    await move(w.jobId, "closed");
    const before = await detail(w.pm, "expenses", id);
    const first = note([{ field: "amount", value: "13" }]);
    const made = await correct(w.pm, id, first);
    expect([made.status, made.body.data.correctionNo, made.body.data.changes]).toEqual([
      201, 1, [{ field: "amount", lineNo: null, previous: "12.50", value: "13.00" }],
    ]);
    const second = await correct(w.ceo, id, note([{ field: "amount", value: "4321" }], 1));
    expect([second.status, second.body.data.changes[0].previous]).toEqual([201, "13.00"]);
    expect(await answered(correct(w.pm, id, first))).toEqual([200, undefined]);
    expect(await answered(correct(w.pm, id, { ...first, reason: "Another reason altogether" }))).toEqual([
      409, "SUBMISSION_KEY_REUSED",
    ]);

    const after = await detail(w.pm, "expenses", id);
    expect(after.corrections.map((c: Body) => c.correctionNo)).toEqual([1, 2]);
    expect(after.correctionCount).toBe(2);
    expect([after.status, after.amount, after.flags, after.reviewToken]).toEqual([
      before.status, before.amount, before.flags, before.reviewToken,
    ]);
    const history = (await call(w.ceo, "get", `/review-centre/submissions?status=decided&jobId=${w.jobId}`)).body.data;
    expect(history.map((row: Body) => [row.submissionId, row.correctionCount])).toEqual([[id, 2]]);
    const theirs = JSON.stringify([await read(w.worker, "/submissions"), await read(w.worker, `/submissions/${id}`)]);
    expect([theirs.includes("The ticket"), theirs.includes("4321.00"), theirs.includes("correction")]).toEqual([
      false, false, false,
    ]);
  });

  it("counts the corrections of each entry of the chain", async () => {
    const w = await world();
    const sendAgain = async (ref?: unknown) => {
      const sent = expense(w.jobId, ref === undefined ? {} : { rejectedSubmissionRef: ref });
      await taken(w.worker, "expenses", sent);
      return sent.submissionId;
    };
    const first = await sendAgain();
    await reject(w, "expenses", first);
    const second = await sendAgain(first);
    await reject(w, "expenses", second);
    const third = await sendAgain(second);
    // A manager who may decide it reads it once it is opened.
    await ok(w.pm, `/review-centre/expenses/${third}/open`, {}, 200);
    await correct(w.pm, first, note([{ field: "amount", value: "13" }]));
    await correct(w.pm, first, note([{ field: "amount", value: "14" }], 1));

    const counts = async (id: unknown) =>
      (await detail(w.pm, "expenses", id)).chain.map((entry: Body) => [entry.submissionId, entry.correctionCount]);
    const expected = [[first, 2], [second, 0], [third, 0]];
    // The entry opened counts its own as it lists them.
    for (const id of [first, third]) expect(await counts(id)).toEqual(expected);
  });

  it("takes the fields of hours and of a report, a line's among them, and a line it does not have refused", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const written = report(shiftId, {
      observations: [{ type: "completed", description: "Seen", photos: [] }],
    });
    await taken(w.worker, "reports", written);
    await reject(w, "reports", written.submissionId);
    const made = await correct(w.ceo, written.submissionId, note([
      { field: "workSummary", value: "Refitted" },
      { field: "observations.type", lineNo: 1, value: "defect" },
    ]));
    expect([made.status, made.body.data.changes.map((c: Body) => c.previous)]).toEqual([201, ["Done", "completed"]]);
    expect(await answered(correct(w.ceo, written.submissionId, note([{ field: "stockLines.quantity", lineNo: 1, value: "3" }], 1)))).toEqual([
      400, "VALIDATION_ERROR",
    ]);
  });

  it("refuses in its order: scope, the sender's own, an undecided item, a number that is not the last", async () => {
    const w = await world();
    const stranger = await user(w.companyId, "pm");
    const [sent, waiting] = [expense(w.jobId), expense(w.jobId)];
    await taken(w.worker, "expenses", sent);
    await taken(w.worker, "expenses", waiting);
    await reject(w, "expenses", sent.submissionId);
    const change = [{ field: "description", value: "Bus" }];
    expect(await answered(correct(stranger, sent.submissionId, note(change)))).toEqual([404, "NOT_FOUND"]);
    expect(await answered(correct(w.worker, sent.submissionId, note(change)))).toEqual([403, "FORBIDDEN"]);
    expect(await answered(correct(w.pm, randomUUID(), note(change)))).toEqual([404, "NOT_FOUND"]);
    expect(await answered(correct(w.pm, waiting.submissionId, note(change)))).toEqual([422, "CORRECTION_NOT_ALLOWED"]);
    expect(await answered(correct(w.pm, sent.submissionId, note(change, 1)))).toEqual([409, "CONTENT_CHANGED"]);
    // The manager's own: a leaver's cost they entered again.
    await leave(w.worker);
    const mineToo = expense(w.jobId, { rejectedSubmissionRef: sent.submissionId });
    await taken(w.pm, "expenses", mineToo);
    await reject(w, "expenses", mineToo.submissionId);
    expect(await answered(correct(w.pm, mineToo.submissionId, note(change)))).toEqual([403, "OWN_SUBMISSION"]);
    expect(await owner("SELECT 1 FROM review.item_corrections WHERE company_id = $1", [w.companyId])).toEqual([]);
  });

  it("lets nobody correct the work that is theirs, at the database too", async () => {
    const w = await world();
    const sent = expense(w.jobId);
    await taken(w.worker, "expenses", sent);
    await reject(w, "expenses", sent.submissionId);
    await leave(w.worker);
    const entered = expense(w.jobId, { rejectedSubmissionRef: sent.submissionId });
    await taken(w.pm, "expenses", entered);
    await reject(w, "expenses", entered.submissionId);
    const insert = (by: string, on: unknown = entered.submissionId) =>
      owner(
        `INSERT INTO review.item_corrections (company_id, correction_id, submission_id, correction_no, corrected_by, reason, changes)
         VALUES ($1, gen_random_uuid(), $2, 1, $3, 'The ticket says otherwise', '[{"field":"description","lineNo":null,"previous":"a","value":"b"}]')`,
        [w.companyId, on, by],
      );
    const [waiting, approved] = [expense(w.jobId), expense(w.jobId)];
    for (const row of [waiting, approved]) await taken(w.other, "expenses", row);
    await ok(w.ceo, `/review-centre/expenses/${approved.submissionId}/open`, {}, 200);
    await owner(
      `UPDATE review.submissions SET status = 'approved', decided_by = $2, decided_at = now() WHERE submission_id = $1`,
      [approved.submissionId, w.ceo.userId],
    );
    // The author, the sender, and the CEO on a row still pending or an approved cost.
    await expect(insert(w.worker.userId)).rejects.toMatchObject({ code: "42501" });
    await expect(insert(w.pm.userId)).rejects.toMatchObject({ code: "42501" });
    for (const row of [waiting, approved]) {
      await expect(insert(w.ceo.userId, row.submissionId)).rejects.toMatchObject({ code: "42501" });
    }
    await insert(w.ceo.userId);
  });

  it("notes a time, a number and a cleared note on rejected hours, and answers them again", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const id = await timesheetOf(shiftId);
    await owner("ALTER TABLE review.timesheet_submissions DISABLE TRIGGER USER");
    try {
      await owner("UPDATE review.timesheet_submissions SET notes = 'Wet day' WHERE submission_id = $1", [id]);
    } finally {
      await owner("ALTER TABLE review.timesheet_submissions ENABLE TRIGGER USER");
    }
    await reject(w, "timesheets", id);
    const [hoursRow] = await owner<{ started_at: Date; ended_at: Date }>(
      "SELECT started_at, ended_at FROM review.timesheet_submissions WHERE submission_id = $1",
      [id],
    );
    const later = new Date(hoursRow!.started_at.getTime() + 60_000).toISOString();
    const sent = note([
      { field: "startedAt", value: later },
      { field: "breakMinutes", value: 5 },
      { field: "notes", value: null },
    ]);
    const made = await correct(w.pm, id, sent);
    expect([made.status, made.body.data?.changes.map((c: Body) => [c.previous, c.value])]).toEqual([
      201,
      [[hoursRow!.started_at.toISOString(), later], [0, 5], ["Wet day", null]],
    ]);
    const again = await correct(w.pm, id, sent);
    expect([again.status, again.body.data]).toEqual([200, made.body.data]);
    const ahead = note([{ field: "endedAt", value: new Date(Date.now() + 3_600_000).toISOString() }], 1);
    expect(await answered(correct(w.pm, id, ahead))).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("numbers one at a time under the header's lock, and the id of another item is used", async () => {
    const w = await world();
    const [one, two] = [expense(w.jobId), expense(w.jobId)];
    for (const sent of [one, two]) {
      await taken(w.worker, "expenses", sent);
      await reject(w, "expenses", sent.submissionId);
    }
    const stored = (id: unknown, correctionId: string) => async (query: Query) => {
      await query(
        `INSERT INTO review.item_corrections (company_id, correction_id, submission_id, correction_no, corrected_by, reason, changes)
         VALUES ($1, $2, $3, 1, $4, 'The ticket says otherwise', '[{"field":"description","lineNo":null,"previous":"Parking","value":"Bus"}]')`,
        [w.companyId, correctionId, id, w.ceo.userId],
      );
    };
    const res = await whileHeld(
      locked("review.submissions", "submission_id", one.submissionId),
      () => correct(w.pm, one.submissionId, note([{ field: "amount", value: "13" }])),
      stored(one.submissionId, randomUUID()),
    );
    expect([res.status, res.body.error?.code]).toEqual([409, "CONTENT_CHANGED"]);
    const used = randomUUID();
    await stored(two.submissionId, used)(async (text, values) => owner(text, values));
    expect(await answered(correct(w.pm, one.submissionId, note([{ field: "amount", value: "13" }], 1, { correctionId: used })))).toEqual([
      409, "SUBMISSION_KEY_REUSED",
    ]);
  });
});
