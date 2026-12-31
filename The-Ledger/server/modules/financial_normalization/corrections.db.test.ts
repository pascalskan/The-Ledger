import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import {
  buildRegistries,
  createApiApp,
  createExecutionContext,
  createLogger,
  createOutboxWorker,
  clearOutbox,
  createTestPools,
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
import { createInventoryModule } from "../inventory";
import { operationalModule } from "../operational";
import { createReviewCentreModule } from "../review_centre";
import { tenantModule } from "../tenant";
import { EVENT_CATALOGUE } from "./domain/catalogue";
import { createFinancialNormalizationModule } from "./index";

// UC5-04 to 06 and Q5-04, 05 (§4.7, §5.3, §5.6) against the real database, through the real routes.
// Stock and equipment records are written as the owner, with every trigger on.

/** Figures nothing else holds: none may reach a manager's labour record. */
const RATE = "7391.17";
/** The rate in any form it is written (7391.17, 7391.1700, 7391, 739117 in minor units), never a part of an id or of a time. */
const MARK = /(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/;
const NEW_RATE = "8642.31";
const NEW_MARK = /(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)8642(?:3[12])?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/;
const WHY_LESS = "Lunch was taken";

let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
let publisher: ReturnType<typeof buildRegistries>["runner"];
let auth: AuthKeys;

beforeAll(async () => {
  pools = createTestPools();
  await clearOutbox(pools);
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
  const logger = createLogger({ service: "api", destination: { write: () => undefined } });
  const registries = buildRegistries({
    modules: [
      createIdentityModule({ provideCeoReentry: true }),
      tenantModule,
      operationalModule,
      createReviewCentreModule({ requireApprovalEffects: true, requireUnfinishedCorrections: true }),
      createInventoryModule(),
      createFinancialNormalizationModule(),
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
  publisher = registries.runner;
});
afterAll(async () => {
  await pools.end();
});

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };
type Row = Record<string, unknown>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function owner<T = Row>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}
type Query = (text: string, values?: unknown[]) => Promise<unknown>;
const asOwner = (work: (query: Query) => Promise<unknown>) =>
  pools.owner.inTransaction(async (client) => {
    await work((text, values) => client.query(text, values));
  });
const insert = (query: Query, table: string, row: Row) =>
  query(
    `INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );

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

async function ok(who: Person, path: string, body: object) {
  const res = await call(who, "post", path, body);
  expect([path, res.status < 300, res.body.error]).toEqual([path, true, undefined]);
  return res.body.data;
}
async function read(who: Person, path: string): Promise<Body> {
  const res = await call(who, "get", `/financial${path}`);
  expect([path, res.status, res.body.error]).toEqual([path, 200, undefined]);
  return res.body;
}
const status = async (who: Person, path: string) => (await call(who, "get", `/financial${path}`)).status;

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

async function world() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const [ceo, pm, otherPm, worker] = [
    await user(companyId, "ceo"),
    await user(companyId, "pm"),
    await user(companyId, "pm"),
    await user(companyId, "worker"),
  ];
  const [clientId, siteId] = [randomUUID(), randomUUID()];
  await ok(ceo, "/clients", { clientId, name: "Acme" });
  await ok(ceo, "/sites", {
    siteId, clientId, name: "Depot", siteType: "office", assignedPmId: pm.userId,
    address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
  });
  await ok(ceo, "/workers", { userId: worker.userId, classification: "employee", rate: RATE });
  let day = 10;
  const job = async (manager: Person = pm) => {
    const jobId = randomUUID();
    await ok(ceo, "/jobs", {
      jobId, siteId, clientId, title: "Rewire", assignedPmId: manager.userId, scheduledDate: `2031-01-${(day += 1)}`,
    });
    await ok(manager, `/jobs/${jobId}/assignments`, { workerId: worker.userId });
    await owner("UPDATE operational.jobs SET status = 'scheduled', updated_at = now() WHERE job_id = $1", [jobId]);
    return jobId;
  };
  return { companyId, ceo, pm, otherPm, worker, job, jobId: await job() };
}
type World = Awaited<ReturnType<typeof world>>;

const NOW = Math.floor(Date.now() / 1000) * 1000;
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

const review = async (who: Person, kind: "timesheets" | "expenses", id: string, more: object = {}) => {
  const opened = await call(who, "post", `/review-centre/${kind}/${id}/open`);
  expect([opened.status, opened.body.error]).toEqual([200, undefined]);
  await ok(who, `/review-centre/${kind}/${id}/approve`, { reviewToken: opened.body.data.reviewToken, ...more });
};

const recordsOf = async (submissionId: string) =>
  owner<{ record_id: string; record_type: string }>(
    "SELECT record_id, record_type FROM financial.records WHERE submission_id = $1 ORDER BY record_type",
    [submissionId],
  );

/** A shift of one hour, sent and approved with less billable time than worked: one labour record. */
async function labour(w: World, hoursAgo: number, jobId = w.jobId, overlapping: string[] = []) {
  const shift = {
    shiftId: randomUUID(), jobId, startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1), breakMinutes: 0,
    offlineQueued: false,
  };
  await ok(w.worker, "/workers/me/shifts", shift);
  const [row] = await owner<{ submission_id: string }>(
    "SELECT submission_id FROM review.submissions WHERE shift_id = $1 AND submission_type = 'timesheet'",
    [shift.shiftId],
  );
  await review(w.pm, "timesheets", row!.submission_id, {
    billableSeconds: 1800,
    billableAdjustmentReason: WHY_LESS,
    confirmedOverlaps: overlapping,
  });
  const [made] = await recordsOf(row!.submission_id);
  return { recordId: made!.record_id, shiftId: shift.shiftId };
}

/** A cost sent, or added directly by the CEO, and approved. */
async function cost(
  w: World,
  content: Row = {},
  header: Row = {},
  jobId = w.jobId,
  approver: Person = w.ceo,
): Promise<{ entry: string; line: string | null }> {
  const id = randomUUID();
  await asOwner(async (query) => {
    await insert(query, "review.submissions", {
      company_id: w.companyId, submission_id: id, submission_type: "expense", job_id: jobId,
      submitter_id: w.worker.userId, requires_ceo: false, ...header,
    });
    await insert(query, "review.expense_submissions", {
      company_id: w.companyId, submission_id: id, amount: "18.40", category: "travel", date_incurred: "2026-03-02",
      description: "Bus", billable_to_client: true,
      ...(header.is_direct === true ? { direct_reason: "Paid at the counter" } : {}), ...content,
    });
  });
  // Above an amount, a cost with no receipt is approved only with a reason (Phase 4).
  const opened = await call(approver, "post", `/review-centre/expenses/${id}/open`);
  const { reviewToken } = opened.body.data;
  const approve = (more: object) => call(approver, "post", `/review-centre/expenses/${id}/approve`, { reviewToken, ...more });
  let res = await approve({});
  if (res.body.error?.code === "RECEIPT_REASON_REQUIRED") {
    res = await approve({ receiptOverrideReason: "The machine printed none" });
  }
  expect([res.status, res.body.error]).toEqual([200, undefined]);
  const made = await recordsOf(id);
  return {
    entry: made.find((row) => row.record_type === "expense_entry")!.record_id,
    line: made.find((row) => row.record_type === "invoice_line_item")?.record_id ?? null,
  };
}

const defaultDepot = async (companyId: string) =>
  (await owner("SELECT 1 FROM inventory.stock_locations WHERE company_id = $1 AND is_default", [companyId])).length > 0;

/** A report's two records, written as the owner in the approving transaction: 3.75 and 22.50. */
async function usage(w: World, jobId: string, approvedAt: string | null = null, costModel = "per_hour") {
  const [id, shiftId, mutationId, usageId, itemId, locationId, assetId] = Array.from(
    { length: 7 },
    () => randomUUID(),
  ) as [string, string, string, string, string, string, string];
  const [assignment] = await owner<{ assignment_id: string }>(
    "SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1 AND worker_id = $2",
    [jobId, w.worker.userId],
  );
  await asOwner(async (query) => {
    const company = w.companyId;
    await insert(query, "inventory.stock_items", {
      company_id: company, stock_item_id: itemId, name: `Bleach ${itemId}`, category: "cleaning_chemicals",
      unit: "litre", created_by: w.pm.userId,
    });
    await insert(query, "inventory.stock_item_costs", {
      company_id: company, cost_id: randomUUID(), stock_item_id: itemId, unit_cost: "1.5", currency: "GBP",
      set_by: w.pm.userId,
    });
    await insert(query, "inventory.stock_locations", {
      company_id: company, location_id: locationId, location_type: "depot", name: `Depot ${locationId}`,
      is_default: !(await defaultDepot(company)), created_by: w.pm.userId,
    });
    await insert(query, "inventory.assets", {
      company_id: company, asset_id: assetId, name: `Scrubber ${assetId}`, asset_type: "cleaning_machine",
      created_by: w.pm.userId,
    });
    await insert(query, "inventory.asset_rates", {
      company_id: company, rate_id: randomUUID(), asset_id: assetId, cost_model: costModel, cost_rate: "15",
      currency: "GBP", set_by: w.pm.userId,
    });
    await insert(query, "operational.shift_keys", { company_id: company, shift_id: shiftId });
    await insert(query, "operational.shifts", {
      company_id: company, shift_id: shiftId, assignment_id: assignment!.assignment_id, job_id: jobId,
      worker_id: w.worker.userId, status: "ended", started_at: ago(50), ended_at: ago(49), break_minutes: 0,
      recorded_by: w.worker.userId, start_received_at: ago(50), end_received_at: ago(49), offline_queued: false,
    });
    await insert(query, "review.submissions", {
      company_id: company, submission_id: id, submission_type: "report", job_id: jobId,
      submitter_id: w.worker.userId, shift_id: shiftId, requires_ceo: false,
    });
    await insert(query, "review.report_submissions", { company_id: company, submission_id: id, work_summary: "Done" });
    await insert(query, "review.report_stock_lines", {
      company_id: company, submission_id: id, line_no: 1, stock_item_id: itemId, quantity: "2.500", unit: "litre",
    });
    await insert(query, "review.report_equipment_lines", {
      company_id: company, submission_id: id, line_no: 1, asset_id: assetId, duration_minutes: 90,
    });
    await query("UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $2 WHERE submission_id = $1", [
      id, w.ceo.userId,
    ]);
    await query(
      `UPDATE review.submissions SET status = 'approved', decided_by = $2,
         decided_at = coalesce($3::timestamptz, clock_timestamp())
        WHERE submission_id = $1`,
      [id, w.ceo.userId, approvedAt],
    );
    for (const [recordId, type, amount] of [
      [mutationId, "inventory_mutation", "3.75"],
      [usageId, "equipment_usage_record", costModel === "per_use" ? "15.00" : "22.50"],
    ] as const) {
      await query(
        `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no,
           worker_id, amount, currency, approved_by, approved_at)
         SELECT company_id, $2, $3, job_id, submission_id, 1, submitter_id, $4, 'GBP', decided_by, decided_at
           FROM review.submissions WHERE submission_id = $1`,
        [id, recordId, type, amount],
      );
    }
    await insert(query, "financial.inventory_mutations", {
      company_id: company, record_id: mutationId, stock_item_id: itemId, quantity: "2.500", unit: "litre",
      location_id: locationId, unit_cost: "1.5000",
    });
    await insert(query, "financial.equipment_usage_records", {
      company_id: company, record_id: usageId, asset_id: assetId, duration_minutes: 90, cost_model: costModel,
      cost_rate: "15.00",
    });
  });
  return { mutationId, usageId, itemId, locationId, assetId, submissionId: id };
}


const post = (who: Person, path: string, body: object) => call(who, "post", `/financial${path}`, body);

const reasonText = "The figure was typed in wrongly";

/** A request made through the route; the body is what the record's screen would send. */
async function request(who: Person, recordId: string, more: Row = {}) {
  const requestId = (more.requestId as string | undefined) ?? randomUUID();
  const body = { requestId, kind: "adjustment", reason: reasonText, baseSequence: 0, ...more };
  const res = await post(who, `/records/${recordId}/correction-requests`, body);
  return { res, requestId, body };
}
async function requested(who: Person, recordId: string, more: Row = {}) {
  const made = await request(who, recordId, more);
  expect([made.res.status, made.res.body.error]).toEqual([201, undefined]);
  return made;
}
const approve = (who: Person, requestId: string, more: Row = {}) =>
  post(who, `/correction-requests/${requestId}/approve`, { exported: false, ...more });
async function approved(who: Person, requestId: string, more: Row = {}) {
  const res = await approve(who, requestId, more);
  expect([res.status, res.body.error]).toEqual([200, undefined]);
  return res.body.data as Body;
}
const reject = (who: Person, requestId: string, decisionNote = "That figure was right all along") =>
  post(who, `/correction-requests/${requestId}/reject`, { decisionNote });
const refused = (res: { status: number; body: Body }) => [res.status, res.body.error?.code];

/** Every audit entry and event of a correction, by the type its writer's insert carries. */
const TRACES = /^((void|adjustment)_request_created|correction_(approved|rejected)|Correction\w+|\w+RecordCreated)$/;

/** The writes of the audit and event writers while `work` ran, as the values they were given. */
async function traced(work: () => Promise<unknown>) {
  const sent = await statementsDuring(pools.app, work);
  return sent
    .filter(({ values }) => TRACES.test(String(values[1])))
    .map(({ values }) => ({ type: String(values[1]), values }));
}
const types = (rows: { type: string }[]) => rows.map((row) => row.type).sort();
const jsonOf = (values: unknown[]) =>
  values.flatMap((value) => (typeof value === "string" && value.startsWith("{") ? [JSON.parse(value) as Body] : []));
/** An event's payload, or the two sides of an audit entry. */
const valuesOfTrace = (rows: { type: string; values: unknown[] }[], type: string) =>
  jsonOf(rows.find((row) => row.type === type)!.values);

/** The rows a correction command may write, for "nothing was written". */
async function written(w: World) {
  const [row] = await owner<Record<string, number>>(
    `SELECT (SELECT count(*) FROM financial.correction_requests WHERE company_id = $1)::int AS requests,
            (SELECT count(*) FROM financial.correction_requests WHERE company_id = $1 AND status <> 'pending')::int AS decided,
            (SELECT count(*) FROM financial.correction_records WHERE company_id = $1)::int AS corrections`,
    [w.companyId],
  );
  return row!;
}

describe("requesting and approving", () => {
  it("adjusts hours by a manager's request, showing them no rate, and repeats write nothing", async () => {
    const w = await world();
    const { recordId } = await labour(w, 10);
    const rate = await request(w.pm, recordId, { rate: NEW_RATE });
    const other = await request(w.pm, recordId, { rate: "not a number" });
    expect(refused(rate.res)).toEqual([400, "VALIDATION_ERROR"]);
    expect(other.res.body.error.details).toEqual(rate.res.body.error.details);

    const made = await requested(w.pm, recordId, { workedSeconds: 1800 });
    expect(made.res.body.data).toMatchObject({
      status: "pending", values: { workedSeconds: 1800 }, valuesHidden: false, recordType: "timesheet_entry",
    });
    const before = await written(w);
    const again = await post(w.pm, `/records/${recordId}/correction-requests`, made.body);
    expect([again.status, again.body.data.requestId]).toEqual([200, made.requestId]);
    expect(refused((await request(w.pm, recordId, { requestId: made.requestId, workedSeconds: 900 })).res)).toEqual([409, "ID_IN_USE"]);
    expect(refused((await request(w.pm, recordId, { workedSeconds: 900 })).res)).toEqual([409, "CORRECTION_PENDING"]);
    expect(await written(w)).toEqual(before);

    const mine = await read(w.pm, `/correction-requests/${made.requestId}`);
    expect(mine.data).toMatchObject({ resultingWorkedSeconds: 1800, resultingBillableSeconds: 1800, canDecide: false });
    expect(Object.keys(mine.data)).not.toContain("resultingAmount");
    const shown = await read(w.ceo, `/correction-requests/${made.requestId}`);
    expect(shown.data).toMatchObject({ resultingAmount: "3695.59", canDecide: true, exported: false, overlaps: [] });
    expect(refused(await approve(w.pm, made.requestId))).toEqual([403, "FORBIDDEN"]);
    expect(refused(await approve(w.ceo, made.requestId, { exported: true }))).toEqual([409, "RECORD_CHANGED"]);
    expect(refused(await approve(w.ceo, made.requestId, { confirmedOverlaps: [randomUUID()] }))).toEqual([400, "VALIDATION_ERROR"]);
    expect(await written(w)).toEqual(before);

    let done: Body = {};
    const trace = await traced(async () => (done = await approved(w.ceo, made.requestId)));
    expect(types(trace)).toEqual(["AdjustmentRecordCreated", "CorrectionApproved", "correction_approved"]);
    expect(valuesOfTrace(trace, "CorrectionApproved")).toContainEqual({
      requestId: made.requestId, recordId, jobId: w.jobId, payFlagged: false,
    });
    expect(valuesOfTrace(trace, "AdjustmentRecordCreated")[0]).toMatchObject({
      recordId, workerId: w.worker.userId, stock: null,
    });
    const [before_, after_] = valuesOfTrace(trace, "correction_approved");
    expect([before_!.workedSeconds, after_!.workedSeconds, after_!.status]).toEqual([3600, 1800, "adjusted"]);
    expect(done).toMatchObject({
      status: "approved", confirmedOwnEntry: false, record: { status: "adjusted", sequence: 1, currentAmount: "3695.59" },
      correction: { sequence: 1, correctedAmount: "3695.59", delta: "-3695.58", correctedWorkedSeconds: 1800 },
    });
    const [correction] = await owner<Body>(
      `SELECT c.approved_at = q.decided_at AS same, c.approved_by = q.decided_by AS by_same
         FROM financial.correction_records c JOIN financial.correction_requests q USING (company_id, request_id)
        WHERE c.company_id = $1`,
      [w.companyId],
    );
    expect(correction).toEqual({ same: true, by_same: true });
    const after = await written(w);
    let repeated: Body = {};
    const nothing = await traced(async () => {
      repeated = await approved(w.ceo, made.requestId);
      expect((await post(w.pm, `/records/${recordId}/correction-requests`, made.body)).status).toBe(200);
    });
    expect(nothing).toEqual([]);
    expect([repeated.correction.correctionId, repeated.confirmedOwnEntry]).toEqual([done.correction.correctionId, null]);
    expect(refused(await reject(w.ceo, made.requestId))).toEqual([409, "ALREADY_DECIDED"]);
    expect(await written(w)).toEqual(after);
    expect(refused((await request(w.pm, recordId, { workedSeconds: 900 })).res)).toEqual([409, "RECORD_CHANGED"]);
  });

  it("answers in the order of UC5-04: scope, the record, its state, then the values", async () => {
    const w = await world();
    const { recordId } = await labour(w, 10);
    expect(refused((await request(w.otherPm, recordId, { workedSeconds: 900 })).res)).toEqual([404, "NOT_FOUND"]);
    expect(refused((await request(w.pm, randomUUID(), { workedSeconds: 900 })).res)).toEqual([404, "NOT_FOUND"]);
    expect(refused((await request(w.worker, recordId, { workedSeconds: 900 })).res)).toEqual([403, "FORBIDDEN"]);
    expect(refused((await request(w.pm, recordId, { kind: "void", workedSeconds: 900 })).res)).toEqual([400, "VALIDATION_ERROR"]);
    expect(refused((await request(w.pm, recordId, { amount: "1.00" })).res)).toEqual([400, "VALIDATION_ERROR"]);
    expect(refused((await request(w.pm, recordId, { billableSeconds: 3601 })).res)).toEqual([422, "BILLABLE_OUT_OF_RANGE"]);
    expect(refused((await request(w.pm, recordId, { billableSeconds: 1800 })).res)).toEqual([400, "VALIDATION_ERROR"]);
    expect(refused((await request(w.pm, recordId, { workedSeconds: 900, reason: "short" })).res)).toEqual([400, "VALIDATION_ERROR"]);
    expect((await written(w)).requests).toBe(0);
  });

  it("voids stock with the change to the count, and a voided record is not voided again", async () => {
    const w = await world();
    const made = await usage(w, w.jobId);
    const asked = await requested(w.pm, made.mutationId, { kind: "void" });
    const trace = await traced(() => approved(w.ceo, asked.requestId));
    expect(valuesOfTrace(trace, "VoidRecordCreated")[0]).toMatchObject({
      recordType: "inventory_mutation",
      stock: { stockItemId: made.itemId, locationId: made.locationId, quantity: "2.500" },
    });
    expect(refused((await request(w.pm, made.mutationId, { kind: "void", baseSequence: 1 })).res)).toEqual([422, "ALREADY_VOIDED"]);
  });
});

describe("rejecting", () => {
  it("records the note, changes nothing, and frees the record", async () => {
    const w = await world();
    const { entry } = await cost(w);
    const asked = await requested(w.pm, entry, { amount: "20.00" });
    let res = { status: 0, body: {} as Body };
    const trace = await traced(async () => (res = await reject(w.ceo, asked.requestId)));
    expect(types(trace)).toEqual(["CorrectionRejected", "correction_rejected"]);
    expect([res.status, res.body.data.status, "record" in res.body.data]).toEqual([200, "rejected", false]);
    const after = await written(w);
    expect(after.corrections).toBe(0);
    const nothing = await traced(async () => {
      expect((await reject(w.ceo, asked.requestId, "Another note entirely")).body.data.decisionNote).toBe(
        "That figure was right all along",
      );
      expect(refused(await approve(w.ceo, asked.requestId))).toEqual([409, "ALREADY_DECIDED"]);
    });
    expect(nothing).toEqual([]);
    expect(await written(w)).toEqual(after);
    await requested(w.pm, entry, { amount: "21.00" });
  });
});

describe("one's own record", () => {
  const direct = (w: World) => ({ is_direct: true, submitter_id: w.ceo.userId });

  it("is not for whoever added it to correct, but for the only CEO deciding another's request", async () => {
    const w = await world();
    const { entry, line } = await cost(w, {}, direct(w));
    expect(refused((await request(w.ceo, entry, { amount: "20.00" })).res)).toEqual([403, "OWN_RECORD"]);
    const asked = await requested(w.pm, entry, { amount: "20.00" });
    const second = await user(w.companyId, "ceo");
    expect((await read(w.ceo, `/correction-requests/${asked.requestId}`)).data.canDecide).toBe(false);
    expect(refused(await approve(w.ceo, asked.requestId))).toEqual([403, "OWN_RECORD"]);
    expect(refused(await reject(w.ceo, asked.requestId))).toEqual([403, "OWN_RECORD"]);
    await owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [second.userId]);
    expect((await read(w.ceo, `/correction-requests/${asked.requestId}`)).data.canDecide).toBe(true);
    const trace = await traced(() => approved(w.ceo, asked.requestId));
    expect(valuesOfTrace(trace, "correction_approved")[1]).toMatchObject({ onlyCeo: true });
    // The client charge is the CEO's to correct, their own or not.
    const charge = await requested(w.ceo, line!, { amount: "30.00" });
    await approved(w.ceo, charge.requestId);
  });
});

describe("reversing a void", () => {
  it("of hours asks for the overlapping ones by name", async () => {
    const w = await world();
    const first = await labour(w, 10);
    const gone = await requested(w.pm, first.recordId, { kind: "void" });
    await approved(w.ceo, gone.requestId);
    // The same hours, sent and approved again: Phase 4 asks to name the first, voided or not.
    const [gonesOwn] = await owner<{ submission_id: string }>(
      "SELECT submission_id FROM financial.records WHERE record_id = $1", [first.recordId],
    );
    const second = await labour(w, 10, w.jobId, [gonesOwn!.submission_id]);
    const [other] = await owner<{ submission_id: string }>(
      "SELECT submission_id FROM financial.records WHERE record_id = $1", [second.recordId],
    );
    const back = await requested(w.ceo, first.recordId, { baseSequence: 1, workedSeconds: 3600, billableSeconds: 3600 });
    const shown = await read(w.ceo, `/correction-requests/${back.requestId}`);
    expect(shown.data).toMatchObject({ overlapsToConfirm: true, confirmedOwnEntry: false });
    expect(shown.data.overlaps.map((o: Body) => o.submissionId)).toEqual([other!.submission_id]);
    const before = await written(w);
    const unnamed = await approve(w.ceo, back.requestId);
    expect(refused(unnamed)).toEqual([409, "OVERLAP_NOT_CONFIRMED"]);
    expect(unnamed.body.error.details.records.map((o: Body) => o.submissionId)).toEqual([other!.submission_id]);
    expect(await written(w)).toEqual(before);
    const trace = await traced(() =>
      approved(w.ceo, back.requestId, { confirmedOverlaps: [other!.submission_id] }),
    );
    expect(valuesOfTrace(trace, "correction_approved")[1]).toMatchObject({
      confirmedOverlaps: [other!.submission_id], confirmedOwnEntry: false,
    });
  });

  it("of a cost asks for the like costs by name", async () => {
    const w = await world();
    const first = await cost(w, { billable_to_client: false });
    const gone = await requested(w.pm, first.entry, { kind: "void" });
    await approved(w.ceo, gone.requestId);
    const second = await cost(w, { billable_to_client: false });
    const back = await requested(w.pm, first.entry, { baseSequence: 1, amount: "18.40" });
    const unnamed = await approve(w.ceo, back.requestId);
    expect(refused(unnamed)).toEqual([409, "COST_NOT_CONFIRMED"]);
    expect(unnamed.body.error.details.records).toEqual([{ recordId: second.entry, jobId: w.jobId }]);
    expect((await read(w.ceo, `/correction-requests/${back.requestId}`)).data.costsToConfirm).toEqual([
      { recordId: second.entry, jobId: w.jobId },
    ]);
    const trace = await traced(() =>
      approved(w.ceo, back.requestId, { confirmedCosts: [second.entry, second.entry.toUpperCase()] }),
    );
    expect(valuesOfTrace(trace, "correction_approved")[1]).toMatchObject({ confirmedCosts: [second.entry] });
  });
});

describe("the lists", () => {
  it("queues the waiting oldest first, lists the decided newest first, and a cursor keeps its direction", async () => {
    const w = await world();
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const { entry } = await cost(w, { billable_to_client: false, amount: `${10 + i}.00` });
      ids.push((await requested(w.pm, entry, { kind: "void" })).requestId);
    }
    const of = (body: Body) => body.data.map((row: Body) => row.requestId);
    const first = await read(w.ceo, "/correction-requests?status=pending&limit=2");
    expect(of(first)).toEqual(ids.slice(0, 2));
    const cursor = encodeURIComponent(first.pagination.nextCursor);
    expect(of(await read(w.ceo, `/correction-requests?status=pending&limit=2&cursor=${cursor}`))).toEqual([ids[2]]);
    expect(await status(w.ceo, `/correction-requests?status=approved&cursor=${cursor}`)).toBe(400);
    for (const id of ids.slice(0, 2)) await approved(w.ceo, id);
    expect(of(await read(w.pm, "/correction-requests?status=approved"))).toEqual([ids[1], ids[0]]);
    expect(of(await read(w.otherPm, "/correction-requests?status=pending"))).toEqual([]);
    expect(await status(w.otherPm, `/correction-requests/${ids[2]}`)).toBe(404);
    expect(await status(w.ceo, "/correction-requests")).toBe(400);
  });
});

describe("two at once", () => {
  it("writes one correction for two approvals, and one decision for approve against reject", async () => {
    const w = await world();
    for (const second of ["approve", "reject"] as const) {
      const { recordId } = await labour(w, second === "approve" ? 10 : 20);
      const asked = await requested(w.pm, recordId, { workedSeconds: 1800 });
      const before = await written(w);
      const both = await Promise.all([
        approve(w.ceo, asked.requestId),
        second === "approve" ? approve(w.ceo, asked.requestId) : reject(w.ceo, asked.requestId),
      ]);
      const after = await written(w);
      expect(after.decided - before.decided).toBe(1);
      if (second === "approve") {
        expect(both.map((res) => res.status)).toEqual([200, 200]);
        expect(after.corrections - before.corrections).toBe(1);
      } else {
        expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
      }
    }
  });

  it("leaves one request waiting of two made at once", async () => {
    const w = await world();
    const { entry } = await cost(w);
    const both = await Promise.all([request(w.pm, entry, { amount: "20.00" }), request(w.pm, entry, { amount: "21.00" })]);
    expect(both.map((made) => made.res.status).sort()).toEqual([201, 409]);
    expect((await written(w)).requests).toBe(1);
  });
});

describe("closing a job", () => {
  it("lists its waiting requests, oldest first, and neither decided ones nor another job's", async () => {
    const w = await world();
    const ids: string[] = [];
    for (const jobId of [w.jobId, w.jobId, w.jobId, await w.job()]) {
      const { entry } = await cost(w, { billable_to_client: false, amount: `${20 + ids.length}.00` }, {}, jobId);
      ids.push((await requested(w.pm, entry, { kind: "void" })).requestId);
    }
    expect((await reject(w.ceo, ids[1]!)).status).toBe(200);
    for (const change of ["status = 'active'", "status = 'pending_closure', completed_at = now()"]) {
      await owner(`UPDATE operational.jobs SET ${change}, updated_at = now() WHERE job_id = $1`, [w.jobId]);
    }
    const preview = await call(w.ceo, "get", `/review-centre/jobs/${w.jobId}/closure`);
    expect([preview.status, preview.body.error]).toEqual([200, undefined]);
    expect(preview.body.data.unfinished).toEqual([
      { kind: "correction_request", id: ids[0] },
      { kind: "correction_request", id: ids[2] },
    ]);
  });
});

// ---- What each rule of §4.3 to §4.9 and §4.13 does, case by case. ----

const uuidOf = async (recordId: string) =>
  (await owner<{ submission_id: string }>("SELECT submission_id FROM financial.records WHERE record_id = $1", [recordId]))[0]!
    .submission_id;

/** A worker's expense, rejected, and entered again by the CEO: the record is the worker's, sent by the CEO. */
async function reentry(w: World, approver: Person) {
  const rejected = randomUUID();
  await asOwner(async (query) => {
    await insert(query, "review.submissions", {
      company_id: w.companyId, submission_id: rejected, submission_type: "expense", job_id: w.jobId,
      submitter_id: w.worker.userId, requires_ceo: false,
    });
    await insert(query, "review.expense_submissions", {
      company_id: w.companyId, submission_id: rejected, amount: "18.40", category: "travel",
      date_incurred: "2026-03-02", description: "Bus", billable_to_client: false,
    });
  });
  expect((await call(w.ceo, "post", `/review-centre/expenses/${rejected}/open`)).status).toBe(200);
  await ok(w.ceo, `/review-centre/expenses/${rejected}/reject`, { reason: "The receipt is unreadable" });
  const { entry } = await cost(w, { billable_to_client: false }, {
    submitter_id: w.ceo.userId, work_of: w.worker.userId, rejected_submission_ref: rejected,
  }, w.jobId, approver);
  return entry;
}

/** An export holding one hour's entry as it is now, written as the owner with its triggers on. */
async function exported(w: World, recordId: string) {
  const [exportId, payrollRecordId] = [randomUUID(), randomUUID()];
  await asOwner(async (query) => {
    await insert(query, "financial.payroll_exports", {
      export_id: exportId, company_id: w.companyId, period_start: "2000-01-01", period_end: "2099-01-01",
      created_by: w.ceo.userId,
    });
    await query(
      `INSERT INTO financial.payroll_records (payroll_record_id, company_id, export_id, worker_id, classification,
         worked_seconds, billable_seconds, gross_value, entry_count)
       SELECT $1, r.company_id, $2, r.worker_id, t.classification, t.worked_seconds, t.billable_seconds, r.amount, 1
         FROM financial.records r JOIN financial.timesheet_entries t USING (company_id, record_id)
        WHERE r.record_id = $3`,
      [payrollRecordId, exportId, recordId],
    );
    await query(
      `INSERT INTO financial.payroll_record_entries (record_id, company_id, payroll_record_id, worked_seconds,
         billable_seconds, gross_value, correction_sequence)
       SELECT r.record_id, r.company_id, $1, t.worked_seconds, t.billable_seconds, r.amount, 0
         FROM financial.records r JOIN financial.timesheet_entries t USING (company_id, record_id)
        WHERE r.record_id = $2`,
      [payrollRecordId, recordId],
    );
  });
}

/** Request by the manager, then approval by the CEO: the approval's answer. */
async function corrected(w: World, recordId: string, more: Row = {}, by: Person = w.pm): Promise<Body> {
  const made = await requested(by, recordId, more);
  return { ...(await approved(w.ceo, made.requestId)), requestId: made.requestId };
}

describe("one's own record, at request, approval and rejection", () => {
  it("refuses the worker whose record it is, whatever their role now, and says which act", async () => {
    const w = await world();
    const { recordId } = await labour(w, 10);
    await owner("UPDATE identity.user_roles SET role = 'ceo' WHERE user_id = $1", [w.worker.userId]);
    const own: Person = { ...w.worker, role: "ceo" };
    const asking = await request(own, recordId, { workedSeconds: 1800 });
    expect([...refused(asking.res), asking.res.body.error.message]).toEqual([
      403, "OWN_RECORD", "You cannot ask to correct your own record.",
    ]);
    const made = await requested(w.pm, recordId, { workedSeconds: 1800 });
    for (const res of [await approve(own, made.requestId), await reject(own, made.requestId)]) {
      expect([...refused(res), res.body.error.message]).toEqual([403, "OWN_RECORD", "You cannot decide on your own record."]);
    }
    expect((await written(w)).decided).toBe(0);
  });

  it("refuses who entered a cost, again or directly, unless they are the only CEO and did not ask", async () => {
    const w = await world();
    const second = await user(w.companyId, "ceo");
    const again = await reentry(w, second);
    const { entry: direct } = await cost(w, { billable_to_client: false, amount: "7.00" }, {
      is_direct: true, submitter_id: w.ceo.userId,
    }, w.jobId, second);
    // A user who has left does not come back: each turn has its own second CEO.
    let other = second;
    for (const [recordId, decide] of [[again, approve], [direct, reject]] as const) {
      expect(refused((await request(w.ceo, recordId, { amount: "20.00" })).res)).toEqual([403, "OWN_RECORD"]);
      const made = await requested(w.pm, recordId, { amount: "20.00" });
      for (const act of [approve, reject]) {
        expect(refused(await act(w.ceo, made.requestId))).toEqual([403, "OWN_RECORD"]);
      }
      await owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [other.userId]);
      const trace = await traced(async () => expect((await decide(w.ceo, made.requestId)).status).toBe(200));
      const type = decide === approve ? "correction_approved" : "correction_rejected";
      expect(valuesOfTrace(trace, type)[1]).toMatchObject({ onlyCeo: true });
      other = await user(w.companyId, "ceo");
    }
  });
});

describe("what each kind of adjustment leaves", () => {
  it("corrects a unit cost with no change to the count", async () => {
    const w = await world();
    const made = await usage(w, w.jobId);
    const asked = await requested(w.pm, made.mutationId, { unitCost: "2.0000" });
    const trace = await traced(async () => {
      const done = await approved(w.ceo, asked.requestId);
      expect(done.correction).toMatchObject({ correctedAmount: "5.00", delta: "1.25", correctedUnitValue: "2.0000" });
    });
    expect(valuesOfTrace(trace, "AdjustmentRecordCreated")[0]!.stock).toBeNull();
  });

  it("prices minutes on an hourly rate, and not on a rate per use", async () => {
    const w = await world();
    const hourly = await usage(w, w.jobId);
    expect((await corrected(w, hourly.usageId, { durationMinutes: 120 })).correction).toMatchObject({
      correctedAmount: "30.00", delta: "7.50",
    });
    const perUse = await usage(w, w.jobId, null, "per_use");
    expect((await corrected(w, perUse.usageId, { durationMinutes: 120 })).correction).toMatchObject({
      correctedAmount: "15.00", delta: "0.00", correctedQuantity: 120,
    });
  });

  it("raises billable with worked time where the two are equal, changes a rate, and records a reason alone", async () => {
    const w = await world();
    const { recordId } = await labour(w, 10);
    await corrected(w, recordId, { billableSeconds: 3600 });
    const raised = await corrected(w, recordId, { baseSequence: 1, workedSeconds: 7200 });
    expect(raised.record.current).toMatchObject({ workedSeconds: 7200, billableSeconds: 7200 });
    const rated = await corrected(w, recordId, { baseSequence: 2, rate: "10.00" }, w.ceo);
    expect(rated.correction).toMatchObject({ correctedAmount: "20.00", correctedWorkedSeconds: 7200 });
    const noted = await corrected(w, recordId, { baseSequence: 3 });
    expect([noted.correction.delta, noted.record.sequence, noted.record.currentAmount]).toEqual(["0.00", 4, "20.00"]);
  });

  it("changes a description alone, and keeps its text out of the audit log", async () => {
    const w = await world();
    const { entry } = await cost(w, { billable_to_client: false });
    const made = await requested(w.pm, entry, { description: "Train to the site" });
    const trace = await traced(async () => {
      const done = await approved(w.ceo, made.requestId);
      expect(done.correction).toMatchObject({
        delta: "0.00", previousDescription: "Bus", correctedDescription: "Train to the site",
      });
    });
    const [before_, after_] = valuesOfTrace(trace, "correction_approved");
    expect(after_).toMatchObject({ descriptionChanged: true });
    expect(JSON.stringify([before_, after_])).not.toContain("Train");
  });
});

describe("the client charge, as an approval found it", () => {
  it("keeps what was so of an approved request after the line is corrected", async () => {
    const w = await world();
    const { entry, line } = await cost(w);
    const made = await requested(w.pm, entry, { amount: "20.00" });
    expect((await read(w.ceo, `/correction-requests/${made.requestId}`)).data).toMatchObject({
      chargeAfter: { expenseAmount: "20.00", chargeAmount: "18.40", chargeDiffers: true }, chargeStands: true,
    });
    const done = await approved(w.ceo, made.requestId);
    expect(done).toMatchObject({ chargeAfter: null, chargeStands: true, record: { charge: { chargeAmount: "18.40" } } });
    await corrected(w, line!, { kind: "void" });
    const later = (await read(w.ceo, `/correction-requests/${made.requestId}`)).data;
    expect([later.chargeStands, later.record.charge.chargeAmount]).toEqual([true, "0.00"]);
    expect((await approved(w.ceo, made.requestId)).chargeStands).toBe(true);
  });

  it("says no charge stayed behind where the line was already voided, after it is put back", async () => {
    const w = await world();
    const { entry, line } = await cost(w);
    await corrected(w, line!, { kind: "void" });
    const gone = await corrected(w, entry, { kind: "void" });
    expect(gone.chargeStands).toBe(false);
    await corrected(w, line!, { baseSequence: 1, amount: "18.40" });
    expect((await read(w.ceo, `/correction-requests/${gone.requestId}`)).data.chargeStands).toBe(false);
  });
});

describe("hours already exported", () => {
  it("asks that the approver saw it, and flags pay for a change of pay only", async () => {
    const w = await world();
    for (const [hoursAgo, more, flagged] of [[10, { workedSeconds: 1800 }, true], [20, { billableSeconds: 900 }, false]] as const) {
      const { recordId } = await labour(w, hoursAgo);
      const made = await requested(w.pm, recordId, more);
      await exported(w, recordId);
      expect((await read(w.ceo, `/correction-requests/${made.requestId}`)).data.exported).toBe(true);
      expect(refused(await approve(w.ceo, made.requestId))).toEqual([409, "RECORD_CHANGED"]);
      const trace = await traced(() => approved(w.ceo, made.requestId, { exported: true }));
      expect(valuesOfTrace(trace, "CorrectionApproved")[0]!.payFlagged).toBe(flagged);
    }
  });
});

describe("reversing a void, more closely", () => {
  it("leaves out an overlapping entry that is voided", async () => {
    const w = await world();
    const first = await labour(w, 10);
    await corrected(w, first.recordId, { kind: "void" });
    const second = await labour(w, 10, w.jobId, [await uuidOf(first.recordId)]);
    await corrected(w, second.recordId, { kind: "void" });
    const back = await requested(w.pm, first.recordId, { baseSequence: 1, workedSeconds: 3600, billableSeconds: 1800 });
    expect((await read(w.ceo, `/correction-requests/${back.requestId}`)).data.overlaps).toEqual([]);
    await approved(w.ceo, back.requestId);
  });

  it("says that the approver typed the hours, and takes a name sent twice once", async () => {
    const w = await world();
    const shift = {
      shiftId: randomUUID(), workerId: w.worker.userId, startedAt: ago(10), endedAt: ago(9), breakMinutes: 0,
      reason: "The phone was flat",
    };
    await ok(w.ceo, `/jobs/${w.jobId}/shifts`, shift);
    const [typed] = await owner<{ submission_id: string }>(
      "SELECT submission_id FROM review.submissions WHERE shift_id = $1 AND submission_type = 'timesheet'", [shift.shiftId],
    );
    await review(w.pm, "timesheets", typed!.submission_id);
    const [first] = await recordsOf(typed!.submission_id);
    await corrected(w, first!.record_id, { kind: "void" });
    const other = await uuidOf((await labour(w, 10, w.jobId, [typed!.submission_id])).recordId);
    const back = await requested(w.pm, first!.record_id, { baseSequence: 1, workedSeconds: 3600, billableSeconds: 3600 });
    expect((await read(w.ceo, `/correction-requests/${back.requestId}`)).data.confirmedOwnEntry).toBe(true);
    const trace = await traced(async () => {
      const done = await approved(w.ceo, back.requestId, { confirmedOverlaps: [other, other.toUpperCase()] });
      expect(done.confirmedOwnEntry).toBe(true);
    });
    expect(valuesOfTrace(trace, "correction_approved")[1]).toMatchObject({
      confirmedOverlaps: [other], confirmedOwnEntry: true,
    });
  });
});

describe("a finished job and a manager's view", () => {
  it("accepts a manager's request on a closed job", async () => {
    const w = await world();
    const { entry } = await cost(w);
    for (const change of [
      "status = 'active'",
      "status = 'pending_closure', completed_at = now()",
      "status = 'closed', closed_at = now(), closed_by = created_by",
    ]) {
      await owner(`UPDATE operational.jobs SET ${change}, updated_at = now() WHERE job_id = $1`, [w.jobId]);
    }
    await corrected(w, entry, { amount: "20.00" });
  });

  it("shows a manager the CEO's rate request with neither the rate nor any amount", async () => {
    const w = await world();
    const { recordId } = await labour(w, 10);
    const made = await requested(w.ceo, recordId, { rate: NEW_RATE });
    for (const path of ["/correction-requests?status=pending", `/correction-requests/${made.requestId}`]) {
      const body = await read(w.pm, path);
      const [shown] = [body.data].flat();
      expect([shown.valuesHidden, shown.values]).toEqual([true, {}]);
      const text = JSON.stringify(body);
      expect([MARK.test(text), NEW_MARK.test(text), /[Aa]mount"/.test(text)]).toEqual([false, false, false]);
    }
  });
});

describe("a write that fails", () => {
  it("leaves the request waiting and nothing written, whichever write it is", async () => {
    const w = await world();
    const { recordId } = await labour(w, 10);
    const made = await requested(w.pm, recordId, { workedSeconds: 1800 });
    const before = await written(w);
    const failing = [
      (s: { text: string }) => s.text.includes('INSERT INTO "financial"."correction_records"'),
      (s: { values: unknown[] }) => s.values[1] === "correction_approved",
      (s: { values: unknown[] }) => s.values[1] === "AdjustmentRecordCreated",
    ];
    for (const fails of failing) {
      let hit = false;
      await statementsDuring(
        pools.app,
        async () => expect((await approve(w.ceo, made.requestId)).status).toBe(500),
        (statement) => {
          if (hit || !fails(statement as never)) return false;
          hit = true;
          statement.loseReply(new Error("the write is lost"));
          return true;
        },
      );
      expect([hit, await written(w)]).toEqual([true, before]);
    }
    await approved(w.ceo, made.requestId);
  });
});

type Held = readonly [text: string, values: unknown[]];
const workerTime = (w: World): Held => [
  "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
  [`review.worker_time:${w.companyId}:${w.worker.userId}`.toLowerCase()],
];

/**
 * Holds `hold` as the owner and starts each work behind it, each seen to wait before the next, so that
 * they go on in that order.
 */
async function behind(hold: Held, works: readonly (() => Promise<{ status: number; body: Body }>)[]) {
  const waiting = async (holder: number, count: number) => {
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
  };
  const outcomes: Promise<unknown>[] = [];
  await pools.owner.inTransaction(async (client) => {
    const [holder] = (await client.query("SELECT pg_backend_pid() AS pid")).rows as { pid: number }[];
    await client.query(hold[0], hold[1]);
    for (const work of works) {
      outcomes.push(work().then((res) => [res.status, res.body.error?.code]));
      await waiting(holder!.pid, outcomes.length);
    }
  });
  return Promise.all(outcomes);
}

describe("two that overlap for certain", () => {
  const record = (recordId: string): Held => [
    "SELECT 1 FROM financial.records WHERE record_id = $1 FOR NO KEY UPDATE", [recordId],
  ];

  // Two CEOs: one CEO twice would wait on their own user's row, before any lock of the decision.
  it("make one decision of two that are sent at once, whichever is first", async () => {
    const w = await world();
    const second = await user(w.companyId, "ceo");
    for (const [hoursAgo, first, then, answer, corrections] of [
      [10, approve, approve, [200, undefined], 1],
      [20, approve, reject, [409, "ALREADY_DECIDED"], 1],
      [30, reject, approve, [409, "ALREADY_DECIDED"], 0],
    ] as const) {
      const { recordId } = await labour(w, hoursAgo);
      const made = await requested(w.pm, recordId, { workedSeconds: 1800 });
      const before = await written(w);
      expect(await behind(record(recordId), [
        () => first(w.ceo, made.requestId),
        () => then(second, made.requestId),
      ])).toEqual([[200, undefined], answer]);
      const after = await written(w);
      expect([after.decided - before.decided, after.corrections - before.corrections]).toEqual([1, corrections]);
    }
  });

  it("order a reinstatement and an approval of the same worker's hours, whichever is first", async () => {
    for (const approvalFirst of [true, false]) {
      const w = await world();
      const first = await labour(w, 10);
      await corrected(w, first.recordId, { kind: "void" });
      const back = await requested(w.pm, first.recordId, { baseSequence: 1, workedSeconds: 3600, billableSeconds: 1800 });
      const shift = {
        shiftId: randomUUID(), jobId: w.jobId, startedAt: ago(10), endedAt: ago(9), breakMinutes: 0, offlineQueued: false,
      };
      await ok(w.worker, "/workers/me/shifts", shift);
      const [sentAgain] = await owner<{ submission_id: string }>(
        "SELECT submission_id FROM review.submissions WHERE shift_id = $1 AND submission_type = 'timesheet'", [shift.shiftId],
      );
      const id = sentAgain!.submission_id;
      const opening = await call(w.pm, "post", `/review-centre/timesheets/${id}/open`);
      const approval = async () =>
        call(w.pm, "post", `/review-centre/timesheets/${id}/approve`, {
          reviewToken: opening.body.data.reviewToken, confirmedOverlaps: [await uuidOf(first.recordId)],
        });
      const reinstating = () => approve(w.ceo, back.requestId);
      const works = approvalFirst ? [approval, reinstating] : [reinstating, approval];
      expect(await behind(workerTime(w), works)).toEqual(
        approvalFirst ? [[200, undefined], [409, "OVERLAP_NOT_CONFIRMED"]] : [[200, undefined], [200, undefined]],
      );
    }
  });

  it("do not make a rejection or a repeat wait for the worker's time", async () => {
    const w = await world();
    const { recordId } = await labour(w, 10);
    const made = await requested(w.pm, recordId, { workedSeconds: 1800 });
    const other = await labour(w, 20);
    const decided = await requested(w.pm, other.recordId, { workedSeconds: 1800 });
    await approved(w.ceo, decided.requestId);
    await pools.owner.inTransaction(async (client) => {
      await client.query(...(workerTime(w) as [string, unknown[]]));
      expect((await reject(w.ceo, made.requestId)).status).toBe(200);
      expect((await reject(w.ceo, made.requestId)).status).toBe(200);
      expect((await approve(w.ceo, decided.requestId)).status).toBe(200);
    });
  });
});

// ---- With Inventory's real subscriber (4a §4.16), delivered by the outbox worker. ----

/** Runs the worker until nothing waits. An event given up is an `ERROR` line, and fails the test. */
async function drain(): Promise<void> {
  const lost: string[] = [];
  const logger = createLogger({ service: "worker", level: "error", destination: { write: (line) => void lost.push(line) } });
  const registries = buildRegistries({
    modules: [
      createIdentityModule({ provideCeoReentry: true }),
      tenantModule,
      operationalModule,
      createReviewCentreModule(),
      createInventoryModule({ consumeUsage: true }),
      createFinancialNormalizationModule(),
    ],
    process: "worker",
    pool: pools.worker,
    logger,
    nodeEnv: "test",
    appOrigin: "http://localhost:5000",
    emailTransport: noProviderEmailTransport,
  });
  const worker = createOutboxWorker({
    pool: pools.worker,
    runner: registries.runner,
    subscribers: registries.subscribers,
    settings: { maxAttempts: 1, baseBackoffMs: 20, pollIntervalMs: 20, batchSize: 50, staleLockMs: 300000 },
    logger,
  });
  for (let cycle = 0; cycle < 500; cycle += 1) {
    if ((await worker.runOnce()).claimed === 0) return expect(lost).toEqual([]);
  }
  throw new Error("The events were not all handled");
}

/** The usage of a seeded mutation, published as its approval would have. */
async function used(w: World, mutationId: string) {
  const [row] = await owner<Record<string, string>>(
    `SELECT r.job_id, r.worker_id, r.submission_id, m.stock_item_id, m.location_id, m.quantity::text AS quantity
       FROM financial.records r JOIN financial.inventory_mutations m USING (company_id, record_id)
      WHERE r.record_id = $1`,
    [mutationId],
  );
  const context = createExecutionContext({
    companyId: toCompanyId(w.companyId),
    actor: { kind: "user", userId: w.ceo.userId, role: "ceo" },
  });
  await publisher.forModule("financial_normalization")(context, (uow) =>
    uow.events.record({
      eventType: EVENT_CATALOGUE.inventoryMutationCreated.type,
      sourceObjectType: "record",
      sourceObjectId: mutationId,
      jobId: row!.job_id,
      payload: {
        mutationId, jobId: row!.job_id!, workerId: row!.worker_id!, submissionId: row!.submission_id!,
        stockItemId: row!.stock_item_id!, locationId: row!.location_id!, quantity: row!.quantity!,
      },
    }),
  );
}

const level = async (mutationId: string) =>
  (
    await owner<{ quantity: string }>(
      `SELECT l.quantity_available::text AS quantity FROM inventory.stock_levels l
         JOIN financial.inventory_mutations m USING (company_id, stock_item_id, location_id)
        WHERE m.record_id = $1`,
      [mutationId],
    )
  )[0]?.quantity;

/** The events of a correction record that `work` wrote, to publish again. */
async function sentBy(w: World, type: "voidRecordCreated" | "adjustmentRecordCreated", work: () => Promise<unknown>) {
  const name = EVENT_CATALOGUE[type].type;
  const trace = await traced(work);
  const payload = valuesOfTrace(trace, name)[0]!;
  const context = createExecutionContext({
    companyId: toCompanyId(w.companyId),
    actor: { kind: "user", userId: w.ceo.userId, role: "ceo" },
  });
  return () =>
    publisher.forModule("financial_normalization")(context, (uow) =>
      uow.events.record({
        eventType: name,
        sourceObjectType: "correction_record",
        sourceObjectId: payload.correctionId as string,
        jobId: payload.jobId as string,
        payload: payload as Record<string, string>,
      }),
    );
}

/** Seventeen minutes pass for the corrections of a company; no user of the database may do this. */
const aged = (w: World) =>
  asOwner(async (query) => {
    await query("ALTER TABLE financial.correction_records DISABLE TRIGGER USER", []);
    await query(
      "UPDATE financial.correction_records SET approved_at = approved_at - interval '17 minutes' WHERE company_id = $1",
      [w.companyId],
    );
    await query("ALTER TABLE financial.correction_records ENABLE TRIGGER USER", []);
  });

describe("stock corrections, as Inventory applies them", () => {
  it("end a void and a raised quantity in the right level, once, applied before the usage or after it", async () => {
    const w = await world();
    const made = [await usage(w, w.jobId), await usage(w, w.jobId), await usage(w, w.jobId), await usage(w, w.jobId)];
    const [voidFirst, raisedFirst, voidLast, raisedLast] = made.map((one) => one.mutationId) as [
      string, string, string, string,
    ];
    const void_ = (id: string) => corrected(w, id, { kind: "void" });
    const raise = (id: string) => corrected(w, id, { quantity: "4.000" });

    await used(w, voidLast);
    await used(w, raisedLast);
    await drain();
    expect([await level(voidLast), await level(raisedLast)]).toEqual(["-2.500", "-2.500"]);
    const againVoid = await sentBy(w, "voidRecordCreated", () => void_(voidFirst));
    const againRaise = await sentBy(w, "adjustmentRecordCreated", () => raise(raisedFirst));
    await void_(voidLast);
    await raise(raisedLast);
    await drain();
    expect([await level(voidFirst), await level(raisedFirst)]).toEqual(["2.500", "-1.500"]);
    await used(w, voidFirst);
    await used(w, raisedFirst);
    // A second delivery of a correction or of a usage changes nothing.
    await againVoid();
    await againRaise();
    await used(w, voidLast);
    await used(w, raisedLast);
    await drain();
    expect(await Promise.all([voidFirst, raisedFirst, voidLast, raisedLast].map(level))).toEqual([
      "0.000", "-4.000", "0.000", "-4.000",
    ]);
    expect(
      await owner(
        "SELECT quantity FROM inventory.stock_movements WHERE company_id = $1 AND kind = 'correction' ORDER BY quantity",
        [w.companyId],
      ),
    ).toEqual(["-1.500", "-1.500", "2.500", "2.500"].map((quantity) => ({ quantity })));
  });

  it("takes a second correction's change from the first one, listed and applied", async () => {
    const w = await world();
    const theirs = await world();
    await corrected(theirs, (await usage(theirs, theirs.jobId)).mutationId, { kind: "void" });
    await aged(theirs);
    const { mutationId } = await usage(w, w.jobId);
    await used(w, mutationId);
    await drain();
    await corrected(w, mutationId, { quantity: "4.000" });
    await corrected(w, mutationId, { baseSequence: 1, quantity: "3.000" });
    await aged(w);
    const path = "/attention/unapplied-corrections";
    // Another company's, as old and not applied, is not among them.
    const listed = (await read(w.ceo, path)).data;
    expect(listed.map((row: Body) => row.recordId)).toEqual([mutationId, mutationId]);
    await drain();
    expect((await read(w.ceo, path)).data).toEqual([]);
    expect(await level(mutationId)).toBe("-3.000");
  });

  it("lists to the CEO the old corrections the count lacks, those examined a page at a time", async () => {
    const w = await world();
    const { mutationId } = await usage(w, w.jobId);
    const voided = await corrected(w, mutationId, { kind: "void" });
    const { entry } = await cost(w);
    await corrected(w, entry, { description: "Train" });
    const path = "/attention/unapplied-corrections";
    expect((await read(w.ceo, path)).data).toEqual([]);
    await aged(w);
    const [missing] = (await read(w.ceo, path)).data;
    expect((await read(w.ceo, path)).data).toEqual([
      {
        recordId: mutationId, recordType: "inventory_mutation", jobId: w.jobId, approvedAt: missing.approvedAt,
        correctionId: voided.correction.correctionId,
      },
    ]);
    // The newer one moved no stock: its page is empty and goes on.
    const first = await read(w.ceo, `${path}?limit=1`);
    const next = await read(w.ceo, `${path}?limit=1&cursor=${first.pagination.nextCursor}`);
    expect([first.data, next.data.length, next.pagination.nextCursor]).toEqual([[], 1, null]);
    expect((await call(w.pm, "get", `/financial${path}`)).status).toBe(403);
    await drain();
    expect((await read(w.ceo, path)).data).toEqual([]);
  });
});

describe("a listed request", () => {
  const list = async (who: Person, query = "?status=pending") =>
    (await read(who, `/correction-requests${query}`)).data as Body[];
  const workerRef = (w: World) => ({ userId: w.worker.userId, displayName: expect.any(String), archived: false });

  it("says whose record it is and of which job, as the record list does", async () => {
    const w = await world();
    const otherJob = await w.job();
    await owner("UPDATE operational.jobs SET title = 'Repaint', updated_at = now() WHERE job_id = $1", [otherJob]);
    const { recordId } = await labour(w, 10);
    const { entry: direct } = await cost(w, { billable_to_client: false }, {
      is_direct: true, submitter_id: w.ceo.userId,
    }, otherJob, await user(w.companyId, "ceo"));
    await requested(w.pm, recordId, { kind: "void" });
    await requested(w.pm, direct, { kind: "void" });
    for (const who of [w.ceo, w.pm]) {
      expect((await list(who)).map((row) => [row.recordId, row.jobTitle, row.worker, row.values])).toEqual([
        [recordId, "Rewire", workerRef(w), null],
        [direct, "Repaint", null, null],
      ]);
    }
    const records = (await read(w.ceo, "/records")).data as Body[];
    for (const row of await list(w.ceo)) {
      const record = records.find((other) => other.recordId === row.recordId)!;
      expect([row.jobTitle, row.worker]).toEqual([record.jobTitle, record.worker]);
    }
    // Another manager's queue holds none of them.
    expect(await list(w.otherPm)).toEqual([]);
  });

  it("is listed by the same statements for one row and for fifty", async () => {
    const w = await world();
    const otherJob = await w.job();
    const ask = async (i: number) => {
      const { entry } = await cost(w, { billable_to_client: false, amount: `${10 + i}.00` }, {}, i % 2 ? otherJob : w.jobId);
      await requested(w.pm, entry, { kind: "void" });
    };
    const count = async (who: Person) => (await statementsDuring(pools.app, () => list(who))).length;
    await ask(0);
    const one = [await count(w.ceo), await count(w.pm)];
    for (let i = 1; i < 50; i += 1) await ask(i);
    expect((await list(w.ceo)).length).toBe(50);
    expect([await count(w.ceo), await count(w.pm)]).toEqual(one);
  }, 60_000);
});
