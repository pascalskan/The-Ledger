import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  buildTypeCatalogue,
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
import { createIdentityModule, getDisplayNames, getUserContexts, listActiveUsers } from "../identity";
import { getJobContext, getJobContexts, jobClosurePort, operationalModule, type JobClosure } from "../operational";
import { tenantModule } from "../tenant";
import { createClosure, type ClosingInput } from "./application/closure";
import { createReviewReads } from "./application/review-reads";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import { noCatalogue } from "./catalogue-fixture.test";
import { createReviewCentreModule } from "./index";
import { closureRepository } from "./infrastructure/closure-repository";
import { issueRepository } from "./infrastructure/issue-repository";
import { itemCorrectionRepository } from "./infrastructure/item-correction-repository";
import { reviewRepository } from "./infrastructure/review-repository";
import { submissionRepository } from "./infrastructure/submission-repository";

// Part 4.4, closing a job (UC4-16, Q4-08, §4.9), against the real database: through real HTTP, what
// blocks, what must be named and the races with a held row; through the use case, what is written to
// the history and the outbox.

/** A rate nothing else holds. */
const RATE = "7391.17";

let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
let auth: AuthKeys;
const logged: string[] = [];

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
  const logger = createLogger({ service: "api", level: "debug", destination: { write: (line) => void logged.push(line) } });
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
async function hours(w: World, hoursAgo: number) {
  const sent = completed(w, { startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1) });
  await ok(w.worker, "/workers/me/shifts", sent);
  const [row] = await owner<{ submission_id: string }>(
    "SELECT submission_id FROM review.submissions WHERE shift_id = $1 AND submission_type = 'timesheet'",
    [sent.shiftId],
  );
  return row!.submission_id;
}

type Kinded = { readonly kind: string; readonly id: string };
const review = (path: string) => `/review-centre${path}`;
const send = async (who: Person, path: string, body?: object) => {
  const res = await call(who, "post", path, body);
  return {
    status: res.status,
    data: res.body.data,
    code: res.body.error?.code as string | undefined,
    details: res.body.error?.details,
  };
};
const closing = (who: Person, jobId: string, body: object = {}) => send(who, review(`/jobs/${jobId}/closure`), body);
const preview = async (who: Person, jobId: string) => {
  const res = await call(who, "get", review(`/jobs/${jobId}/closure`));
  return { status: res.status, data: res.body.data, code: res.body.error?.code as string | undefined };
};

/** The job as far as `pending_closure`, a status at a time, as the owner. */
async function completeJob(jobId: string) {
  for (const change of ["status = 'active'", "status = 'pending_closure', completed_at = now()"]) {
    await owner(`UPDATE operational.jobs SET ${change}, updated_at = now() WHERE job_id = $1`, [jobId]);
  }
}
/** A company whose job is completed and waits to be closed. */
async function completed4closing() {
  const w = await world();
  await completeJob(w.jobId);
  return w;
}

const expenseBody = (jobId: string) => ({
  submissionId: randomUUID(), jobId, amount: "12.5", category: "travel", dateIncurred: "2026-03-02",
  description: "Parking", billableToClient: false, offlineQueued: false,
});
async function expense(w: World) {
  const body = expenseBody(w.jobId);
  await ok(w.worker, review("/me/expenses"), body);
  return body.submissionId;
}
const reject = async (w: World, id: string) =>
  expect((await send(w.ceo, review(`/expenses/${id}/reject`), { reason: "Not this job" })).status).toBe(200);
const withdraw = (w: World, id: string) => send(w.worker, review(`/me/submissions/${id}/withdraw`));

