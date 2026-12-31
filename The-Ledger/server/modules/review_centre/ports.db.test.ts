import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createApiApp,
  createLogger,
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  type AuthKeys,
  type TestPools,
} from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { tenantModule } from "../tenant";
import { createPendingSubmissionsProvider } from "./dependencies";
import { noCatalogue } from "./catalogue-fixture.test";
import { createReviewCentreModule } from "./index";

/** The rate in any form it is written (7391.17, 7391.1700, 7391, 739117 in minor units), never a part of an id or of a time. */
const RATE_MARK = /(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/;

// Part 4.1 against the real database and through real HTTP: what every way of ending a shift writes
// (UC4-01), that a failure leaves the shift open, and the three answers Operational asks for (§4.8).

/** A rate nothing else holds, so that a search of answers and logs for it means something. */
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

const timesheets = (shiftId: string) =>
  owner(
    `SELECT h.submission_id, h.submission_type, h.status, h.submitter_id, h.requires_ceo, h.offline_queued, h.device_id,
            h.captured_at, t.worker_id, t.worked_seconds, t.break_minutes, t.notes, t.pm_closed, t.pm_closed_by,
            t.pm_close_reason, t.recorded_by, t.held_shift_id, t.starts_before_assignment, t.ends_after_removal,
            t.ends_after_completion, p.rate, p.rate_currency, p.rate_source, p.rate_set_by, p.billable_seconds,
            p.gross_value, p.billable_adjustment_reason
       FROM review.submissions h
       JOIN review.timesheet_submissions t USING (company_id, submission_id)
       JOIN review.timesheet_pricing p USING (company_id, submission_id)
      WHERE h.shift_id = $1 ORDER BY h.submitted_at`,
    [shiftId],
  );

/** The times, assignment and job of a timesheet as stored, and as its shift and assignment have them. */
async function copied(shiftId: string) {
  const [stored] = await owner(
    `SELECT h.job_id, t.assignment_id, t.started_at, t.ended_at, t.start_received_at, t.end_received_at, t.removed_at
       FROM review.submissions h JOIN review.timesheet_submissions t USING (company_id, submission_id)
      WHERE h.shift_id = $1`,
    [shiftId],
  );
  const [source] = await owner(
    `SELECT s.job_id, s.assignment_id, s.started_at, s.ended_at, s.start_received_at, s.end_received_at, a.removed_at
       FROM operational.shifts s JOIN operational.job_assignments a USING (company_id, assignment_id)
      WHERE s.shift_id = $1`,
    [shiftId],
  );
  return { stored: stored!, source: source! };
}

/**
 * What a shift end leaves in the module's and Operational's tables, for one company. The audit entries
 * and events cannot be read by a module's test: use-cases.test.ts has what is written of them.
 */
async function written(companyId: string) {
  const of = async (text: string) => (await owner<{ line: string }>(text, [companyId])).map((row) => row.line);
  return {
    shifts: await of("SELECT status AS line FROM operational.shifts WHERE company_id = $1"),
    submissions: await of("SELECT submission_type AS line FROM review.submissions WHERE company_id = $1"),
  };
}

describe("every way of ending a shift", () => {
  it("writes one pending timesheet with its price", async () => {
    const w = await world();
    const byWorker = randomUUID();
    await ok(w.worker, "/workers/me/shifts", { shiftId: byWorker, jobId: w.jobId, startedAt: ago(6), offlineQueued: false });
    await ok(
      w.worker,
      `/workers/me/shifts/${byWorker}/end`,
      { endedAt: ago(5), breakMinutes: 15, offlineQueued: true, notes: "Gate\nlines", deviceId: "phone" },
      200,
    );
    const whole = completed(w, { startedAt: ago(5), endedAt: ago(4) });
    await ok(w.worker, "/workers/me/shifts", whole);
    const typed = randomUUID();
    await ok(w.pm, `/jobs/${w.jobId}/shifts`, {
      shiftId: typed, workerId: w.worker.userId, startedAt: ago(4), endedAt: ago(3), breakMinutes: 0, reason: "Flat",
    });
    const open = randomUUID();
    await ok(w.worker, "/workers/me/shifts", { shiftId: open, jobId: w.jobId, startedAt: ago(2), offlineQueued: false });
    await ok(w.pm, `/jobs/${w.jobId}/shifts/${open}/close`, { endedAt: ago(1), breakMinutes: 0, reason: "Left" }, 200);
    // Started, and then sent again whole: the completed record ends the open shift.
    const ended = randomUUID();
    const begun = { shiftId: ended, jobId: w.jobId, startedAt: ago(1), offlineQueued: false };
    await ok(w.worker, "/workers/me/shifts", begun);
    await ok(w.worker, "/workers/me/shifts", { ...begun, endedAt: ago(0.5), breakMinutes: 0 }, 200);

    for (const [shiftId, expected] of [
      [byWorker, { worked_seconds: "2700", break_minutes: 15, notes: "Gate\nlines", recorded_by: w.worker.userId,
        offline_queued: true, device_id: "phone", gross_value: "5543.38" }],
      [whole.shiftId, { worked_seconds: "3600", recorded_by: w.worker.userId, gross_value: RATE }],
      [typed, { worked_seconds: "3600", recorded_by: w.pm.userId, gross_value: RATE }],
      [open, { worked_seconds: "3600", pm_closed: true, pm_closed_by: w.pm.userId, pm_close_reason: "Left" }],
      [ended, { worked_seconds: "1800", recorded_by: w.worker.userId, pm_closed: false }],
    ] as const) {
      const { stored, source } = await copied(shiftId);
      expect(stored).toEqual(source);
      const rows = await timesheets(shiftId);
      expect(rows).toEqual([
        expect.objectContaining({
          submission_type: "timesheet", status: "pending_review", submitter_id: w.worker.userId,
          worker_id: w.worker.userId, requires_ceo: false, captured_at: null, held_shift_id: null,
          rate: RATE, rate_currency: "GBP", rate_source: "worker_profile", rate_set_by: w.ceo.userId,
          billable_seconds: (expected as unknown as { worked_seconds: string }).worked_seconds, billable_adjustment_reason: null,
          ...expected,
        }),
      ]);
    }
  });

  it("keeps the device's facts on the header, and rounds a part second up", async () => {
    const w = await world();
    const start = NOW - 3_600_000;
    for (const [milliseconds, seconds] of [[1, "1"], [30_000, "30"], [90_500, "91"]] as const) {
      const sent = completed(w, {
        startedAt: new Date(start).toISOString(), endedAt: new Date(start + milliseconds).toISOString(),
        offlineQueued: true, deviceId: "phone",
      });
      await ok(w.worker, "/workers/me/shifts", sent);
      expect(await timesheets(sent.shiftId)).toEqual([
        expect.objectContaining({ worked_seconds: seconds, offline_queued: true, device_id: "phone" }),
      ]);
    }
    // One second left after the break.
    const sent = completed(w, {
      startedAt: new Date(start).toISOString(), endedAt: new Date(start + 61_000).toISOString(), breakMinutes: 1,
    });
    await ok(w.worker, "/workers/me/shifts", sent);
    expect(await timesheets(sent.shiftId)).toEqual([expect.objectContaining({ worked_seconds: "1" })]);
  });

  it("stores the flags of the moment, and refuses nothing for them", async () => {
    const w = await world();
    const flags = async (shiftId: string) => {
      const [row] = await timesheets(shiftId);
      return [row!.starts_before_assignment, row!.ends_after_removal, row!.ends_after_completion];
    };
    const early = completed(w);
    await ok(w.worker, "/workers/me/shifts", early);
    expect(await flags(early.shiftId)).toEqual([true, false, false]);

    // Started after the assignment, so only now.
    const now = completed(w, { startedAt: new Date().toISOString(), endedAt: new Date(Date.now() + 1000).toISOString() });
    await ok(w.worker, "/workers/me/shifts", now);
    expect(await flags(now.shiftId)).toEqual([false, false, false]);
    await owner("UPDATE operational.jobs SET status = 'pending_closure', completed_at = now() - interval '90 minutes' WHERE job_id = $1", [
      w.jobId,
    ]);
    const late = completed(w, { workerId: w.worker.userId, reason: "Flat", startedAt: ago(5), endedAt: ago(4) });
    // Both started before the completion, as a record into a completed job must.
    const after = { ...late, shiftId: randomUUID(), startedAt: ago(2), endedAt: ago(1) };
    for (const { jobId, offlineQueued: _unused, ...entry } of [late, after]) await ok(w.pm, `/jobs/${jobId}/shifts`, entry);
    expect([await flags(late.shiftId), await flags(after.shiftId)]).toEqual([
      [true, false, false],
      [true, false, true],
    ]);
  });

  it("flags hours that end after the worker was removed", async () => {
    const w = await world();
    const [row] = await owner<{ assignment_id: string }>(
      "SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1",
      [w.jobId],
    );
    const startedAt = new Date().toISOString();
    await ok(w.worker, "/workers/me/shifts", completed(w));
    await ok(w.pm, `/jobs/${w.jobId}/assignments/${row!.assignment_id}/remove`, {}, 200);
    // Started while still assigned, and ended after the removal.
    const after = completed(w, { startedAt, endedAt: new Date(Date.now() + 1000).toISOString() });
    await ok(w.worker, "/workers/me/shifts", after);
    expect(await timesheets(after.shiftId)).toEqual([expect.objectContaining({ ends_after_removal: true })]);
    const { stored, source } = await copied(after.shiftId);
    expect(source.removed_at).toBeInstanceOf(Date);
    expect(stored).toEqual(source);
  });

  it("prices a shift by the special rate of its job, with its source and setter", async () => {
    const w = await world();
    // Another than who set the worker's own rate, so that the two setters differ.
    const second = await user(w.companyId, "ceo");
    const [row] = await owner<{ assignment_id: string }>(
      "SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1",
      [w.jobId],
    );
    await ok(second, `/jobs/${w.jobId}/assignments/${row!.assignment_id}/rate`, { rate: "9.50" }, 200);
    const sent = completed(w, { startedAt: new Date().toISOString(), endedAt: new Date(Date.now() + 1000).toISOString() });
    await ok(w.worker, "/workers/me/shifts", sent);
    expect(await timesheets(sent.shiftId)).toEqual([
      expect.objectContaining({ rate: "9.50", rate_source: "job_assignment_override", rate_set_by: second.userId }),
    ]);
  });

  it("freezes the rate of the moment", async () => {
    const w = await world();
    const sent = completed(w);
    await ok(w.worker, "/workers/me/shifts", sent);
    await ok(w.ceo, `/workers/${w.worker.userId}/rate`, { rate: "9" }, 200);
    // Sent again after the change, and a later shift that does take the new rate.
    await ok(w.worker, "/workers/me/shifts", sent, 200);
    const later = completed(w, { startedAt: new Date().toISOString(), endedAt: new Date(Date.now() + 1000).toISOString() });
    await ok(w.worker, "/workers/me/shifts", later);
    expect(await timesheets(later.shiftId)).toEqual([expect.objectContaining({ rate: "9.00" })]);
    expect(await timesheets(sent.shiftId)).toEqual([expect.objectContaining({ rate: RATE, gross_value: RATE })]);
  });
});

describe("a shift end whose timesheet cannot be written", () => {
  /** A constraint planted by the owner for as long as `work` runs. */
  async function planted(table: string, constraint: string, work: () => Promise<void>) {
    await owner(`ALTER TABLE ${table} ADD CONSTRAINT zz_planted ${constraint}`);
    try {
      await work();
    } finally {
      await owner(`ALTER TABLE ${table} DROP CONSTRAINT zz_planted`);
    }
  }

  const FAILURES = [
    ["the price", "review.timesheet_pricing", `CHECK (rate <> ${RATE}) NOT VALID`],
    // Met at commit, after the use case has returned: a key nothing satisfies, deferred.
    ["the commit", "review.timesheet_pricing",
      "FOREIGN KEY (company_id, rate_set_by) REFERENCES review.rejections (company_id, submission_id) DEFERRABLE INITIALLY DEFERRED NOT VALID"],
  ] as const;

  it.each(FAILURES)("is a 500 when %s fails, the shift stays open, and the retry stores the hours once", async (_name, table, constraint) => {
    const w = await world();
    const shiftId = randomUUID();
    await ok(w.worker, "/workers/me/shifts", { shiftId, jobId: w.jobId, startedAt: ago(3), offlineQueued: false });
    const before = await written(w.companyId);
    const end = { endedAt: ago(2), breakMinutes: 0, offlineQueued: false };
    const close = { endedAt: ago(2), breakMinutes: 0, reason: "Left" };
    const whole = completed(w, { startedAt: ago(8), endedAt: ago(7) });
    const { offlineQueued: _unused, jobId: _job, ...hand } = completed(w, {
      workerId: w.worker.userId, reason: "Flat", startedAt: ago(6), endedAt: ago(5),
    });
    logged.length = 0;
    await planted(table, constraint, async () => {
      for (const [who, path, body] of [
        [w.worker, `/workers/me/shifts/${shiftId}/end`, end],
        [w.pm, `/jobs/${w.jobId}/shifts/${shiftId}/close`, close],
        [w.pm, `/jobs/${w.jobId}/shifts`, hand],
      ] as const) {
        const res = await call(who, "post", path, body);
        expect([path, res.status, res.body.error.code]).toEqual([path, 500, "INTERNAL_ERROR"]);
        expect(JSON.stringify(res.body)).not.toMatch(RATE_MARK);
      }
      expect(await written(w.companyId)).toEqual(before);
    });
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("")).not.toMatch(RATE_MARK);

    await ok(w.worker, `/workers/me/shifts/${shiftId}/end`, end, 200);
    await ok(w.worker, `/workers/me/shifts/${shiftId}/end`, end, 200);
    expect(await timesheets(shiftId)).toHaveLength(1);
    // A completed record has no open shift to hold.
    await planted(table, constraint, async () => {
      const res = await call(w.worker, "post", "/workers/me/shifts", whole);
      expect(res.status).toBe(500);
      expect(await owner("SELECT 1 FROM operational.shifts WHERE shift_id = $1", [whole.shiftId])).toEqual([]);
    });
    await ok(w.worker, "/workers/me/shifts", whole);
    expect(await timesheets(whole.shiftId)).toHaveLength(1);
  });
});

