import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createApiApp,
  createExecutionContext,
  createLogger,
  createTestPools,
  createUnitOfWorkRunner,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  toCompanyId,
  type AuthKeys,
  type TestPools,
  type UnitOfWork,
} from "../../platform/testing/index";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { tenantModule } from "../tenant";
import { noCatalogue } from "./catalogue-fixture.test";
import {
  createReviewCentreModule,
  getApprovedReport,
  getApprovedReportPhoto,
  getReportCorrectionNumbers,
  listApprovedReports,
} from "./index";

// The reads for sharing approved reports with a client (Phase 6a §4.1, §4.5), inside a unit, as
// ledger_app. Items are seeded and decided as the owner; corrections go through their real route.

const RATE = "7391.17";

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
  const logger = createLogger({ service: "api", level: "error", destination: { write: () => {} } });
  const registries = buildRegistries({
    modules: [createIdentityModule({ provideCeoReentry: true }), tenantModule, operationalModule, createReviewCentreModule({ usageCatalogue: noCatalogue, requireApprovalEffects: false })],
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

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };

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

/** A company with a scheduled job on which its worker is assigned, at `RATE`. */
async function world() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const [ceo, pm, worker] = [await user(companyId, "ceo"), await user(companyId, "pm"), await user(companyId, "worker")];
  const [clientId, siteId] = [randomUUID(), randomUUID()];
  await ok(ceo, "/clients", { clientId, name: "Acme" });
  await ok(ceo, "/sites", {
    siteId, clientId, name: "Depot", siteType: "office", assignedPmId: pm.userId,
    address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
  });
  await ok(ceo, "/workers", { userId: worker.userId, classification: "employee", rate: RATE });
  let day = 10;
  const job = async () => {
    const jobId = randomUUID();
    await ok(ceo, "/jobs", {
      jobId, siteId, clientId, title: "Rewire", assignedPmId: pm.userId, scheduledDate: `2031-01-${(day += 1)}`,
    });
    await ok(pm, `/jobs/${jobId}/assignments`, { workerId: worker.userId });
    await owner("UPDATE operational.jobs SET status = 'scheduled', updated_at = now() WHERE job_id = $1", [jobId]);
    return jobId;
  };
  return { companyId, ceo, pm, worker, job, jobId: await job() };
}

type World = Awaited<ReturnType<typeof world>>;

/** One moment for the file, so that two times an hour apart are exactly an hour apart. */
const NOW = Math.floor(Date.now() / 1000) * 1000;
/** A device's time, some hours ago. */
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

const completed = (w: World, change: Record<string, unknown> = {}) => ({
  shiftId: randomUUID(), jobId: w.jobId, startedAt: ago(3), endedAt: ago(2), breakMinutes: 0, offlineQueued: false,
  ...change,
});


/** A shift of the worker ended through the real routes, and its timesheet. */
async function hours(w: World, hoursAgo: number, change: Record<string, unknown> = {}) {
  const sent = completed(w, { startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1), ...change });
  await ok(w.worker, "/workers/me/shifts", sent);
  const [row] = await owner<{ submission_id: string }>(
    "SELECT submission_id FROM review.submissions WHERE shift_id = $1 AND submission_type = 'timesheet'",
    [sent.shiftId],
  );
  return row!.submission_id;
}

const inUnit = <T>(who: Person, work: (uow: UnitOfWork) => Promise<T>) =>
  createUnitOfWorkRunner({ pool: pools.app }).run(
    "review_centre",
    createExecutionContext({
      companyId: toCompanyId(who.companyId),
      actor: { kind: "user", userId: who.userId, role: who.role },
    }),
    work,
  );

type Status = "pending_review" | "approved" | "rejected" | "withdrawn";
const PHOTOS = ["report_photo", "qa_photo"] as const;

interface Seed {
  readonly status?: Status;
  readonly shiftId?: string;
  readonly jobId?: string;
  readonly header?: Record<string, unknown>;
  readonly summary?: string;
}