async function issue(w: World, severity: string, steps: readonly string[] = []) {
  const issueId = randomUUID();
  await owner(
    `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description)
     SELECT company_id, $1, job_id, site_id, $3, 'access', $4, 'Gate', 'Locked' FROM operational.jobs WHERE job_id = $2`,
    [issueId, w.jobId, w.worker.userId, severity],
  );
  for (const step of steps) {
    await owner(`UPDATE review.issue_logs SET status = '${step}', ${step}_at = now(), ${step}_by = $2 WHERE issue_id = $1`, [
      issueId,
      w.ceo.userId,
    ]);
  }
  return issueId;
}
const milestone = (w: World, milestoneId: string = randomUUID()) =>
  send(w.ceo, `/jobs/${w.jobId}/milestones`, { milestoneId, title: "Second fix", status: "upcoming" });

const jobStatus = async (jobId: string) =>
  (await owner<{ status: string }>("SELECT status FROM operational.jobs WHERE job_id = $1", [jobId]))[0]!.status;
/** Every row closing or its refusals could have changed. */
const state = async (w: World) => [
  await owner("SELECT * FROM operational.jobs WHERE company_id = $1 ORDER BY job_id", [w.companyId]),
  await owner("SELECT * FROM review.submissions WHERE company_id = $1 ORDER BY submission_id", [w.companyId]),
  await owner("SELECT * FROM review.issue_logs WHERE company_id = $1 ORDER BY issue_id", [w.companyId]),
];

type Statement = readonly [text: string, values: unknown[]];
/**
 * Holds a row, starts each work behind it, each seen to wait before the next, writes `meanwhile` as
 * the holder, and lets go.
 */
