import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import { sql, type SQL } from "drizzle-orm";
import supertest from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bind, type ModuleRegistration, type UnitOfWork } from "../../platform";
import { statementsDuring, type SentStatement } from "../../scripts/tenant-statement-spy";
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
} from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { approvalEffectsPort, createReviewCentreModule, type ApprovalEffects } from "../review_centre";
import { tenantModule } from "../tenant";
import { createFinancialNormalizationModule } from "./index";

// UC5-01 and 02 (§4.5): what approving hours and a cost makes, against the real database, through the
// real approval and the real port. The provider is the module's own, wrapped so that a test can watch
// it, repeat it or make it fail.

/** A rate nothing else holds: an hour of it must appear in no event, audit entry, log or error. */
const RATE = "7391.17";
const MARK = "7391";

/** What a test does around one submission's handler. */
type Plan = (run: (input?: object) => Promise<unknown>, uow: UnitOfWork, input: object) => Promise<unknown>;
const plans = new Map<string, Plan>();
const sent = new Map<string, SentStatement[]>();
let spiedPool: TestPools["app"];
const logged: string[] = [];

function watched(real: ApprovalEffects): ApprovalEffects {
  const around =
    (method: "timesheetApproved" | "expenseApproved") =>
    async (uow: UnitOfWork, input: never): Promise<never> => {
      const { submissionId } = input as { submissionId: string };
      const run = (other?: object) => real[method](uow, (other ?? input) as never);
      const plan = plans.get(submissionId);
      let answer: unknown;
      const statements = await statementsDuring(spiedPool, async () => {
        answer = plan === undefined ? await run() : await plan(run, uow, input);
      });
      sent.set(submissionId, [...(sent.get(submissionId) ?? []), ...statements]);
      return answer as never;
    };
  return {
    timesheetApproved: around("timesheetApproved"),
    expenseApproved: around("expenseApproved"),
    reportApproved: (uow, input) => real.reportApproved(uow, input),
  };
}

/** The module, with the provider watched; `missing` leaves one event type unregistered. */
function finance(missing?: string): ModuleRegistration {
  const real = createFinancialNormalizationModule();
  const [binding] = real.providesPorts!;
  return {
    ...real,
    producesEvents: real.producesEvents!.filter((registered) => registered.type !== missing),
    providesPorts: [bind(approvalEffectsPort, (deps) => watched(binding!.create(deps) as ApprovalEffects))],
  };
}

let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
/** As `app`, but the second event of a timesheet cannot be written. */
let broken: ReturnType<typeof createApiApp>;
let auth: AuthKeys;

