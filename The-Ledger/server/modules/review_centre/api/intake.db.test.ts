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
import { createReviewCentreModule, type UsageCatalogue } from "../index";

// Intake (UC4-03 to 05), the limits, the sender's own lists and their files (UC4-14, 15, Q4-07),
// against the real database and through real HTTP.

const CABLE = randomUUID();
const catalogue: UsageCatalogue = {
  resolveStock: async (_uow, ids) => ids.filter((id) => id === CABLE).map((id) => ({ id, unit: "metres", active: false })),
  resolveAssets: async () => [],
  describeUsage: async () => ({ stock: [], assets: [] }),
  suggestStockLocations: async () => [],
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
      createReviewCentreModule({ usageCatalogue: catalogue }),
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

async function shiftOf(w: World, who: Person, jobId: string, ended = true): Promise<string> {
  const shiftId = randomUUID();
  const now = Math.floor(Date.now() / 1000) * 1000;
  const at = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
  const whole = ended ? { endedAt: at(1), breakMinutes: 0 } : {};
  await ok(who, "/workers/me/shifts", { shiftId, jobId, startedAt: at(2), offlineQueued: false, ...whole });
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

  // M3b turns the matching reference round: it then stores the correction.
  it("stores nothing that names a rejected item until corrections are built", async () => {
    const w = await world();
    const shiftId = await shiftOf(w, w.worker, w.jobId);
    const first = report(shiftId);
    const cost = expense(w.jobId);
    await taken(w.worker, "reports", first);
    await taken(w.worker, "expenses", cost);
    // The row and its reason in one statement: the database asks for both at commit.
    await owner(
      `WITH rejected AS (
         UPDATE review.submissions SET status = 'rejected', decided_at = now(), decided_by = $2
          WHERE submission_id = ANY($1::uuid[]) RETURNING company_id, submission_id
       )
       INSERT INTO review.rejections (company_id, submission_id, reason)
       SELECT company_id, submission_id, 'Please send this again' FROM rejected`,
      [[first.submissionId, cost.submissionId], w.ceo.userId],
    );
    const before = await stored(w);
    const res = await send(w.worker, "reports", report(shiftId));
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([
      422,
      "CORRECTION_REQUIRED",
      { rejectedSubmissionId: first.submissionId },
    ]);
    for (const [what, body] of [
      ["reports", report(shiftId, { rejectedSubmissionRef: first.submissionId })],
      ["expenses", expense(w.jobId, { rejectedSubmissionRef: cost.submissionId })],
    ] as const) {
      expect(await refusedWith(send(w.worker, what, body))).toEqual([422, "CORRECTION_NOT_ALLOWED"]);
    }
    const carried = { receipt: { fileId: randomUUID(), copiedFromFileId: randomUUID() } };
    expect(await refusedWith(send(w.worker, "expenses", expense(w.jobId, carried)))).toEqual([404, "NOT_FOUND"]);
    expect(await stored(w)).toEqual(before);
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