async function newShift(w: World, jobId: string = w.jobId) {
  hoursAgo += 2;
  const sent = completed(w, { jobId, startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1) });
  await ok(w.worker, "/workers/me/shifts", sent);
  return sent.shiftId;
}
let hoursAgo = 1;

const arrive = (w: World, fileId: string) =>
  owner("UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1", [
    fileId, `${w.companyId}/files/${randomUUID()}`,
  ]);

async function approve(w: World, id: string) {
  await owner("UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1", [id, w.pm.userId]);
  await owner(
    "UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1",
    [id, w.pm.userId],
  );
}

/** A report with one observation, a photo of it, a plain photo, one not arrived and one erased. */
async function report(w: World, { status = "approved", shiftId, jobId = w.jobId, header = {}, summary = "Rewired" }: Seed = {}) {
  const shift = shiftId ?? (await newShift(w, jobId));
  const id = randomUUID();
  const files = { qa: randomUUID(), plain: randomUUID(), missing: randomUUID(), erased: randomUUID() };
  const row = {
    company_id: w.companyId, submission_id: id, submission_type: "report", job_id: jobId,
    submitter_id: w.worker.userId, shift_id: shift, requires_ceo: false, ...header,
  } as Record<string, unknown>;
  const columns = Object.keys(row);
  await pools.owner.inTransaction(async (client) => {
    await client.query(
      `INSERT INTO review.submissions (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(row),
    );
    const insert = (text: string, values: unknown[] = []) => client.query(text, [w.companyId, id, ...values]);
    await insert("INSERT INTO review.report_submissions (company_id, submission_id, work_summary) VALUES ($1, $2, $3)", [summary]);
    await insert(
      `INSERT INTO review.report_qa_observations (company_id, submission_id, observation_no, observation_type, description)
       VALUES ($1, $2, 1, 'defect', 'Cracked cover'), ($1, $2, 2, 'safety', 'Loose rail')`,
    );
    for (const [fileId, purpose, observationNo, position, arrived, erased] of [
      [files.plain, "report_photo", null, 2, true, false],
      [files.qa, "qa_photo", 1, 1, true, false],
      [files.missing, "report_photo", null, 3, false, false],
      [files.erased, "report_photo", null, 4, true, true],
    ] as const) {
      await insert(
        `INSERT INTO review.files (company_id, file_id, submission_id, purpose, observation_no, position, content_type,
                                   byte_size, uploaded_by, erased_at)
         VALUES ($1, $3, $2, $4, $5, $6, 'image/jpeg', 10, $7, CASE WHEN $8 THEN now() END)`,
        [fileId, purpose, observationNo, position, row.submitter_id, erased],
      );
      if (arrived) {
        await client.query(
          "UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1",
          [fileId, `${w.companyId}/files/${randomUUID()}`],
        );
      }
    }
    if (status === "withdrawn") {
      await insert("UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = now() WHERE company_id = $1 AND submission_id = $2");
    } else if (status !== "pending_review") {
      await insert(
        "UPDATE review.submissions SET opened_at = now(), opened_by = $3 WHERE company_id = $1 AND submission_id = $2",
        [w.pm.userId],
      );
      await insert(
        `UPDATE review.submissions SET status = $3, decided_at = now(), decided_by = $4
          WHERE company_id = $1 AND submission_id = $2`,
        [status, w.pm.userId],
      );
      if (status === "rejected") {
        await insert("INSERT INTO review.rejections (company_id, submission_id, reason) VALUES ($1, $2, 'Not what was done')");
      }
    }
  });
  return { id, shiftId: shift, ...files };
}

const correct = (w: World, id: string, afterCorrectionNo: number, changes: unknown[]) =>
  ok(w.pm, `/review-centre/submissions/${id}/corrections`, {
    correctionId: randomUUID(), afterCorrectionNo, reason: "Put right after a visit", changes,
  });

const FIRST = { after: null, limit: 201 };
const list = (who: Person, jobId: string, page: Parameters<typeof listApprovedReports>[2] = FIRST) =>
  inUnit(who, (uow) => listApprovedReports(uow, jobId, page));
const read = (who: Person, id: string) => inUnit(who, (uow) => getApprovedReport(uow, id));
const photo = (who: Person, fileId: string) => inUnit(who, (uow) => getApprovedReportPhoto(uow, fileId));
const numbers = (who: Person, ids: readonly string[]) => inUnit(who, (uow) => getReportCorrectionNumbers(uow, ids));
const shown = (fileId: string) => ({ fileId, contentType: "image/jpeg", byteSize: 10 });

describe("an approved report", () => {
  it("is answered with exactly these fields, and only its arrived photos", async () => {
    const w = await world();
    const r = await report(w);
    const at = expect.any(Date);
    expect(await list(w.ceo, w.jobId)).toStrictEqual([
      { submissionId: r.id, submittedAt: at, capturedAt: null, photos: [shown(r.qa), shown(r.plain)], position: expect.any(String) },
    ]);
    expect(await read(w.pm, r.id)).toStrictEqual({
      submissionId: r.id, internalJobId: w.jobId, submittedAt: at, capturedAt: null, correctionNo: 0, workSummary: "Rewired",
      observations: [
        { lineNo: 1, type: "defect", description: "Cracked cover" },
        { lineNo: 2, type: "safety", description: "Loose rail" },
      ],
      photos: [shown(r.qa), shown(r.plain)],
    });
    expect(await photo(w.ceo, r.plain)).toStrictEqual({
      ...shown(r.plain), submissionId: r.id, internalJobId: w.jobId,
      internalStorageKey: expect.stringMatching(new RegExp(`^${w.companyId}/files/`)),
    });
    expect((await photo(w.ceo, r.qa))?.fileId).toBe(r.qa);
    for (const id of [r.missing, r.erased, randomUUID(), "nonsense"]) expect(await photo(w.ceo, id)).toBeNull();
    expect(await numbers(w.ceo, [r.id, randomUUID(), "nonsense"])).toStrictEqual([{ submissionId: r.id, correctionNo: 0 }]);
    const sent = JSON.stringify([await list(w.ceo, w.jobId), await read(w.ceo, r.id), await photo(w.ceo, r.plain)]);
    for (const hidden of [w.worker.userId, w.pm.userId, r.shiftId, RATE]) expect(sent).not.toContain(hidden);
  });

  it("reads as its corrections leave it, with the number of the last, from one statement", async () => {
    const w = await world();
    const r = await report(w);
    await correct(w, r.id, 0, [
      { field: "workSummary", value: "Rewired the hall" },
      { field: "observations.description", lineNo: 2, value: "Loose rail, now fixed" },
    ]);
    await correct(w, r.id, 1, [
      { field: "workSummary", value: "Rewired the hall and stair" },
      { field: "observations.type", lineNo: 1, value: "completed" },
    ]);
    const statements: string[] = [];
    let answer: unknown;
    const found = await statementsDuring(pools.owner, async () => {
      answer = await read(w.ceo, r.id);
    });
    statements.push(...found.map((s) => s.text).filter((text) => text.includes('"review".')));
    expect(statements).toHaveLength(1);
    expect(answer).toMatchObject({
      correctionNo: 2,
      workSummary: "Rewired the hall and stair",
      observations: [
        { lineNo: 1, type: "completed", description: "Cracked cover" },
        { lineNo: 2, type: "safety", description: "Loose rail, now fixed" },
      ],
    });
    expect(await numbers(w.ceo, [r.id])).toStrictEqual([{ submissionId: r.id, correctionNo: 2 }]);
    expect(JSON.stringify(answer)).not.toContain("Put right after a visit");
  });
});

describe("what is not approved", () => {
  it.each(["pending_review", "rejected", "withdrawn"] as const)("answers a %s report as an unknown one", async (status) => {
    const w = await world();
    const r = await report(w, { status });
    // A rejected report takes corrections, which must not make it readable.
    if (status === "rejected") await correct(w, r.id, 0, [{ field: "workSummary", value: "What was done" }]);
    expect(await list(w.ceo, w.jobId)).toEqual([]);
    expect(await read(w.ceo, r.id)).toBeNull();
    for (const fileId of [r.plain, r.qa]) expect(await photo(w.ceo, fileId)).toBeNull();
    expect(await numbers(w.ceo, [r.id])).toEqual([]);
  });

  it("answers an approved timesheet as an unknown one", async () => {
    const w = await world();
    const shiftId = await newShift(w);
    const [sheet] = await owner<{ submission_id: string }>(
      "SELECT submission_id FROM review.submissions WHERE shift_id = $1", [shiftId],
    );
    await approve(w, sheet!.submission_id);
    expect(await read(w.ceo, sheet!.submission_id)).toBeNull();
    expect(await numbers(w.ceo, [sheet!.submission_id])).toEqual([]);
    expect(await list(w.ceo, w.jobId)).toEqual([]);
  });

  it("answers an approved cost and its arrived receipt as unknown ones", async () => {
    const w = await world();
    const [id, receipt] = [randomUUID(), randomUUID()];
    await pools.owner.inTransaction(async (client) => {
      await client.query(
        `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, requires_ceo)
         VALUES ($1, $2, 'expense', $3, $4, false)`,
        [w.companyId, id, w.jobId, w.worker.userId],
      );
      await client.query(
        `INSERT INTO review.expense_submissions (company_id, submission_id, amount, category, date_incurred, description)
         VALUES ($1, $2, '12.50', 'travel', '2026-03-02', 'Bus')`,
        [w.companyId, id],
      );
      await client.query(
        `INSERT INTO review.files (company_id, file_id, submission_id, purpose, position, content_type, byte_size, uploaded_by)
         VALUES ($1, $2, $3, 'receipt', 1, 'image/jpeg', 10, $4)`,
        [w.companyId, receipt, id, w.worker.userId],
      );
    });
    await arrive(w, receipt);
    await approve(w, id);
    expect(await photo(w.ceo, receipt)).toBeNull();
    expect(await read(w.ceo, id)).toBeNull();
    expect(await numbers(w.ceo, [id])).toEqual([]);
    expect(await list(w.ceo, w.jobId)).toEqual([]);
  });

  it("answers an issue's arrived photo as an unknown one", async () => {
    const w = await world();
    await report(w);
    const [issueId, fileId] = [randomUUID(), randomUUID()];
    await pools.owner.inTransaction(async (client) => {
      await client.query(
        `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description)
         SELECT company_id, $2, job_id, site_id, $4, 'access', 'operational', 'Rail', 'Loose rail' FROM operational.jobs
          WHERE company_id = $1 AND job_id = $3`,
        [w.companyId, issueId, w.jobId, w.worker.userId],
      );
      await client.query(
        `INSERT INTO review.files (company_id, file_id, issue_id, purpose, position, content_type, byte_size, uploaded_by)
         VALUES ($1, $2, $3, 'issue_photo', 1, 'image/jpeg', 10, $4)`,
        [w.companyId, fileId, issueId, w.worker.userId],
      );
    });
    await arrive(w, fileId);
    expect(await photo(w.ceo, fileId)).toBeNull();
  });

  it("answers nothing of another company, and refuses a worker", async () => {
    const [w, other] = [await world(), await world()];
    const r = await report(w);
    expect(await list(other.ceo, w.jobId)).toEqual([]);
    expect(await read(other.ceo, r.id)).toBeNull();
    expect(await photo(other.ceo, r.plain)).toBeNull();
    expect(await numbers(other.ceo, [r.id])).toEqual([]);
    for (const work of [
      () => list(w.worker, w.jobId), () => read(w.worker, r.id), () => photo(w.worker, r.plain), () => numbers(w.worker, [r.id]),
    ]) {
      await expect(work()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
});

describe("reports that came to be in other ways", () => {
  it("gives a report sent again after a rejection, and never the rejected one", async () => {
    const w = await world();
    const rejected = await report(w, { status: "rejected", summary: "First try" });
    const again = await report(w, { shiftId: rejected.shiftId, header: { rejected_submission_ref: rejected.id }, summary: "Second try" });
    expect((await list(w.ceo, w.jobId)).map((row) => row.submissionId)).toEqual([again.id]);
    expect((await read(w.ceo, again.id))?.workSummary).toBe("Second try");
    expect(await read(w.ceo, rejected.id)).toBeNull();
    expect(await photo(w.ceo, rejected.plain)).toBeNull();
  });

  it("gives a report a manager entered again like any other, naming neither person", async () => {
    const w = await world();
    const rejected = await report(w, { status: "rejected" });
    const entered = await report(w, {
      shiftId: rejected.shiftId, status: "approved",
      header: { rejected_submission_ref: rejected.id, submitter_id: w.ceo.userId, work_of: w.worker.userId },
    });
    const answer = await read(w.ceo, entered.id);
    expect(answer?.submissionId).toBe(entered.id);
    expect(JSON.stringify(answer)).not.toContain(w.ceo.userId);
    expect(JSON.stringify(answer)).not.toContain(w.worker.userId);
  });

  it.each(["closed", "cancelled"] as const)("still gives the report of a %s job: which jobs a client sees is the portal's rule", async (status) => {
    const w = await world();
    const r = await report(w);
    if (status === "closed") {
      for (const change of [
        "status = 'active'", "status = 'pending_closure', completed_at = now()",
        "status = 'closed', closed_at = now(), closed_by = assigned_pm_id",
      ]) {
        await owner(`UPDATE operational.jobs SET ${change} WHERE job_id = $1`, [w.jobId]);
      }
    } else {
      await owner("UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = assigned_pm_id, cancellation_reason = 'Stopped' WHERE job_id = $1", [w.jobId]);
    }
    expect((await read(w.ceo, r.id))?.submissionId).toBe(r.id);
    expect((await list(w.ceo, w.jobId)).map((row) => row.submissionId)).toEqual([r.id]);
  });
});

describe("the list of a job's approved reports", () => {
  it("is newest first, pages by position to the microsecond, and holds no other job's", async () => {
    const w = await world();
    const sent = (second: string) => report(w, { header: { submitted_at: `2026-05-01T10:00:00.${second}Z` } });
    const [a, b, c] = [await sent("000001"), await sent("000002"), await sent("000002")];
    const elsewhere = await report(w, { jobId: await w.job() });
    const all = await list(w.ceo, w.jobId);
    const tied = [b.id, c.id].sort().reverse();
    expect(all.map((row) => row.submissionId)).toEqual([...tied, a.id]);
    const pages: string[] = [];
    let after: (typeof FIRST)["after"] | { position: string; submissionId: string } = null;
    for (;;) {
      const [row] = await list(w.ceo, w.jobId, { after, limit: 1 });
      if (row === undefined) break;
      pages.push(row.submissionId);
      after = { position: row.position, submissionId: row.submissionId };
    }
    expect(pages).toEqual([...tied, a.id]);
    expect(await list(w.ceo, "nonsense")).toEqual([]);
    expect(await list(w.ceo, randomUUID())).toEqual([]);
    expect((await list(w.ceo, elsewhere.id))).toEqual([]);
    await expect(list(w.ceo, w.jobId, { after: null, limit: 202 })).rejects.toThrow("1 to 201");
    for (const position of ["x", "2026-02-31T10:00:00.000000Z", "2026-13-45T99:99:99.000000Z", "0000-01-01T00:00:00.000000Z"]) {
      await expect(list(w.ceo, w.jobId, { after: { position, submissionId: a.id }, limit: 1 })).rejects.toThrow("A page starts");
    }
    await expect(numbers(w.ceo, Array.from({ length: 201 }, () => randomUUID()))).rejects.toThrow("at most 200");
  });
});
