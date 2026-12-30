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
  seedCompanies,
  signPlatformToken,
  type AuthKeys,
  type TestPools,
} from "../../platform/testing/index";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { tenantModule } from "../tenant";
import { noCatalogue } from "./catalogue-fixture.test";
import { createReviewCentreModule } from "./index";

// Q4-09 and Q4-10 against the real database and through real HTTP (§4.14, §5.5, §6.3).

/** A rate nothing else holds, so that a search of answers for it means something. */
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
      // Every request looks the company up: a count then does not turn on how long the test has run.
      TENANT_STATUS_CACHE_MS: "0",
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
async function hours(w: World, hoursAgo: number, change: Record<string, unknown> = {}) {
  const sent = completed(w, { startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1), ...change });
  await ok(w.worker, "/workers/me/shifts", sent);
  const [row] = await owner<{ submission_id: string }>(
    "SELECT submission_id FROM review.submissions WHERE shift_id = $1 AND submission_type = 'timesheet'",
    [sent.shiftId],
  );
  return row!.submission_id;
}

/** A header and its expense as the owner, in one transaction as the database asks. */
async function expense(
  w: World,
  change: { readonly header?: Record<string, unknown>; readonly content?: Record<string, unknown> } = {},
) {
  const id = randomUUID();
  const header = {
    company_id: w.companyId, submission_id: id, submission_type: "expense", job_id: w.jobId,
    submitter_id: w.worker.userId, requires_ceo: false, ...change.header,
  };
  const content = {
    company_id: w.companyId, submission_id: id, amount: "12.50", category: "travel", date_incurred: "2026-03-02",
    description: "Bus", ...change.content,
  };
  await pools.owner.inTransaction(async (client) => {
    for (const [table, row] of [["submissions", header], ["expense_submissions", content]] as const) {
      const columns = Object.keys(row);
      await client.query(
        `INSERT INTO review.${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
    }
  });
  return id;
}

const get = async (who: Person, path: string) => {
  const res = await call(who, "get", `/review-centre${path}`);
  return { status: res.status, body: res.body, data: res.body.data, code: res.body.error?.code as string | undefined };
};
const post = async (who: Person, path: string, body?: object) => {
  const res = await call(who, "post", `/review-centre${path}`, body);
  return { status: res.status, data: res.body.data, code: res.body.error?.code as string | undefined };
};
const ids = (rows: readonly { submissionId: string }[]) => rows.map((row) => row.submissionId);
const REASON = "The times are wrong.";

/** The job finished as the owner, a status at a time: what closing checks is not this module's. */
async function close(jobId: string) {
  for (const change of [
    "status = 'active'",
    "status = 'pending_closure', completed_at = now()",
    "status = 'closed', closed_at = now(), closed_by = created_by",
  ]) {
    await owner(`UPDATE operational.jobs SET ${change}, updated_at = now() WHERE job_id = $1`, [jobId]);
  }
}
const manage = (jobId: string, userId: string) =>
  owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [jobId, userId]);

type Advice = { submissionId: string; band: string; reasons: string[]; checks: string[] };
const advice = (rows: readonly Advice[]) => rows.map((row) => [row.submissionId, row.band, row.reasons, row.checks]);

/** What was sent while one read ran, without the session the test itself makes. */
async function sentBy(who: Person, path: string) {
  const sent = await statementsDuring(pools.owner, async () => expect((await get(who, path)).status).toBe(200));
  return sent.filter((statement) => !statement.text.includes("identity.sessions ("));
}
const writes = /^\s*(insert|update|delete|truncate)\b/i;

/** The statements of one read, none of them a write. */
async function readSends(who: Person, path: string) {
  const sent = await sentBy(who, path);
  expect(sent.filter((statement) => writes.test(statement.text))).toEqual([]);
  return sent.length;
}

/** A report of the shift a timesheet is of, as the owner. */
async function reportFor(w: World, timesheetId: string, declaresPhoto = false) {
  const id = randomUUID();
  await pools.owner.inTransaction(async (client) => {
    await client.query(
      `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id,
                                       requires_ceo)
       SELECT company_id, $2, 'report', job_id, submitter_id, shift_id, false
         FROM review.submissions WHERE submission_id = $1`,
      [timesheetId, id],
    );
    await client.query(
      "INSERT INTO review.report_submissions (company_id, submission_id, work_summary) VALUES ($1, $2, 'Rewired')",
      [w.companyId, id],
    );
    if (!declaresPhoto) return;
    await client.query(
      `INSERT INTO review.files (company_id, file_id, submission_id, purpose, position, content_type, byte_size,
                                 uploaded_by)
       VALUES ($1, $2, $3, 'report_photo', 1, 'image/jpeg', 10, $4)`,
      [w.companyId, randomUUID(), id, w.worker.userId],
    );
  });
  return id;
}

describe("advisory priorities (Q4-09)", () => {
  it("advises on the queue's rows in the queue's order, by the facts of the whole page", async () => {
    const w = await world();
    const secondJob = await w.job();
    // Two shifts of one worker at the same time, on two jobs.
    const first = await hours(w, 20);
    const second = await hours(w, 20, { jobId: secondJob });
    const alone = await hours(w, 6);
    const old = await expense(w, {
      header: { submitted_at: ago(24 * 6) },
      content: { date_incurred: "2026-03-10" },
    });
    const waiting = await expense(w, {
      header: { submitted_at: ago(24 * 3) },
      content: { date_incurred: "2026-03-11" },
    });
    const bare = await expense(w, { content: { amount: "87.65", date_incurred: "2026-03-12" } });
    const twins = [
      await expense(w, { content: { date_incurred: "2026-03-13" } }),
      await expense(w, { content: { date_incurred: "2026-03-13" } }),
    ];

    const res = await get(w.ceo, "/advisory/priorities");
    expect([res.status, res.body.advisory]).toEqual([200, true]);
    expect(advice(res.data)).toEqual([
      [old, "high", ["waiting_over_5_days"], []],
      [waiting, "medium", ["waiting_over_2_days"], []],
      [first, "high", ["overlap"], ["hours"]],
      [second, "high", ["overlap"], ["hours"]],
      [alone, "low", [], []],
      [bare, "high", ["receipt_missing"], ["receipt"]],
      [twins[0], "low", [], ["related_expenses"]],
      [twins[1], "low", [], ["related_expenses"]],
    ]);
    expect(ids(res.data)).toEqual(ids((await get(w.ceo, "/queue")).data));
    expect(Object.keys(res.data[0]).sort()).toEqual([
      "arrivedLate", "band", "canDecide", "checks", "enteredFor", "isCorrection", "isDirect", "job", "opened", "reasons",
      "requiresCeo", "status", "submissionId", "submittedAt", "submitter", "type",
    ]);
    const body = JSON.stringify(res.body);
    // Amounts no time of day can spell: their whole part is above 59.
    for (const amount of [RATE, "87.65"]) expect(body).not.toContain(amount);

    // The manager is advised the same on their own jobs, and pages as the queue does.
    const walked: Advice[] = [];
    let cursor: string | null = null;
    do {
      const at: string = cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`;
      const page = await get(w.pm, `/advisory/priorities?limit=3${at}`);
      walked.push(...page.data);
      cursor = page.body.pagination.nextCursor;
    } while (cursor !== null && walked.length < 20);
    expect(advice(walked)).toEqual(advice(res.data));

    const otherPm = await user(w.companyId, "pm");
    expect((await get(otherPm, "/advisory/priorities")).data).toEqual([]);
    await manage(secondJob, otherPm.userId);
    // The overlap with another manager's job is still flagged.
    expect(advice((await get(otherPm, "/advisory/priorities")).data)).toEqual([
      [second, "high", ["overlap"], ["hours"]],
    ]);
  });

  it("flags each of the timesheets that share a time, however they overlap", async () => {
    const w = await world();
    // Three over one another, each on another job.
    const together = [
      await hours(w, 20),
      await hours(w, 20, { jobId: await w.job() }),
      await hours(w, 20, { jobId: await w.job() }),
    ];
    // A long one over two that do not touch each other.
    const long = await hours(w, 40, { endedAt: ago(34) });
    const early = await hours(w, 39, { jobId: await w.job() });
    const later = await hours(w, 36, { jobId: await w.job() });

    const { data } = await get(w.ceo, "/advisory/priorities");
    expect(advice(data)).toEqual(
      [...together, long, early, later].map((id) => [id, "high", ["overlap"], ["hours"]]),
    );
  });

  it("finds corrected hours, a cost the CEO rejected and a missing photo, and filters as the queue does", async () => {
    const w = await world();
    const reject = async (path: string) =>
      expect((await post(w.ceo, `${path}/reject`, { reason: REASON })).status).toBe(200);
    const first = await hours(w, 8);
    await reject(`/timesheets/${first}`);
    const [shift] = await owner<{ shift_id: string }>("SELECT shift_id FROM review.submissions WHERE submission_id = $1", [
      first,
    ]);
    const corrected = randomUUID();
    await ok(w.worker, "/review-centre/me/timesheets", {
      submissionId: corrected, shiftId: shift!.shift_id, rejectedSubmissionRef: first, workedSeconds: 1800,
      breakMinutes: 0, offlineQueued: false,
    });
    const dear = await expense(w, {
      header: { requires_ceo: true },
      content: { amount: "600.00", date_incurred: "2026-03-20" },
    });
    await reject(`/expenses/${dear}`);
    const again = await expense(w, { content: { date_incurred: "2026-03-21" } });
    const report = await reportFor(w, await hours(w, 4, { jobId: await w.job() }), true);

    const rows = (await get(w.ceo, "/advisory/priorities")).data as Advice[];
    const of = (id: string | undefined) => advice(rows.filter((row) => row.submissionId === id))[0];
    expect(of(corrected)).toEqual([corrected, "high", ["hours_differ"], ["hours"]]);
    expect(of(again)).toEqual([again, "high", ["uncorrected_ceo_expense"], ["related_expenses"]]);
    expect(of(report)).toEqual([report, "low", [], ["photos"]]);
    expect(ids((await get(w.ceo, "/advisory/priorities?type=expense")).data)).toEqual([again]);
  });

  it("relates a manager's re-entry of a worker's cost to that worker's other costs", async () => {
    const w = await world();
    const refused = await expense(w, { content: { date_incurred: "2026-03-01" } });
    expect((await post(w.ceo, `/expenses/${refused}/reject`, { reason: REASON })).status).toBe(200);
    const other = await expense(w, { content: { date_incurred: "2026-03-15" } });
    const again = await expense(w, {
      header: { submitter_id: w.pm.userId, work_of: w.worker.userId, rejected_submission_ref: refused },
      content: { date_incurred: "2026-03-15" },
    });

    expect(advice((await get(w.ceo, "/advisory/priorities")).data)).toEqual(
      [other, again].map((id) => [id, "low", [], ["related_expenses"]]),
    );
  });

  it("refuses a worker, an unreal cursor time and an unknown query", async () => {
    const w = await world();
    for (const path of ["/advisory/priorities", "/advisory/analytics"]) {
      expect((await get(w.worker, path)).code).toBe("FORBIDDEN");
    }
    for (const at of ["x", "2026-02-30T10:00:00.000000Z", "0000-01-01T00:00:00.000000Z"]) {
      const cursor = Buffer.from(JSON.stringify({ at, id: randomUUID() })).toString("base64url");
      expect([at, (await get(w.ceo, `/advisory/priorities?cursor=${cursor}`)).status]).toEqual([at, 400]);
    }
    expect((await get(w.ceo, "/advisory/priorities?status=approved")).status).toBe(400);
    expect((await get(w.ceo, "/advisory/analytics?jobId=x")).status).toBe(400);
  });

  it("writes nothing and asks no more statements for more rows or more closed jobs", async () => {
    const w = await world();
    const count = () => readSends(w.pm, "/advisory/priorities?limit=100");
    // One row of each type: a type brings its own reads, and a row none.
    await reportFor(w, await hours(w, 4));
    await expense(w);
    const few = await count();
    for (let i = 0; i < 4; i += 1) {
      await reportFor(w, await hours(w, 30 + 2 * i, { jobId: await w.job() }));
      await expense(w, { header: { job_id: await w.job() } });
    }
    expect(await count()).toBe(few);
    const finished = async () => {
      const jobId = await w.job();
      await close(jobId);
      await expense(w, { header: { job_id: jobId, arrived_late: true } });
    };
    await finished();
    const withOne = await count();
    for (let i = 0; i < 4; i += 1) await finished();
    expect(await count()).toBe(withOne);
  });
});