beforeAll(async () => {
  pools = createTestPools();
  spiedPool = pools.app;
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
  const logger = createLogger({ service: "api", destination: { write: (line: string) => void logged.push(line) } });
  const build = (missing?: string) => {
    const registries = buildRegistries({
      modules: [
        createIdentityModule({ provideCeoReentry: true }),
        tenantModule,
        operationalModule,
        createReviewCentreModule({ requireApprovalEffects: true }),
        finance(missing),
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
    return createApiApp({ config, logger, db: pools.app, auth, registries });
  };
  app = build();
  broken = build("PayrollRecordContributed");
});
afterAll(async () => {
  await pools.end();
});
beforeEach(() => {
  plans.clear();
  logged.length = 0;
});

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };

async function owner<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}

async function call(who: Person, method: "get" | "post", path: string, body?: object, target = app) {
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
  const request = supertest(target)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
  return body === undefined ? request : request.send(body);
}

async function ok(who: Person, path: string, body: object) {
  const res = await call(who, "post", path, body);
  expect([path, res.status < 300, res.body.error]).toEqual([path, true, undefined]);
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

const NOW = Math.floor(Date.now() / 1000) * 1000;
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

/** A shift of one hour ended through the real routes, and its timesheet. */
async function hours(w: World, hoursAgo: number) {
  const shift = {
    shiftId: randomUUID(), jobId: w.jobId, startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1), breakMinutes: 0,
    offlineQueued: false,
  };
  await ok(w.worker, "/workers/me/shifts", shift);
  const [row] = await owner<{ submission_id: string }>(
    "SELECT submission_id FROM review.submissions WHERE shift_id = $1 AND submission_type = 'timesheet'",
    [shift.shiftId],
  );
  return row!.submission_id;
}

/** A waiting cost as the owner, with a receipt that has arrived, was only declared, or none. */
async function expense(
  w: World,
  change: {
    readonly header?: Record<string, unknown>;
    readonly content?: Record<string, unknown>;
    readonly receipt?: "arrived" | "declared";
  } = {},
) {
  const [id, fileId] = [randomUUID(), randomUUID()];
  const header = {
    company_id: w.companyId, submission_id: id, submission_type: "expense", job_id: w.jobId,
    submitter_id: w.worker.userId, requires_ceo: false, ...change.header,
  };
  const content = {
    company_id: w.companyId, submission_id: id, amount: "18.40", category: "travel", date_incurred: "2026-03-02",
    description: "Bus", billable_to_client: true, ...change.content,
  };
  await pools.owner.inTransaction(async (client) => {
    for (const [table, row] of [["submissions", header], ["expense_submissions", content]] as const) {
      const columns = Object.keys(row);
      await client.query(
        `INSERT INTO review.${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
    }
    if (change.receipt === undefined) return;
    await client.query(
      `INSERT INTO review.files (company_id, file_id, submission_id, purpose, position, content_type, byte_size,
                                 uploaded_by)
       VALUES ($1, $2, $3, 'receipt', 1, 'image/jpeg', 10, $4)`,
      [w.companyId, fileId, id, header.submitter_id],
    );
    if (change.receipt === "arrived") {
      await client.query("UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1", [
        fileId,
        `${w.companyId}/files/${randomUUID()}`,
      ]);
    }
  });
  return { id, fileId };
}

type Kind = "timesheets" | "expenses";
const review = (who: Person, path: string, body?: object, target = app) =>
  call(who, "post", `/review-centre${path}`, body, target);

async function opened(who: Person, kind: Kind, id: string): Promise<string> {
  const res = await review(who, `/${kind}/${id}/open`);
  expect([res.status, res.body.error]).toEqual([200, undefined]);
  return res.body.data.reviewToken;
}
const approve = async (who: Person, kind: Kind, id: string, more: object = {}, target = app) =>
  review(who, `/${kind}/${id}/approve`, { reviewToken: await opened(who, kind, id), ...more }, target);

const approved = async (who: Person, kind: Kind, id: string, more: object = {}) => {
  const res = await approve(who, kind, id, more);
  expect([res.status, res.body.error]).toEqual([200, undefined]);
};

const NOTE = { receiptOverrideReason: "The machine printed none" };

const records = (submissionId: string) =>
  owner<Record<string, unknown>>(
    `SELECT record_type AS type, record_id AS id, job_id, worker_id, submitted_by, is_direct, amount, currency,
            approved_by, status
       FROM financial.records WHERE submission_id = $1 ORDER BY record_type`,
    [submissionId],
  );
/**
 * The events the handler wrote for a submission, as they were sent: the values of the writer's insert
 * are the event's id and type, the module, company, actor, source type and id, job and payload.
 */
const events = (submissionId: string) =>
  sent
    .get(submissionId)!
    .filter(({ values }) => values[2] === "financial_normalization")
    .map(({ values }) => ({
      type: values[1],
      job_id: values[7],
      source: values[5],
      source_id: values[6],
      payload: JSON.parse(values[8] as string) as Record<string, unknown>,
    }));

/** No record of a failed approval stays, and the submission still waits. */
async function untouched(id: string) {
  const [header] = await owner<{ status: string; decided_by: string | null }>(
    "SELECT status, decided_by FROM review.submissions WHERE submission_id = $1",
    [id],
  );
  expect([header, await records(id)]).toEqual([{ status: "pending_review", decided_by: null }, []]);
}

/** The job finished as the owner, a status at a time. */
async function close(jobId: string) {
  for (const change of [
    "status = 'active'",
    "status = 'pending_closure', completed_at = now()",
    "status = 'closed', closed_at = now(), closed_by = created_by",
  ]) {
    await owner(`UPDATE operational.jobs SET ${change}, updated_at = now() WHERE job_id = $1`, [jobId]);
  }
}

const writes = (id: string) => sent.get(id)!.map((statement) => statement.text);

describe("approving hours", () => {
  it("makes one entry from the frozen hours and price, exact to the microsecond, and two events", async () => {
    const w = await world();
    const id = await hours(w, 6);
    // A later rate and classification: the price is the frozen one, the classification today's.
    await ok(w.ceo, `/workers/${w.worker.userId}/rate`, { rate: "1.00" });
    await owner("UPDATE operational.worker_profiles SET classification = 'contractor' WHERE user_id = $1", [
      w.worker.userId,
    ]);
    await approved(w.pm, "timesheets", id, { billableSeconds: 1800, billableAdjustmentReason: "Lunch was taken" });

    const [made, ...more] = await records(id);
    expect([made, more]).toEqual([
      {
        type: "timesheet_entry", id: made!.id, job_id: w.jobId, worker_id: w.worker.userId,
        submitted_by: w.worker.userId, is_direct: false, amount: RATE, currency: "GBP", approved_by: w.pm.userId,
        status: "normalized",
      },
      [],
    ]);
    const [entry] = await owner(
      `SELECT e.worked_seconds::int AS worked, e.billable_seconds::int AS billable, e.rate, e.rate_source AS source,
              e.classification, e.pm_closed, e.billable_adjustment_reason AS reason,
              e.work_date = (s.started_at AT TIME ZONE 'Europe/London')::date AS dated,
              e.started_at = s.started_at AND e.ended_at = s.ended_at AND r.approved_at = h.decided_at AS exact
         FROM financial.timesheet_entries e
         JOIN financial.records r USING (company_id, record_id)
         JOIN review.submissions h USING (company_id, submission_id)
         JOIN review.timesheet_submissions s USING (company_id, submission_id)
        WHERE h.submission_id = $1`,
      [id],
    );
    expect(entry).toEqual({
      worked: 3600, billable: 1800, rate: RATE, source: "worker_profile", classification: "contractor",
      pm_closed: false, reason: "Lunch was taken", dated: true, exact: true,
    });

    const ids = { recordId: made!.id, submissionId: id, jobId: w.jobId, workerId: w.worker.userId };
    const source = { job_id: w.jobId, source: "timesheet_entry", source_id: made!.id };
    const published = events(id);
    expect(published).toEqual([
      { type: "TimesheetEntryCreated", ...source, payload: ids },
      { type: "PayrollRecordContributed", ...source, payload: { ...ids, workDate: published[1]!.payload.workDate } },
    ]);
    expect(published[1]!.payload.workDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(JSON.stringify(published) + logged.join("")).not.toContain(MARK);
    // Seven statements and no audit entry: Phase 4's approval entries trace a timesheet entry (§4.10).
    expect(writes(id)).toHaveLength(7);
  });

  it("records once when approved again or by two at once, and answers a repeat with the same records", async () => {
    const w = await world();
    const id = await hours(w, 6);
    let answers: unknown[] = [];
    plans.set(id, async (run) => {
      answers = [await run(), await run()];
      return answers[1];
    });
    const [first, second] = [await opened(w.pm, "timesheets", id), await opened(w.ceo, "timesheets", id)];
    const both = await Promise.all([
      review(w.pm, `/timesheets/${id}/approve`, { reviewToken: first }),
      review(w.ceo, `/timesheets/${id}/approve`, { reviewToken: second }),
    ]);
    expect(both.map((res) => res.status)).toEqual([200, 200]);
    const made = await records(id);
    expect([made.length, events(id).length]).toEqual([1, 2]);
    const ref = [{ recordType: "timesheet_entry", recordId: made[0]!.id }];
    expect(answers).toEqual([ref, ref]);
    expect((await review(w.pm, `/timesheets/${id}/approve`, { reviewToken: "x" })).status).toBe(200);
    expect((await records(id)).length).toBe(1);
  });

  it("records hours of a worker who was archived while they waited", async () => {
    const w = await world();
    const id = await hours(w, 6);
    await owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [
      w.worker.userId,
    ]);
    await approved(w.pm, "timesheets", id);
    expect(await records(id)).toMatchObject([{ worker_id: w.worker.userId, amount: RATE }]);
  });

  it("records hours accepted late, on a closed job", async () => {
    const w = await world();
    await close(w.jobId);
    const shift = {
      shiftId: randomUUID(), jobId: w.jobId, startedAt: ago(6), endedAt: ago(5), breakMinutes: 0, offlineQueued: false,
    };
    await ok(w.worker, "/workers/me/shifts", shift);
    await ok(w.ceo, `/held-hours/${shift.shiftId}/accept`, { reason: "They were worked." });
    const [made] = await owner<{ submission_id: string }>(
      "SELECT submission_id FROM review.submissions WHERE shift_id = $1",
      [shift.shiftId],
    );
    expect(await records(made!.submission_id)).toMatchObject([
      { type: "timesheet_entry", approved_by: w.ceo.userId, amount: RATE },
    ]);
  });

  it("leaves the submission waiting and nothing written when any part fails", async () => {
    const w = await world();
    const id = await hours(w, 6);
    // An event that cannot be written, after the records and the first event were.
    const reviewToken = await opened(w.pm, "timesheets", id);
    let status = 0;
    let body: unknown;
    const request = await statementsDuring(spiedPool, async () => {
      const res = await review(w.pm, `/timesheets/${id}/approve`, { reviewToken }, broken);
      [status, body] = [res.status, res.body];
    });
    expect([status, JSON.stringify(body).includes(MARK)]).toEqual([500, false]);
    // The first event was written, on a connection that then gave everything up.
    const written = request.find(({ values }) => values[1] === "TimesheetEntryCreated")!;
    const after = request.slice(request.indexOf(written)).filter(({ connection }) => connection === written.connection);
    expect(after.map(({ text }) => text.toUpperCase()).filter((text) => /^(COMMIT|ROLLBACK)/.test(text))).toEqual([
      "ROLLBACK",
    ]);
    await untouched(id);

    // A fault after the handler has done all its work.
    plans.set(id, async (run) => {
      await run();
      throw new Error("down");
    });
    expect((await approve(w.pm, "timesheets", id)).status).toBe(500);
    await untouched(id);

    // Told of another worker than the one approved.
    plans.set(id, (run, _uow, input) => run({ ...input, workerId: w.pm.userId }));
    expect((await approve(w.pm, "timesheets", id)).status).toBe(500);
    await untouched(id);

    // A row the database refuses: its detail holds the rate, which reaches no log and no answer.
    plans.set(id, async (run) => {
      let answer: unknown;
      await statementsDuring(
        spiedPool,
        async () => {
          answer = await run();
        },
        ({ text, values, send }) => {
          if (text.includes(`INSERT INTO "financial"."timesheet_entries"`)) {
            values[values.indexOf("employee")] = "nobody";
          }
          send();
          return true;
        },
      );
      return answer;
    });
    logged.length = 0;
    const refused = await approve(w.pm, "timesheets", id);
    expect([refused.status, JSON.stringify(refused.body).includes(MARK)]).toEqual([500, false]);
    expect(logged.join("")).toContain("timesheet_entries_classification_check");
    expect(logged.join("")).not.toContain(MARK);
    await untouched(id);

    plans.clear();
    await approved(w.pm, "timesheets", id);
    expect((await records(id)).length).toBe(1);
  });
});

describe("approving a cost", () => {
  it("makes the entry and its charge in the cost's currency, with the receipt that arrived", async () => {
    const w = await world();
    const { id, fileId } = await expense(w, { content: { currency: "EUR" }, receipt: "arrived" });
    await approved(w.pm, "expenses", id);

    const made = await records(id);
    const facts = {
      job_id: w.jobId, worker_id: w.worker.userId, submitted_by: w.worker.userId, is_direct: false, amount: "18.40",
      currency: "EUR", approved_by: w.pm.userId, status: "normalized",
    };
    expect(made).toEqual([
      { type: "expense_entry", id: made[0]!.id, ...facts },
      { type: "invoice_line_item", id: made[1]!.id, ...facts },
    ]);
    const [entry] = await owner(
      `SELECT e.category, e.date_incurred::text AS dated, e.description, e.billable_to_client, e.receipt_file_id,
              e.receipt_override_reason, e.direct_reason, l.source_record_id, l.description AS charged,
              l.inclusion_status, r.approved_at = h.decided_at AS exact
         FROM financial.expense_entries e
         JOIN financial.records r USING (company_id, record_id)
         JOIN review.submissions h USING (company_id, submission_id)
         JOIN financial.invoice_line_items l ON l.company_id = e.company_id AND l.source_record_id = e.record_id
        WHERE e.record_id = $1`,
      [made[0]!.id],
    );
    expect(entry).toEqual({
      category: "travel", dated: "2026-03-02", description: "Bus", billable_to_client: true, receipt_file_id: fileId,
      receipt_override_reason: null, direct_reason: null, source_record_id: made[0]!.id, charged: "Bus",
      inclusion_status: "pending_inclusion", exact: true,
    });
    expect(events(id)).toEqual([
      {
        type: "ExpenseEntryCreated", job_id: w.jobId, source: "expense_entry", source_id: made[0]!.id,
        payload: { recordId: made[0]!.id, submissionId: id, jobId: w.jobId, workerId: w.worker.userId },
      },
      {
        type: "InvoiceLineItemCreated", job_id: w.jobId, source: "invoice_line_item", source_id: made[1]!.id,
        payload: { recordId: made[1]!.id, sourceRecordId: made[0]!.id, submissionId: id, jobId: w.jobId },
      },
    ]);
    expect(writes(id)).toHaveLength(8);
  });

  it("answers a repeat of a billed cost with the same two records, entry first", async () => {
    const w = await world();
    const { id } = await expense(w);
    let answers: unknown[] = [];
    plans.set(id, async (run) => {
      answers = [await run(), await run()];
      return answers[1];
    });
    await approved(w.pm, "expenses", id);
    const made = await records(id);
    const refs = [
      { recordType: "expense_entry", recordId: made[0]!.id },
      { recordType: "invoice_line_item", recordId: made[1]!.id },
    ];
    expect([answers, made.length, events(id).length]).toEqual([[refs, refs], 2, 2]);
  });

  it("makes no charge of a cost not billed, and no receipt of one that never arrived", async () => {
    const w = await world();
    const { id } = await expense(w, {
      content: { amount: "30.00", billable_to_client: false },
      receipt: "declared",
    });
    await approved(w.ceo, "expenses", id, NOTE);
    const made = await records(id);
    expect(made).toMatchObject([{ type: "expense_entry", amount: "30.00" }]);
    const [entry] = await owner(
      "SELECT receipt_file_id, receipt_override_reason AS why FROM financial.expense_entries WHERE record_id = $1",
      [made[0]!.id],
    );
    expect(entry).toEqual({ receipt_file_id: null, why: NOTE.receiptOverrideReason });
    expect(events(id).map((event) => event.type)).toEqual(["ExpenseEntryCreated"]);
    expect(writes(id)).toHaveLength(6);
  });

  it("gives a cost entered again to the worker whose work it was, not the manager who sent it", async () => {
    const w = await world();
    const original = await expense(w);
    expect((await review(w.ceo, `/expenses/${original.id}/reject`, { reason: "No such trip." })).status).toBe(200);
    const { id } = await expense(w, {
      header: { submitter_id: w.pm.userId, work_of: w.worker.userId, rejected_submission_ref: original.id },
    });
    await approved(w.ceo, "expenses", id);
    expect(await records(id)).toMatchObject([
      { type: "expense_entry", worker_id: w.worker.userId, submitted_by: w.pm.userId },
      { type: "invoice_line_item", worker_id: w.worker.userId, submitted_by: w.pm.userId },
    ]);
    expect(events(id)[0]!.payload.workerId).toBe(w.worker.userId);
  });

  it.each([["the CEO's own, approved as it is added", true], ["a manager's, approved by the CEO", false]])(
    "records a direct cost with no worker and no pay: %s",
    async (_name, own) => {
      const w = await world();
      const id = randomUUID();
      const sender = own ? w.ceo : w.pm;
      await ok(sender, "/review-centre/direct-costs", {
        submissionId: id, jobId: w.jobId, amount: "20.00", category: "materials", dateIncurred: "2026-03-02",
        description: "Cable", billableToClient: true, reason: "Paid at the counter",
      });
      if (!own) await approved(w.ceo, "expenses", id);
      const facts = { worker_id: null, is_direct: true, submitted_by: sender.userId, approved_by: w.ceo.userId };
      const made = await records(id);
      expect(made).toMatchObject([
        { type: "expense_entry", ...facts },
        { type: "invoice_line_item", ...facts },
      ]);
      const [entry] = await owner("SELECT direct_reason FROM financial.expense_entries WHERE record_id = $1", [
        made[0]!.id,
      ]);
      expect(entry).toEqual({ direct_reason: "Paid at the counter" });
      expect(events(id).map((event) => [event.type, event.payload.workerId])).toEqual([
        ["ExpenseEntryCreated", null],
        ["InvoiceLineItemCreated", undefined],
      ]);
    },
  );

  it("records a late cost on a closed job", async () => {
    const w = await world();
    const { id } = await expense(w, { header: { arrived_late: true } });
    await close(w.jobId);
    await approved(w.pm, "expenses", id);
    expect((await records(id)).length).toBe(2);
    expect(writes(id)).toHaveLength(7);
  });

  it("records nothing outside the approval's own unit, nor an ordinary cost on a closed job", async () => {
    const w = await world();
    const { id } = await expense(w);
    await opened(w.ceo, "expenses", id);
    await close(w.jobId);
    const real = createFinancialNormalizationModule().providesPorts![0]!.create({} as never) as ApprovalEffects;
    const context = createExecutionContext({
      companyId: toCompanyId(w.companyId),
      actor: { kind: "user", userId: w.ceo.userId, role: "ceo" },
    });
    const input = {
      submissionId: id, jobId: w.jobId, workerId: w.worker.userId, approvedBy: w.ceo.userId, approvedAt: new Date(),
      submittedBy: w.worker.userId, isDirect: false, directReason: null, amount: "18.40", currency: "GBP",
      category: "travel", dateIncurred: "2026-03-02", description: "Bus", billableToClient: true,
      sourceIssueId: null, receiptFileId: null, receiptOverrideReason: null, arrivedLate: false,
    };
    const run = (first: SQL | null, told: object = {}) =>
      createUnitOfWorkRunner({ pool: pools.app }).run("financial_normalization", context, async (uow) => {
        if (first !== null) await uow.tx.execute(first);
        return real.expenseApproved(uow, { ...input, ...told });
      });
    await expect(run(null)).rejects.toThrow("has not approved");
    const decide = sql`UPDATE review.submissions SET status = 'approved', decided_by = ${w.ceo.userId},
      decided_at = clock_timestamp() WHERE submission_id = ${id}`;
    await expect(run(decide)).rejects.toThrow("only on a job still open");
    // A port told the cost is late does not pass the job by: the row says it is not.
    await expect(run(decide, { arrivedLate: true })).rejects.toThrow("is not what this unit of work approved");
    // Nor one told of another worker, before any row is tried.
    await expect(run(decide, { workerId: w.pm.userId })).rejects.toThrow("is not what this unit of work approved");
    expect(await records(id)).toEqual([]);
  });
});