async function behind<T>(held: Statement, works: readonly (() => Promise<T>)[], meanwhile: readonly Statement[] = []) {
  const started: Promise<T>[] = [];
  await pools.owner.inTransaction(async (client) => {
    const [holder] = (await client.query("SELECT pg_backend_pid() AS pid")).rows as { pid: number }[];
    await client.query(...held);
    for (const work of works) {
      started.push(work());
      await waiting(holder!.pid, started.length);
    }
    for (const statement of meanwhile) await client.query(...statement);
  });
  return Promise.all(started);
}
const jobRow = (jobId: string): Statement => ["SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE", [jobId]];
const behindTheJob = <T>(jobId: string, works: readonly (() => Promise<T>)[]) => behind(jobRow(jobId), works);
async function waiting(holder: number, count: number) {
  for (let tries = 0; tries < 300; tries += 1) {
    const [row] = await owner<{ n: string }>(
      `WITH RECURSIVE blocked(pid) AS (
         SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND $1::int = ANY(pg_blocking_pids(pid))
         UNION
         SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
          WHERE a.datname = current_database()
       ) SELECT count(*) AS n FROM blocked`,
      [holder],
    );
    if (Number(row!.n) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Nothing came to wait");
}

describe("closing a job", () => {
  it("lists everything unfinished, refuses until each is named, records nothing else, and answers again", async () => {
    const w = await completed4closing();
    const rejected = await expense(w);
    await reject(w, rejected);
    const withdrawn = await expense(w);
    expect((await withdraw(w, withdrawn)).status).toBe(200);
    const open = await issue(w, "operational");
    const working = await issue(w, "safety", ["acknowledged", "in_progress"]);
    await issue(w, "safety", ["acknowledged", "resolved"]);
    const milestoneId = randomUUID();
    expect((await milestone(w, milestoneId)).status).toBe(201);

    const unfinished: Kinded[] = [
      { kind: "rejected_submission", id: rejected },
      { kind: "withdrawn_submission", id: withdrawn },
      { kind: "issue", id: open },
      { kind: "issue", id: working },
      { kind: "milestone", id: milestoneId },
    ];
    const shown = await preview(w.ceo, w.jobId);
    expect([shown.status, shown.data.unfinished]).toEqual([200, unfinished]);
    expect(shown.data).toMatchObject({
      jobStatus: "pending_closure",
      pending: [],
      shiftsInProgress: [],
      unacknowledgedIssueIds: [],
      uncorrectedRejections: [{ submissionId: rejected, status: "rejected" }],
      unreplacedWithdrawals: [{ submissionId: withdrawn, status: "withdrawn" }],
      issues: [
        { issueId: open, severity: "operational", status: "open", title: "Gate" },
        { issueId: working, severity: "safety", status: "in_progress", title: "Gate" },
      ],
    });

    const before = await state(w);
    // The last has every id, one of them under another kind.
    const misnamed = [{ kind: "issue", id: rejected }, ...unfinished.slice(1)];
    for (const acknowledged of [[], unfinished.slice(1), unfinished.slice(0, -1), misnamed]) {
      const refused = await closing(w.ceo, w.jobId, { acknowledged });
      expect([refused.status, refused.code, refused.details]).toEqual([409, "UNFINISHED_ITEMS", { items: unfinished }]);
    }
    expect(await state(w)).toEqual(before);

    // Ids in either case, and a name that is nowhere, which is passed over.
    const acknowledged = [
      ...unfinished.map(({ kind, id }) => ({ kind, id: id.toUpperCase() })),
      { kind: "deliverable", id: randomUUID() },
    ];
    const closed = await closing(w.ceo, w.jobId, { notes: "  ", acknowledged });
    expect([closed.status, closed.data]).toEqual([200, { outcome: "closed" }]);
    const [job] = await owner("SELECT status, closure_notes, closed_by FROM operational.jobs WHERE job_id = $1", [w.jobId]);
    expect(job).toEqual({ status: "closed", closure_notes: null, closed_by: w.ceo.userId });

    const after = await state(w);
    expect((await closing(w.ceo, w.jobId)).data).toEqual({ outcome: "closed" });
    expect(await state(w)).toEqual(after);
  });

  it("shows the shifts in progress, which closing would refuse, and whose they are", async () => {
    const w = await world();
    const open = { shiftId: randomUUID(), jobId: w.jobId, startedAt: ago(1), offlineQueued: false };
    await ok(w.worker, "/workers/me/shifts", open);
    await completeJob(w.jobId);
    const shown = await preview(w.ceo, w.jobId);
    expect([shown.status, shown.data.shiftsInProgress]).toEqual([
      200,
      [
        {
          shiftId: open.shiftId,
          worker: { userId: w.worker.userId, displayName: expect.any(String), archived: false },
          startedAt: open.startedAt,
        },
      ],
    ]);
  });

  it("answers blocked with what waits, and leaves the job as it is", async () => {
    const w = await completed4closing();
    const waitingOne = await expense(w);
    const rejected = await expense(w);
    await reject(w, rejected);
    const before = await state(w);
    const blocked = await closing(w.ceo, w.jobId, { acknowledged: [{ kind: "rejected_submission", id: rejected }] });
    expect([blocked.status, blocked.data.outcome]).toEqual([200, "blocked"]);
    expect(blocked.data.pending.map((row: { submissionId: string }) => row.submissionId)).toEqual([waitingOne]);
    expect(await state(w)).toEqual(before);
  });

  it("refuses over a serious problem nobody has acknowledged, and then asks for it by name", async () => {
    const w = await completed4closing();
    const serious = await issue(w, "critical");
    const before = await state(w);
    const refused = await closing(w.ceo, w.jobId, { acknowledged: [{ kind: "issue", id: serious }] });
    expect([refused.status, refused.code, refused.details]).toEqual([422, "ISSUE_UNACKNOWLEDGED", { issueIds: [serious] }]);
    expect(await state(w)).toEqual(before);
    await owner("UPDATE review.issue_logs SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2 WHERE issue_id = $1", [
      serious,
      w.ceo.userId,
    ]);
    expect((await closing(w.ceo, w.jobId)).code).toBe("UNFINISHED_ITEMS");
    expect((await closing(w.ceo, w.jobId, { acknowledged: [{ kind: "issue", id: serious }] })).data).toEqual({ outcome: "closed" });
  });

  it("shows what waits and the serious problem at once, and answers blocked first", async () => {
    const w = await completed4closing();
    const waitingOne = await expense(w);
    const serious = await issue(w, "safety");
    const shown = (await preview(w.ceo, w.jobId)).data;
    expect(shown.pending.map((row: { submissionId: string }) => row.submissionId)).toEqual([waitingOne]);
    expect(shown.unacknowledgedIssueIds).toEqual([serious]);
    expect((await closing(w.ceo, w.jobId)).data.outcome).toBe("blocked");
  });

  it("lists timesheets and reports, and a rejection only without a correction that counts", async () => {
    const w = await world();
    const timesheet = await hours(w, 5);
    const reported = await hours(w, 3);
    const [timed] = await owner<{ shift_id: string }>("SELECT shift_id FROM review.submissions WHERE submission_id = $1", [
      reported,
    ]);
    const shiftId = timed!.shift_id;
    const report = randomUUID();
    await ok(w.worker, review("/me/reports"), {
      submissionId: report, shiftId, workSummary: "Cleaned", stockLines: [], equipmentLines: [], observations: [],
      photos: [], offlineQueued: false,
    });
    await completeJob(w.jobId);
    for (const [path, id] of [["timesheets", timesheet], ["timesheets", reported], ["reports", report]] as const) {
      expect((await send(w.ceo, review(`/${path}/${id}/reject`), { reason: "The times are wrong." })).status).toBe(200);
    }
    const corrected = async (of: string) => {
      const body = { ...expenseBody(w.jobId), rejectedSubmissionRef: of };
      await ok(w.worker, review("/me/expenses"), body);
      return body.submissionId;
    };
    // A correction that was rejected in turn counts, so the first is not listed; a withdrawn one does not.
    const first = await expense(w);
    await reject(w, first);
    const second = await corrected(first);
    await reject(w, second);
    const third = await expense(w);
    await reject(w, third);
    const fourth = await corrected(third);
    expect((await withdraw(w, fourth)).status).toBe(200);

    const shown = await preview(w.ceo, w.jobId);
    const listed = shown.data.unfinished as Kinded[];
    const of = (kind: string) => listed.filter((item) => item.kind === kind).map((item) => item.id).sort();
    expect(of("rejected_submission")).toEqual([timesheet, reported, report, second, third].sort());
    expect(of("withdrawn_submission")).toEqual([fourth]);
    expect(listed).toHaveLength(6);
    expect((await closing(w.ceo, w.jobId, { acknowledged: listed })).data).toEqual({ outcome: "closed" });
    // No pay value in an answer or in a log.
    expect(JSON.stringify(shown.data) + logged.join("")).not.toContain(RATE);
  });

  it("lists a deliverable and the requests nobody has decided", async () => {
    const w = await world();
    const [deliverableId, rate, cancellation] = [randomUUID(), randomUUID(), randomUUID()];
    // Its PM may cancel a job that has not started: only a started one needs a request.
    await owner("UPDATE operational.jobs SET status = 'active', updated_at = now() WHERE job_id = $1", [w.jobId]);
    await ok(w.ceo, `/jobs/${w.jobId}/deliverables`, { deliverableId, title: "Report", status: "pending" });
    await ok(w.pm, "/rate-requests", { requestId: rate, kind: "normal", jobId: w.jobId, workerId: w.worker.userId, amount: "9" });
    await ok(w.pm, "/cancellation-requests", { requestId: cancellation, jobId: w.jobId, reason: "Client pulled out" });
    // A cancellation is asked for before the work is completed.
    await owner("UPDATE operational.jobs SET status = 'pending_closure', completed_at = now(), updated_at = now() WHERE job_id = $1", [
      w.jobId,
    ]);
    const items = [
      { kind: "deliverable", id: deliverableId },
      { kind: "rate_request", id: rate },
      { kind: "cancellation_request", id: cancellation },
    ];
    expect((await closing(w.ceo, w.jobId)).details).toEqual({ items });
    expect((await closing(w.ceo, w.jobId, { acknowledged: items })).data).toEqual({ outcome: "closed" });
  });

  it("passes on the refusals of a cancelled job and of a shift in progress", async () => {
    const [cancelled, open] = [await world(), await world()];
    await owner(
      `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = created_by,
         cancellation_reason = 'No', updated_at = now() WHERE job_id = $1`,
      [cancelled.jobId],
    );
    expect((await closing(cancelled.ceo, cancelled.jobId)).code).toBe("JOB_NOT_OPEN");
    await ok(open.worker, "/workers/me/shifts", {
      shiftId: randomUUID(), jobId: open.jobId, startedAt: ago(1), offlineQueued: false,
    });
    await completeJob(open.jobId);
    expect((await closing(open.ceo, open.jobId)).code).toBe("SHIFT_IN_PROGRESS");
  });

  it("refuses a CEO demoted while the closing waits on their account", async () => {
    const w = await completed4closing();
    await user(w.companyId, "ceo"); // A company keeps at least one.
    const before = await state(w);
    const [refused] = await behind(
      ["SELECT 1 FROM identity.users WHERE user_id = $1 FOR NO KEY UPDATE", [w.ceo.userId]],
      [() => closing(w.ceo, w.jobId)],
      [["UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [w.ceo.userId]]],
    );
    expect(refused!.status).toBe(403);
    expect(await state(w)).toEqual(before);
  });

  it("checks what is sent before it locks anything", async () => {
    const w = await completed4closing();
    const id = randomUUID();
    const bad = [
      { acknowledged: [{ kind: "invoice", id }] },
      { acknowledged: [{ kind: "issue", id: "7" }] },
      { acknowledged: [{ kind: "issue", id, more: 1 }] },
      { acknowledged: Array.from({ length: 5001 }, () => ({ kind: "issue", id })) },
      { notes: "x".repeat(4001) },
      { notes: "a\u0000b" },
      { notes: 7 },
      { why: "x" },
    ];
    // With the job's row held: a request that reached the lock would wait 5 s and fail otherwise.
    await pools.owner.inTransaction(async (client) => {
      await client.query(...jobRow(w.jobId));
      for (const body of bad) expect((await closing(w.ceo, w.jobId, body)).status).toBe(400);
    });
    expect(await jobStatus(w.jobId)).toBe("pending_closure");
  });

  it("is the CEO's alone, of their own company, on a completed job", async () => {
    const [w, b] = [await completed4closing(), await world()];
    for (const who of [w.pm, w.worker]) {
      expect((await closing(who, w.jobId)).status).toBe(403);
      expect((await preview(who, w.jobId)).status).toBe(403);
    }
    expect((await closing(w.ceo, "nothing")).status).toBe(400);
    expect((await preview(w.ceo, "nothing")).status).toBe(400);
    for (const id of [randomUUID(), b.jobId]) {
      expect((await closing(w.ceo, id)).code).toBe("NOT_FOUND");
      expect((await preview(w.ceo, id)).code).toBe("NOT_FOUND");
    }
    expect((await closing(b.ceo, b.jobId)).code).toBe("INVALID_TRANSITION");
  });
});

describe("closing against what happens at the same instant", () => {
  it("lets one of two CEOs close, and the other's resend finds it closed", async () => {
    const w = await completed4closing();
    const second = await user(w.companyId, "ceo");
    const outcomes = await behindTheJob(w.jobId, [() => closing(w.ceo, w.jobId), () => closing(second, w.jobId)]);
    expect(outcomes.map((one) => one.code ?? one.data.outcome)).toEqual(["closed", "JOB_NOT_OPEN"]);
    expect((await closing(second, w.jobId)).data).toEqual({ outcome: "closed" });
  });

  it.each([true, false])("counts an expense sent first, and takes one sent after as late (expense first: %s)", async (first) => {
    const w = await completed4closing();
    const body = expenseBody(w.jobId);
    const send1 = () => send(w.worker, review("/me/expenses"), body);
    const close = () => closing(w.ceo, w.jobId);
    const [a, b] = await behindTheJob(w.jobId, first ? [send1, close] : [close, send1]);
    const [sent, closed] = first ? [a!, b!] : [b!, a!];
    expect(sent.status).toBe(201);
    expect(closed.data.outcome).toBe(first ? "blocked" : "closed");
    const [row] = await owner("SELECT arrived_late FROM review.submissions WHERE submission_id = $1", [body.submissionId]);
    expect(row).toEqual({ arrived_late: !first });
    expect(await jobStatus(w.jobId)).toBe(first ? "pending_closure" : "closed");
  });

  it.each([true, false])("sees a milestone added first, and leaves no way to add one after (milestone first: %s)", async (first) => {
    const w = await completed4closing();
    const add = () => milestone(w);
    const close = () => closing(w.ceo, w.jobId);
    const [a, b] = await behindTheJob(w.jobId, first ? [add, close] : [close, add]);
    const [added, closed] = first ? [a!, b!] : [b!, a!];
    expect([added.status, closed.status]).toEqual(first ? [201, 409] : [422, 200]);
    expect(await jobStatus(w.jobId)).toBe(first ? "pending_closure" : "closed");
  });

  it.each([true, false])("a withdrawal against closing: named or blocked, never lost (withdrawal first: %s)", async (first) => {
    const w = await completed4closing();
    const id = await expense(w);
    const take = () => withdraw(w, id);
    const close = () => closing(w.ceo, w.jobId);
    const [a, b] = await behindTheJob(w.jobId, first ? [take, close] : [close, take]);
    const [taken, closed] = first ? [a!, b!] : [b!, a!];
    expect(taken.status).toBe(200);
    if (first) {
      expect([closed.code, closed.details]).toEqual(["UNFINISHED_ITEMS", { items: [{ kind: "withdrawn_submission", id }] }]);
    } else expect(closed.data.outcome).toBe("blocked");
    expect(await jobStatus(w.jobId)).toBe("pending_closure");
  });
});

describe("what closing writes", () => {
  type Entry = Parameters<UnitOfWork["audit"]["append"]>[0];
  type Recorded = Parameters<UnitOfWork["events"]["record"]>[0];
  /** What the units that committed wrote: of the Review Centre's own and of Operational's port. */
  const history: Entry[] = [];
  const outbox: Recorded[] = [];

  function useCase() {
    const runner = createUnitOfWorkRunner({
      pool: pools.app,
      auditCatalogue: buildTypeCatalogue("audit entry type", [
        { module: "review_centre", types: [...Object.values(AUDIT_CATALOGUE), ...operationalModule.auditEntryTypes!] },
      ]),
      eventCatalogue: buildTypeCatalogue("event type", [
        { module: "review_centre", types: [...Object.values(EVENT_CATALOGUE), ...operationalModule.producesEvents!] },
      ]),
    }).forModule("review_centre");
    const port = operationalModule
      .providesPorts!.find((binding) => binding.token.name === jobClosurePort.name)!
      .create(undefined as never) as JobClosure;
    const shared = {
      run: (context: Parameters<typeof runner>[0], work: (uow: UnitOfWork) => Promise<unknown>) => {
        const [entries, events]: [Entry[], Recorded[]] = [[], []];
        return runner(context, (uow) => {
          const append = uow.audit.append.bind(uow.audit);
          const record = uow.events.record.bind(uow.events);
          Object.assign(uow.audit, { append: (entry: Entry) => (entries.push(entry), append(entry)) });
          Object.assign(uow.events, { record: (event: Recorded) => (events.push(event), record(event)) });
          return work(uow);
        }).then((result) => {
          history.push(...entries);
          outbox.push(...events);
          return result;
        });
      },
      authority: { lockAndConfirm: async () => {} },
      users: { getDisplayNames, getUserContexts, listActiveUsers },
      jobs: { getJobContext, getJobContexts },
      reviews: reviewRepository,
      issues: issueRepository,
      corrections: itemCorrectionRepository,
      submissions: submissionRepository,
      closing: closureRepository,
      closure: port,
    } as unknown as Parameters<typeof createReviewReads>[0];
    const reads = createReviewReads(shared);
    const closure = createClosure({ ...shared, reads } as unknown as Parameters<typeof createClosure>[0]);
    return (w: World, input: Partial<ClosingInput> = {}, who: Person = w.ceo) =>
      closure.confirm(
        createExecutionContext({
          companyId: toCompanyId(w.companyId),
          actor: { kind: "user", userId: who.userId, role: who.role },
        }),
        w.jobId,
        { notes: undefined, acknowledged: [], ...input },
      );
  }
  const of = (w: World) => history.filter((entry) => entry.jobId === w.jobId);
  const everything = async (w: World) => [
    await state(w),
    of(w),
    outbox.filter((event) => event.jobId === w.jobId),
  ];

  it("commits the blocked attempt with what waits of each kind", async () => {
    const w = await world();
    await hours(w, 5);
    await completeJob(w.jobId);
    await expense(w);
    await expense(w);
    await issue(w, "critical");
    const before = of(w).length;
    expect((await useCase()(w)).outcome).toBe("blocked");
    expect(of(w).slice(before).map((entry) => [entry.entryType, entry.newValue])).toEqual([
      ["job_closure_blocked", { timesheet: 1, report: 0, expense: 2 }],
    ]);
  });

  it("writes nothing for a refusal, and the notes, the items and one event for a closing", async () => {
    const w = await completed4closing();
    const confirm = useCase();
    const serious = await issue(w, "critical");
    const untouched = await everything(w);
    await expect(confirm(w)).rejects.toMatchObject({ code: "ISSUE_UNACKNOWLEDGED" });
    expect(await everything(w)).toEqual(untouched);
    await owner("UPDATE review.issue_logs SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2 WHERE issue_id = $1", [
      serious,
      w.ceo.userId,
    ]);
    const open = await everything(w);
    await expect(confirm(w)).rejects.toMatchObject({ code: "UNFINISHED_ITEMS" });
    expect(await everything(w)).toEqual(open);

    const items = [{ kind: "issue" as const, id: serious }];
    // An id in the other case names the same item. A name of something that is not there is neither
    // recorded nor refused.
    const sent = [{ kind: "issue" as const, id: serious.toUpperCase() }, { kind: "deliverable" as const, id: randomUUID() }];
    expect(await confirm(w, { notes: "  All seen.\nDone.  ", acknowledged: sent })).toEqual({ outcome: "closed" });
    expect(of(w).map((entry) => [entry.entryType, entry.newValue])).toEqual([
      ["job_closed", { status: "closed", acknowledged: items, acknowledgedTotal: 1 }],
    ]);
    expect(outbox.filter((event) => event.jobId === w.jobId).map((event) => event.eventType)).toEqual(["JobClosed"]);
    const [job] = await owner("SELECT closure_notes FROM operational.jobs WHERE job_id = $1", [w.jobId]);
    expect(job).toEqual({ closure_notes: "All seen.\nDone." });

    const after = await everything(w);
    expect(await confirm(w, { notes: "Again.", acknowledged: sent })).toEqual({ outcome: "closed" });
    expect(await everything(w)).toEqual(after);
  });

  it("writes job_closed once when two CEOs close at the same instant", async () => {
    const w = await completed4closing();
    const second = await user(w.companyId, "ceo");
    const confirm = useCase();
    const code = (work: Promise<{ outcome: string }>) =>
      work.then((done) => done.outcome, (error: { code?: string }) => error.code ?? "?");
    expect(await behindTheJob(w.jobId, [() => code(confirm(w)), () => code(confirm(w, {}, second))])).toEqual([
      "closed",
      "JOB_NOT_OPEN",
    ]);
    expect(of(w).map((entry) => entry.entryType)).toEqual(["job_closed"]);
    expect(outbox.filter((event) => event.jobId === w.jobId)).toHaveLength(1);
  });
});