describe("late hours, until approvals exist", () => {
  it("answer 503 and write nothing; the record stays held and can be declined", async () => {
    const w = await world();
    for (const change of ["status = 'active'", "status = 'pending_closure', completed_at = now()",
      "status = 'closed', closed_at = now(), closed_by = assigned_pm_id"]) {
      await owner(`UPDATE operational.jobs SET ${change}, updated_at = now() WHERE job_id = $1`, [w.jobId]);
    }
    const sent = completed(w);
    await ok(w.worker, "/workers/me/shifts", sent);
    const before = await written(w.companyId);
    const res = await call(w.ceo, "post", `/held-hours/${sent.shiftId}/accept`, { reason: "Checked" });
    expect([res.status, res.body.error.code]).toEqual([503, "APPROVAL_UNAVAILABLE"]);
    expect(await written(w.companyId)).toEqual(before);
    expect((await call(w.ceo, "get", `/held-hours/${sent.shiftId}`)).body.data.status).toBe("held");
    await ok(w.ceo, `/held-hours/${sent.shiftId}/decline`, { reason: "No" }, 200);
  });
});

describe("what Operational asks before a job is cancelled", () => {
  const port = createPendingSubmissionsProvider();
  const ask = <T>(w: World, work: Parameters<typeof runner.run<T>>[2]) =>
    runner.run("review_centre", createSystemContext(w.companyId, "review-ports-test"), work);
  let runner: ReturnType<typeof createUnitOfWorkRunner>;
  beforeAll(() => {
    runner = createUnitOfWorkRunner({ pool: pools.app });
  });

  /** A header as the owner, with its own row: an expense, or a report of a shift. */
  async function header(w: World, change: Record<string, unknown>) {
    const id = randomUUID();
    const row = {
      company_id: w.companyId, submission_id: id, submission_type: "expense", job_id: w.jobId,
      submitter_id: w.worker.userId, requires_ceo: false, ...change,
    };
    const columns = Object.keys(row);
    await pools.owner.inTransaction(async (client) => {
      await client.query(
        `INSERT INTO review.submissions (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
      await client.query(
        row.submission_type === "report"
          ? "INSERT INTO review.report_submissions (company_id, submission_id, work_summary) VALUES ($1, $2, 'Rewired')"
          : `INSERT INTO review.expense_submissions (company_id, submission_id, amount, category, date_incurred, description)
             VALUES ($1, $2, '12.50', 'travel', '2026-03-02', 'Bus')`,
        [w.companyId, id],
      );
    });
    return id;
  }

  const reject = async (w: World, id: string) => {
    await owner(
      `WITH reason AS (
         INSERT INTO review.rejections (company_id, submission_id, reason) VALUES ($1, $2, 'The times are wrong'))
       UPDATE review.submissions SET status = 'rejected', decided_at = now(), decided_by = $3
        WHERE company_id = $1 AND submission_id = $2`,
      [w.companyId, id, w.pm.userId],
    );
  };
  const withdraw = (id: string) =>
    owner("UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = now() WHERE submission_id = $1", [id]);
  /** Opened, and then approved, as the database asks. */
  const approve = async (w: World, id: string) => {
    await owner("UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1", [id, w.pm.userId]);
    await owner(
      "UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1",
      [id, w.pm.userId],
    );
  };

  /** A shift ended through the real routes, and its timesheet. */
  async function ended(w: World, hoursAgo: number) {
    const sent = completed(w, { startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1) });
    await ok(w.worker, "/workers/me/shifts", sent);
    const [row] = await timesheets(sent.shiftId);
    return { shiftId: sent.shiftId, id: row!.submission_id as string };
  }

  it("counts what waits, and lists what closing would lose, oldest first", async () => {
    const w = await world();
    const elsewhere = await w.job();
    const other = await world();
    await ended(other, 3);

    // A waiting report replaces a withdrawn one too.
    const waiting = (await ended(w, 20)).shiftId;
    await withdraw(await header(w, { submission_type: "report", shift_id: waiting }));
    await header(w, { submission_type: "report", shift_id: waiting });
    const rejectedHours = await ended(w, 18);
    await reject(w, rejectedHours.id);
    const withdrawnHours = await ended(w, 16);
    await withdraw(withdrawnHours.id);
    // A live report does not replace withdrawn hours: the live row is of the same type.
    const otherType = await ended(w, 14);
    await withdraw(otherType.id);
    await header(w, { submission_type: "report", shift_id: otherType.shiftId });
    // A withdrawn and a rejected report whose shift has a live report are no loss.
    const reported = (await ended(w, 12)).shiftId;
    await withdraw(await header(w, { submission_type: "report", shift_id: reported }));
    const rejectedFirst = await header(w, { submission_type: "report", shift_id: reported });
    await reject(w, rejectedFirst);
    // The approved report that replaces them: no longer waiting, and no loss.
    await approve(w, await header(w, { submission_type: "report", shift_id: reported }));
    const lostReport = await header(w, { submission_type: "report", shift_id: rejectedHours.shiftId });
    await reject(w, lostReport);

    // Approved: a plain expense, and the correction of a rejected one.
    await approve(w, await header(w, {}));
    const correctedAndApproved = await header(w, {});
    await reject(w, correctedAndApproved);
    await approve(w, await header(w, { rejected_submission_ref: correctedAndApproved }));

    const uncorrected = await header(w, {});
    await reject(w, uncorrected);
    const corrected = await header(w, {});
    await reject(w, corrected);
    // Its correction is on another job, where it waits.
    await header(w, { rejected_submission_ref: corrected, job_id: elsewhere });
    const correctionRejected = await header(w, {});
    await reject(w, correctionRejected);
    const second = await header(w, { rejected_submission_ref: correctionRejected });
    await reject(w, second);
    const correctionWithdrawn = await header(w, {});
    await reject(w, correctionWithdrawn);
    const gone = await header(w, { rejected_submission_ref: correctionWithdrawn });
    await withdraw(gone);
    const withdrawnExpense = await header(w, {});
    await withdraw(withdrawnExpense);

    const counts = await ask(w, (uow) => port.countForJob(uow, w.jobId));
    // The timesheets of the first and the reported shift; the two reports that wait.
    expect(counts).toEqual({ timesheet: 2, report: 2, expense: 0 });
    const losses = await ask(w, (uow) => port.lossesForJob(uow, w.jobId));
    expect(losses).toEqual(
      [
        [rejectedHours.id, "timesheet"], [withdrawnHours.id, "timesheet"], [otherType.id, "timesheet"],
        [lostReport, "report"], [uncorrected, "expense"],
        [second, "expense"], [correctionWithdrawn, "expense"], [gone, "expense"], [withdrawnExpense, "expense"],
      ].map(([submissionId, type]) => ({ submissionId, type })),
    );
    expect(await ask(w, (uow) => port.countForJob(uow, elsewhere))).toEqual({ timesheet: 0, report: 0, expense: 1 });
    expect(await ask(w, (uow) => port.lossesForJob(uow, elsewhere))).toEqual([]);
    expect(await ask(other, (uow) => port.lossesForJob(uow, w.jobId))).toEqual([]);
  });

  it("answers Operational's cancellation through the real chain", async () => {
    const w = await world();
    const shift = await ended(w, 3);
    const cancel = () => call(w.ceo, "post", `/jobs/${w.jobId}/cancel`, { reason: "No longer wanted" });
    const waiting = await cancel();
    expect([waiting.status, waiting.body.error.code]).toEqual([422, "PENDING_SUBMISSIONS"]);
    await reject(w, shift.id);
    const issueId = randomUUID();
    await owner(
      `INSERT INTO review.issue_logs
         (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description)
       SELECT company_id, $2, job_id, site_id, $3, 'safety_hazard', 'safety', 'Gas', 'A smell of gas'
         FROM operational.jobs WHERE job_id = $1`,
      [w.jobId, issueId, w.worker.userId],
    );
    const serious = await cancel();
    expect([serious.status, serious.body.error.code, serious.body.error.details]).toEqual([
      422, "ISSUE_UNACKNOWLEDGED", { issueIds: [issueId] },
    ]);
    await owner(
      `UPDATE review.issue_logs SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2
        WHERE issue_id = $1`,
      [issueId, w.pm.userId],
    );
    const losing = await cancel();
    expect([losing.status, losing.body.error.code, losing.body.error.details]).toEqual([
      409, "UNRESOLVED_LOSSES", { losses: [{ submissionId: shift.id, type: "timesheet" }] },
    ]);
  });

  it("provides the two ports, the shift end's using the two that a late acceptance calls", () => {
    expect(
      createReviewCentreModule().providesPorts!.map((b) => [b.token.name, (b.uses ?? []).map((token) => token.name)]),
    ).toEqual([
      ["operational.shiftEnded", ["platform.userAuthority", "review_centre.approvalEffects"]],
      ["operational.pendingSubmissions", []],
    ]);
  });
});