/** A rejected cost decided some days ago, as the owner: no route decides in the past. */
const decidedDaysAgo = async (w: World, days: number, by: string) => {
  const id = await expense(w, { header: { submitted_at: ago(24 * days + 1) } });
  await pools.owner.inTransaction(async (client) => {
    await client.query("UPDATE review.submissions SET opened_at = $3, opened_by = $2 WHERE submission_id = $1", [
      id, by, ago(24 * days),
    ]);
    await client.query(
      "UPDATE review.submissions SET status = 'rejected', decided_by = $2, decided_at = $3 WHERE submission_id = $1",
      [id, by, ago(24 * days)],
    );
    await client.query("INSERT INTO review.rejections (company_id, submission_id, reason) VALUES ($1, $2, $3)", [
      w.companyId, id, REASON,
    ]);
  });
  return id;
};

describe("advisory analytics (Q4-10)", () => {
  const none = { approved: 0, rejected: 0 };

  it("counts a manager's own decisions on jobs they manage now, and every one for the CEO (G4-129)", async () => {
    const w = await world();
    const otherPm = await user(w.companyId, "pm");
    const [finished, passed] = [await w.job(), await w.job()];
    const reject = async (who: Person, id: string) =>
      expect((await post(who, `/expenses/${id}/reject`, { reason: REASON })).status).toBe(200);
    // Waiting 4 hours and 8 hours when decided.
    await reject(w.pm, await expense(w, { header: { submitted_at: ago(4) } }));
    await reject(w.pm, await expense(w, { header: { job_id: finished, submitted_at: ago(8) } }));
    await reject(w.pm, await expense(w, { header: { job_id: passed } }));
    // One long wait: the middle one of 4, 8 and 30 hours is not their average.
    await reject(w.pm, await expense(w, { header: { submitted_at: ago(30) } }));
    await reject(w.ceo, await expense(w));
    await decidedDaysAgo(w, 31, w.pm.userId);
    await hours(w, 6);
    await close(finished);
    await expense(w, { header: { job_id: finished, arrived_late: true } });
    await manage(passed, otherPm.userId);
    await close(passed);
    await expense(w, { header: { job_id: passed, arrived_late: true } });

    const mine = await get(w.pm, "/advisory/analytics");
    expect([mine.status, mine.body.advisory, mine.data.pending]).toEqual([
      200, true, { timesheet: 1, report: 0, expense: 1 },
    ]);
    expect(mine.data.decisions).toEqual({ timesheet: none, report: none, expense: { approved: 0, rejected: 3 } });
    expect(mine.data.medianHoursToDecision).toBeCloseTo(8, 0);

    // The one passed on: its late cost waits for the new manager, who decided nothing.
    const theirs = (await get(otherPm, "/advisory/analytics")).data;
    expect([theirs.pending.expense, theirs.decisions.expense, theirs.medianHoursToDecision]).toEqual([1, none, null]);

    const all = (await get(w.ceo, "/advisory/analytics")).data;
    expect(all.pending).toEqual({ timesheet: 1, report: 0, expense: 2 });
    expect(all.decisions.expense).toEqual({ approved: 0, rejected: 5 });
  });

  it("counts hours accepted late as approved and leaves them out of the median; a late cost stays in", async () => {
    const w = await world();
    /** Accepted as it was stored: approved a moment before it was sent. */
    const acceptedLate = async (hoursAgo: number) => {
      // The facts of a real timesheet under a new header, with the shift it was held as.
      const real = await hours(w, hoursAgo);
      const id = randomUUID();
      await owner("UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = now() WHERE submission_id = $1", [
        real,
      ]);
      await pools.owner.inTransaction(async (client) => {
        await client.query(
          `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id,
                                           requires_ceo)
           SELECT $1, $2, 'timesheet', job_id, submitter_id, shift_id, false
             FROM review.submissions WHERE submission_id = $3`,
          [w.companyId, id, real],
        );
        await client.query(
          `INSERT INTO review.timesheet_submissions
           SELECT (jsonb_populate_record(t, jsonb_build_object('submission_id', $2::text, 'held_shift_id', h.shift_id))).*
             FROM review.timesheet_submissions AS t, review.submissions AS h
            WHERE t.submission_id = $1 AND h.submission_id = $2::uuid`,
          [real, id],
        );
        await client.query(
          `INSERT INTO review.timesheet_pricing
           SELECT (jsonb_populate_record(p, jsonb_build_object('submission_id', $2::text))).*
             FROM review.timesheet_pricing AS p WHERE p.submission_id = $1`,
          [real, id],
        );
      });
      await owner(
        `UPDATE review.submissions SET status = 'approved', decided_by = $2,
                decided_at = submitted_at - interval '1 second' WHERE submission_id = $1`,
        [id, w.ceo.userId],
      );
    };
    await acceptedLate(30);
    await acceptedLate(20);
    await close(w.jobId);
    const read = async () => (await get(w.ceo, "/advisory/analytics")).data;
    const only = await read();
    expect([only.decisions.timesheet, only.medianHoursToDecision]).toEqual([{ approved: 2, rejected: 0 }, null]);

    // A direct cost approved as it was added, never opened, is left out too.
    const direct = randomUUID();
    await pools.owner.inTransaction(async (client) => {
      await client.query(
        `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id,
                                         requires_ceo, is_direct, arrived_late)
         VALUES ($1, $2, 'expense', $3, $4, true, true, true)`,
        [w.companyId, direct, w.jobId, w.ceo.userId],
      );
      await client.query(
        `INSERT INTO review.expense_submissions (company_id, submission_id, amount, category, date_incurred,
                                                 description, direct_reason)
         VALUES ($1, $2, '12.50', 'travel', '2026-03-02', 'Bus', 'Paid')`,
        [w.companyId, direct],
      );
      await client.query(
        `UPDATE review.submissions SET status = 'approved', decided_by = $2, decided_at = clock_timestamp()
          WHERE submission_id = $1`,
        [direct, w.ceo.userId],
      );
    });
    const added = await read();
    expect([added.decisions.expense.approved, added.medianHoursToDecision]).toEqual([1, null]);

    const cost = await expense(w, { header: { arrived_late: true, submitted_at: ago(3) } });
    expect((await post(w.ceo, `/expenses/${cost}/reject`, { reason: REASON })).status).toBe(200);
    expect((await read()).medianHoursToDecision).toBeCloseTo(3, 0);
  });

  it("writes nothing and asks no more statements for more decisions or more closed jobs", async () => {
    const w = await world();
    const finished = async () => {
      const jobId = await w.job();
      const id = await expense(w, { header: { job_id: jobId } });
      expect((await post(w.pm, `/expenses/${id}/reject`, { reason: REASON })).status).toBe(200);
      await close(jobId);
      await expense(w, { header: { job_id: jobId, arrived_late: true } });
    };
    const count = () => readSends(w.pm, "/advisory/analytics");
    await finished();
    const one = await count();
    for (let i = 0; i < 4; i += 1) await finished();
    expect(await count()).toBe(one);
  });
});
