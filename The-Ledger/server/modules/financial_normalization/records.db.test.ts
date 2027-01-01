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
  type AuthKeys,
  type TestPools,
} from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { createInventoryModule } from "../inventory";
import { operationalModule } from "../operational";
import { createReviewCentreModule } from "../review_centre";
import { tenantModule } from "../tenant";
import { rolesFor } from "./domain/access-policy";
import { createFinancialNormalizationModule } from "./index";

// Q5-01 to 03 (§4.3, §4.4, §4.6, §6): who reads what of the financial records, against the real
// database. Hours and costs are approved through the real routes. A report cannot be approved and a
// record cannot be corrected yet, so those are written as the owner, with every trigger on.

/** Figures nothing else holds: none may reach a manager's labour record. */
const RATE = "7391.17";
/** The rate in any form it is written (7391.17, 7391.1700, 7391, 739117 in minor units), never a part of an id or of a time. */
const MARK = /(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/;
const NEW_RATE = "8642.31";
const NEW_MARK = /(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)8642(?:3[12])?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/;
const WHY_LESS = "Lunch was taken";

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
  const logger = createLogger({ service: "api", destination: { write: () => undefined } });
  const registries = buildRegistries({
    modules: [
      createIdentityModule({ provideCeoReentry: true }),
      tenantModule,
      operationalModule,
      createReviewCentreModule({ requireApprovalEffects: true }),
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
async function labour(w: World, hoursAgo: number, jobId = w.jobId) {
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
  const opened = await call(w.ceo, "post", `/review-centre/expenses/${id}/open`);
  const { reviewToken } = opened.body.data;
  const approve = (more: object) => call(w.ceo, "post", `/review-centre/expenses/${id}/approve`, { reviewToken, ...more });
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
async function usage(w: World, jobId: string, approvedAt: string | null = null) {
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
      company_id: company, rate_id: randomUUID(), asset_id: assetId, cost_model: "per_hour", cost_rate: "15",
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
      [usageId, "equipment_usage_record", "22.50"],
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
      company_id: company, record_id: usageId, asset_id: assetId, duration_minutes: 90, cost_model: "per_hour",
      cost_rate: "15.00",
    });
  });
  return { mutationId, usageId, itemId, locationId, assetId, submissionId: id };
}

/** A waiting request, by the manager unless stated. */
async function ask(w: World, recordId: string, change: Row = {}): Promise<string> {
  const requestId = randomUUID();
  const [{ n }] = await owner<{ n: number }>(
    "SELECT count(*)::int AS n FROM financial.correction_records WHERE record_id = $1",
    [recordId],
  ) as [{ n: number }];
  await asOwner((query) =>
    insert(query, "financial.correction_requests", {
      company_id: w.companyId, request_id: requestId, record_id: recordId, kind: "void",
      reason: "Entered on the wrong job", base_sequence: n, requested_by: w.pm.userId, ...change,
    }),
  );
  return requestId;
}

/** Approves a waiting request and writes what it makes of the record, as `values` state it. */
async function apply(w: World, requestId: string, recordId: string, values: Row) {
  await asOwner(async (query) => {
    await query(
      `UPDATE financial.correction_requests SET status = 'approved', decided_by = $2, decided_at = clock_timestamp()
        WHERE request_id = $1`,
      [requestId, w.ceo.userId],
    );
    const names = Object.keys(values);
    await query(
      `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind,
         job_id, currency, previous_amount, approved_by, approved_at, ${names.join(", ")})
       SELECT q.company_id, $2, q.request_id, r.record_id, q.base_sequence + 1, q.kind, r.job_id, r.currency,
              coalesce((SELECT corrected_amount FROM financial.correction_records
                         WHERE record_id = r.record_id ORDER BY sequence DESC LIMIT 1), r.amount),
              q.decided_by, q.decided_at, ${names.map((_, i) => `$${i + 3}`).join(", ")}
         FROM financial.correction_requests AS q
         JOIN financial.records AS r ON r.company_id = q.company_id AND r.record_id = q.record_id
        WHERE q.request_id = $1`,
      [requestId, randomUUID(), ...Object.values(values)],
    );
    await query(
      `UPDATE financial.records SET status = CASE q.kind WHEN 'void' THEN 'voided' ELSE 'adjusted' END
         FROM financial.correction_requests AS q WHERE q.request_id = $1 AND financial.records.record_id = q.record_id`,
      [requestId],
    );
  });
}

const BUS = { corrected_category: "travel", corrected_date_incurred: "2026-03-02", corrected_description: "Bus" };
const voidCost = async (w: World, entry: string) =>
  apply(w, await ask(w, entry, { requested_by: w.ceo.userId }), entry, { corrected_amount: "0.00", ...BUS });
const setLine = async (w: World, line: string, amount: string) =>
  apply(w, await ask(w, line, { kind: "adjustment", new_amount: amount }), line, { corrected_amount: amount });

/** A request approved with what it makes of the record, asked by the CEO. */
const correct = async (w: World, recordId: string, asked: Row, made: Row) =>
  apply(w, await ask(w, recordId, { kind: "adjustment", requested_by: w.ceo.userId, ...asked }), recordId, made);
const voided = async (w: World, recordId: string, kept: Row) =>
  apply(w, await ask(w, recordId, { requested_by: w.ceo.userId }), recordId, { corrected_amount: "0.00", ...kept });
const reject = (requestId: string, by: Person) =>
  owner(
    `UPDATE financial.correction_requests SET status = 'rejected', decided_by = $2, decided_at = clock_timestamp(),
       decision_note = 'It was on this job' WHERE request_id = $1`,
    [requestId, by.userId],
  );

/** Every key and every text of an answer, at any depth. */
function everything(value: unknown, keys: Set<string> = new Set(), texts: string[] = []) {
  if (Array.isArray(value)) value.forEach((item) => everything(item, keys, texts));
  else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      keys.add(key);
      everything(item, keys, texts);
    }
  } else texts.push(String(value));
  return { keys, texts };
}

const ids = (body: Body): string[] => body.data.map((record: Body) => record.recordId);

/** The statements an answer sends to the module's own tables and to those its neighbours read for it. */
async function sentFor(who: Person, path: string): Promise<string[]> {
  const sent = await statementsDuring(pools.app, async () => void (await read(who, path)));
  // Without the platform's own check of the session.
  return sent
    .map((statement) => statement.text)
    .filter((text) => /"?(financial|operational|inventory)"?\.|display_name|user_roles/.test(text) && !text.includes('"sessions"'));
}

describe("what a manager and the CEO read", () => {
  it("shows a labour record whole to the CEO, and to a manager hours and no figure of pay", async () => {
    const w = await world();
    const hours = await labour(w, 6);
    // A rate corrected by the CEO, then a request of hours and a rate, still waiting.
    await correct(w, hours.recordId, { new_unit_value: NEW_RATE }, {
      corrected_amount: NEW_RATE, corrected_quantity: 1800, corrected_unit_value: NEW_RATE, corrected_worked_seconds: 3600,
    });
    const waiting = await ask(w, hours.recordId, {
      kind: "adjustment", new_unit_value: NEW_RATE.replace("31", "32"), new_worked_seconds: 5400, new_quantity: 3600,
      requested_by: w.ceo.userId,
    });

    const ceo = (await read(w.ceo, `/records/${hours.recordId}`)).data;
    expect(ceo).toMatchObject({
      recordType: "timesheet_entry", jobId: w.jobId, jobTitle: "Rewire", originalAmount: RATE,
      currentAmount: NEW_RATE, status: "adjusted", sequence: 1, pendingRequestId: waiting, payrollRecordId: null,
      isDirect: false, addedBy: null, charge: null, worker: { userId: w.worker.userId, archived: false },
      approvedBy: { userId: w.pm.userId, displayName: "Ada", archived: false },
      detail: {
        rate: RATE, rateSource: "worker_profile", billableAdjustmentReason: WHY_LESS, classification: "employee",
        workedSeconds: 3600, billableSeconds: 1800,
      },
      current: { workedSeconds: 3600, billableSeconds: 1800, rate: NEW_RATE },
      corrections: [
        {
          previousAmount: RATE, correctedAmount: NEW_RATE, delta: "1251.14", correctedUnitValue: NEW_RATE,
          correctedQuantity: 1800, correctedWorkedSeconds: 3600, previousCategory: null, approvedBy: { userId: w.ceo.userId },
        },
      ],
      requests: [
        { values: { rate: NEW_RATE }, status: "approved", decidedBy: { userId: w.ceo.userId } },
        { values: { rate: "8642.32", workedSeconds: 5400, billableSeconds: 3600 }, status: "pending", decidedBy: null },
      ],
    });
    expect(ceo.requests[0]).not.toHaveProperty("valuesHidden");

    // A classification changed since the approval is not shown: the record's frozen one is. A worker who
    // has left is still named.
    await owner("UPDATE operational.worker_profiles SET classification = 'contractor' WHERE user_id = $1", [
      w.worker.userId,
    ]);
    await owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [
      w.worker.userId,
    ]);
    const detail = (await read(w.pm, `/records/${hours.recordId}`)).data;
    expect(detail).toMatchObject({
      worker: { userId: w.worker.userId, displayName: "Ada", archived: true },
      detail: { classification: "employee", billableSeconds: 1800 },
      current: { billableSeconds: 1800, workedSeconds: 3600 },
      corrections: [{ correctedQuantity: 1800, correctedWorkedSeconds: 3600 }],
      requests: [
        { values: {}, valuesHidden: true },
        { values: { workedSeconds: 5400, billableSeconds: 3600 }, valuesHidden: true },
      ],
    });
    const list = await read(w.pm, "/records");
    for (const body of [detail, ...list.data]) {
      const { keys, texts } = everything(body);
      expect(
        [
          "originalAmount", "currentAmount", "previousAmount", "correctedAmount", "delta", "rate", "unitValue",
          "correctedUnitValue", "rateSource", "billableAdjustmentReason", "payrollRecordId", "exported",
        ].filter((key) => keys.has(key)),
      ).toEqual([]);
      const all = texts.join("|");
      expect([MARK.test(all), NEW_MARK.test(all), all.includes("1251.14"), all.includes(WHY_LESS)]).toEqual([false, false, false, false]);
    }
  });

  it("shows a manager unit costs, rates of equipment and costs whole, with the names of what was used", async () => {
    const w = await world();
    const { mutationId, usageId, itemId, locationId, assetId } = await usage(w, w.jobId);
    const spent = await cost(w);
    const direct = await cost(w, { amount: "50.00" }, { is_direct: true, submitter_id: w.ceo.userId });

    expect((await read(w.pm, `/records/${mutationId}`)).data).toMatchObject({
      originalAmount: "3.75", currentAmount: "3.75",
      detail: {
        stockItemId: itemId, stockItemName: `Bleach ${itemId}`, quantity: "2.500", unit: "litre", locationId,
        locationName: `Depot ${locationId}`, unitCost: "1.5000",
      },
      current: { quantity: "2.500", unitCost: "1.5000" },
    });
    expect((await read(w.pm, `/records/${usageId}`)).data).toMatchObject({
      currentAmount: "22.50",
      detail: { assetId, assetName: `Scrubber ${assetId}`, durationMinutes: 90, costModel: "per_hour", costRate: "15.00" },
      current: { durationMinutes: 90, costRate: "15.00" },
    });
    expect((await read(w.pm, `/records/${spent.entry}`)).data).toMatchObject({
      current: { category: "travel", dateIncurred: "2026-03-02", description: "Bus" },
      charge: {
        expenseRecordId: spent.entry, expenseAmount: "18.40", lineRecordId: spent.line, chargeAmount: "18.40",
        chargeDiffers: false,
      },
    });
    expect((await read(w.pm, `/records/${direct.line}`)).data).toMatchObject({
      worker: null, isDirect: true, addedBy: { userId: w.ceo.userId }, current: null,
      detail: { sourceRecordId: direct.entry, inclusionStatus: "pending_inclusion" },
    });
    expect(ids(await read(w.ceo, "/records"))).toHaveLength(6);
  });

  it("reads back the requests and corrections of each kind, after a void too", async () => {
    const w = await world();
    const hours = await labour(w, 6);
    const { mutationId, usageId } = await usage(w, w.jobId);
    const spent = await cost(w);
    const line = spent.line!;

    // Stock: a rejected request, a void, and then put back.
    await reject(await ask(w, mutationId), w.ceo);
    await voided(w, mutationId, { corrected_quantity: "0", corrected_unit_value: "1.5" });
    await correct(w, mutationId, { new_quantity: "3" }, {
      corrected_amount: "4.50", corrected_quantity: "3", corrected_unit_value: "1.5",
    });
    const stock = (await read(w.ceo, `/records/${mutationId}`)).data;
    expect(stock).toMatchObject({
      status: "adjusted", sequence: 2, currentAmount: "4.50", current: { quantity: "3.000", unitCost: "1.5000" },
      requests: [
        { status: "rejected", kind: "void", values: null, decisionNote: "It was on this job" },
        { kind: "void", values: null, status: "approved" },
        { kind: "adjustment", values: { quantity: "3.000" } },
      ],
      corrections: [
        { kind: "void", correctedQuantity: "0.000", correctedUnitValue: "1.5000", delta: "-3.75" },
        { kind: "adjustment", previousAmount: "0.00", correctedAmount: "4.50", correctedQuantity: "3.000" },
      ],
    });
    expect((await read(w.ceo, "/records?status=adjusted")).data[0]).toMatchObject({ current: stock.current });
    // Voided, the list and the record agree.
    await voided(w, mutationId, { corrected_quantity: "0", corrected_unit_value: "1.5" });
    const gone = { status: "voided", sequence: 3, currentAmount: "0.00", current: { quantity: "0.000", unitCost: "1.5000" } };
    expect((await read(w.ceo, `/records/${mutationId}`)).data).toMatchObject(gone);
    expect((await read(w.ceo, "/records?status=voided")).data).toMatchObject([gone]);

    await correct(w, usageId, { new_quantity: 120, new_unit_value: "18" }, {
      corrected_amount: "36.00", corrected_quantity: 120, corrected_unit_value: "18",
    });
    expect((await read(w.ceo, `/records/${usageId}`)).data).toMatchObject({
      current: { durationMinutes: 120, costRate: "18.00" },
      requests: [{ recordType: "equipment_usage_record", values: { durationMinutes: 120, costRate: "18.00" } }],
      corrections: [{ correctedQuantity: 120, correctedUnitValue: "18.00" }],
    });

    // A cost's earlier facts are walked from the record as approved.
    await correct(w, spent.entry, { new_amount: "20.00", new_category: "materials" }, {
      corrected_amount: "20.00", corrected_category: "materials", corrected_date_incurred: "2026-03-02",
      corrected_description: "Bus",
    });
    await correct(w, spent.entry, { new_description: "Glue", new_date_incurred: "2026-03-01" }, {
      corrected_amount: "20.00", corrected_category: "materials", corrected_date_incurred: "2026-03-01",
      corrected_description: "Glue",
    });
    expect((await read(w.pm, `/records/${spent.entry}`)).data).toMatchObject({
      current: { category: "materials", dateIncurred: "2026-03-01", description: "Glue" },
      requests: [
        { values: { amount: "20.00", category: "materials" }, valuesHidden: false },
        { values: { description: "Glue", dateIncurred: "2026-03-01" } },
      ],
      corrections: [
        { previousCategory: "travel", correctedCategory: "materials", previousDescription: "Bus", correctedDescription: "Bus" },
        {
          previousCategory: "materials", previousDateIncurred: "2026-03-02", correctedDateIncurred: "2026-03-01",
          previousDescription: "Bus", correctedDescription: "Glue", correctedQuantity: null, correctedUnitValue: null,
        },
      ],
    });

    await setLine(w, line, "25.00");
    expect((await read(w.pm, `/records/${line}`)).data).toMatchObject({
      currentAmount: "25.00", current: null,
      requests: [{ recordType: "invoice_line_item", values: { amount: "25.00" } }],
      corrections: [{ correctedAmount: "25.00", correctedQuantity: null }],
    });

    await voided(w, hours.recordId, { corrected_quantity: 0, corrected_unit_value: RATE, corrected_worked_seconds: 0 });
    expect((await read(w.ceo, `/records/${hours.recordId}`)).data).toMatchObject({
      status: "voided", currentAmount: "0.00", current: { workedSeconds: 0, billableSeconds: 0, rate: RATE },
      requests: [{ recordType: "timesheet_entry", values: null }],
      corrections: [{ kind: "void", correctedWorkedSeconds: 0 }],
    });
  });

  it("leaves every figure of stock and equipment out for a role the policy does not show unit costs", async () => {
    const w = await world();
    const { mutationId, usageId } = await usage(w, w.jobId);
    await correct(w, mutationId, { new_unit_value: "7391.1700" }, {
      corrected_amount: "18477.93", corrected_quantity: "2.5", corrected_unit_value: "7391.17",
    });
    await ask(w, usageId, { kind: "adjustment", new_unit_value: RATE, requested_by: w.ceo.userId });
    const roles = rolesFor("seeUnitCosts") as string[];
    const before = [...roles];
    roles.splice(0, roles.length, "ceo");
    try {
      const bodies = [
        (await read(w.pm, `/records/${mutationId}`)).data,
        (await read(w.pm, `/records/${usageId}`)).data,
        ...(await read(w.pm, "/records")).data,
      ];
      for (const body of bodies) {
        const { keys, texts } = everything(body);
        expect(
          [
            "originalAmount", "currentAmount", "previousAmount", "correctedAmount", "delta", "unitCost", "costRate",
            "correctedUnitValue",
          ].filter((key) => keys.has(key)),
        ).toEqual([]);
        expect(texts.join("|")).not.toMatch(MARK);
      }
      expect(bodies[0]).toMatchObject({ current: { quantity: "2.500" }, requests: [{ values: {}, valuesHidden: true }] });
      expect(bodies[1]).toMatchObject({ current: { durationMinutes: 90 }, requests: [{ values: {}, valuesHidden: true }] });
    } finally {
      roles.splice(0, roles.length, ...before);
    }
    expect((await read(w.pm, `/records/${mutationId}`)).data.current.unitCost).toBe("7391.1700");
  });

  it("sums current amounts by currency, the same for the CEO and the job's manager", async () => {
    const w = await world();
    const hours = await labour(w, 6);
    await labour(w, 9);
    await usage(w, w.jobId);
    const spent = await cost(w);
    await cost(w, { billable_to_client: false, amount: "10.00" });
    await cost(w, { amount: "50.00" }, { is_direct: true, submitter_id: w.ceo.userId });
    await cost(w, { amount: "7.00", currency: "EUR" });
    // Waiting hours are not counted.
    await ok(w.worker, "/workers/me/shifts", {
      shiftId: randomUUID(), jobId: w.jobId, startedAt: ago(12), endedAt: ago(11), breakMinutes: 0, offlineQueued: false,
    });
    await voidCost(w, spent.entry);
    await setLine(w, spent.line!, "30.00");
    await apply(
      w,
      await ask(w, hours.recordId, { kind: "adjustment", new_worked_seconds: 7200, requested_by: w.ceo.userId }),
      hours.recordId,
      { corrected_amount: "14782.34", corrected_quantity: 1800, corrected_unit_value: RATE, corrected_worked_seconds: 7200 },
    );
    await ask(w, hours.recordId, { requested_by: w.ceo.userId });

    const expected = {
      jobId: w.jobId, currency: "GBP", labourCost: "22173.51", expenseCost: "60.00", materialsCost: "3.75",
      equipmentCost: "22.50", totalCost: "22259.76", rechargedExpenses: "80.00", notYetInvoiced: "80.00",
      margin: null, marginPercent: null, marginUnavailableReason: "no_invoiced_line",
      otherCurrencies: [{ currency: "EUR", expenseCost: "7.00", rechargedExpenses: "7.00" }], pendingRequests: 1,
    };
    expect((await read(w.ceo, `/jobs/${w.jobId}/totals`)).data).toEqual(expected);
    expect((await read(w.pm, `/jobs/${w.jobId}/totals`)).data).toEqual(expected);
    // A job with no record answers zeros.
    expect((await read(w.ceo, `/jobs/${await w.job()}/totals`)).data).toMatchObject({
      totalCost: "0.00", pendingRequests: 0, otherCurrencies: [],
    });
    expect(await sentFor(w.pm, `/jobs/${w.jobId}/totals`)).toHaveLength(2);
  });

  it("sums very large amounts to the penny", async () => {
    const w = await world();
    const huge = "9999999999999999999999999.99";
    for (const made of [await cost(w), await cost(w)]) await setLine(w, made.line!, huge);
    expect((await read(w.ceo, `/jobs/${w.jobId}/totals`)).data).toMatchObject({
      rechargedExpenses: "19999999999999999999999999.98", notYetInvoiced: "19999999999999999999999999.98",
    });
  });
});

describe("who reaches a record", () => {
  it("is the CEO, and the job's manager of now; anyone else is told nothing is there", async () => {
    const w = await world();
    const theirs = await w.job(w.otherPm);
    const mine = await cost(w);
    const other = await cost(w, {}, {}, theirs);
    const unknown = randomUUID();

    for (const [path, missing] of [
      [`/records/${other.entry}`, `/records/${unknown}`],
      [`/jobs/${theirs}/totals`, `/jobs/${unknown}/totals`],
      [`/records?jobId=${theirs}`, `/records?jobId=${unknown}`],
    ] as const) {
      const [outside, absent] = [await call(w.pm, "get", `/financial${path}`), await call(w.pm, "get", `/financial${missing}`)];
      expect([outside.status, absent.status]).toEqual([404, 404]);
      const { requestId: _a, ...one } = outside.body.error;
      const { requestId: _b, ...two } = absent.body.error;
      expect(one).toEqual(two);
      expect(await status(w.ceo, missing)).toBe(404);
    }
    expect(ids(await read(w.pm, "/records")).sort()).toEqual([mine.entry, mine.line].sort());
    expect(ids(await read(w.ceo, "/records"))).toHaveLength(4);

    // The job passes to the other manager: its records follow.
    await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [
      w.jobId, w.otherPm.userId,
    ]);
    expect([await status(w.pm, `/records/${mine.entry}`), await status(w.otherPm, `/records/${mine.entry}`)]).toEqual([
      404, 200,
    ]);
    expect(ids(await read(w.pm, "/records"))).toEqual([]);

    // Another company's ids are as unknown ones.
    const b = await world();
    for (const path of [`/records/${mine.entry}`, `/jobs/${w.jobId}/totals`, `/records?jobId=${w.jobId}`]) {
      expect(await status(b.ceo, path)).toBe(404);
    }
    expect(ids(await read(b.ceo, `/records?workerId=${w.worker.userId}`))).toEqual([]);
    expect(ids(await read(b.ceo, "/records"))).toEqual([]);
  });

  it("refuses a worker before any read, and a manager what is the CEO's", async () => {
    const w = await world();
    const mine = await cost(w);
    for (const path of ["/records", `/records/${mine.entry}`, `/jobs/${w.jobId}/totals`, "/records?nonsense=1"]) {
      let answered = 0;
      const sent = await statementsDuring(pools.app, async () => void (answered = await status(w.worker, path)));
      expect([path, answered]).toEqual([path, 403]);
      expect(sent.filter((statement) => /financial|operational/.test(statement.text))).toEqual([]);
    }
    expect(await status(w.pm, `/records?payrollRecordId=${randomUUID()}`)).toBe(403);
    expect(await status(w.pm, "/records?payrollRecordId=nonsense")).toBe(403);
    expect(ids(await read(w.ceo, `/records?payrollRecordId=${randomUUID()}`))).toEqual([]);
    for (const query of ["type=x", "status=x", "jobId=x", "chargeDiffers=false", "limit=0", "cursor=x", "nonsense=1"]) {
      expect([query, await status(w.ceo, `/records?${query}`)]).toEqual([query, 400]);
    }
    expect(await status(w.ceo, "/records/x")).toBe(400);
    expect(await status(w.ceo, `/records/${mine.entry}?x=1`)).toBe(400);
  });
});

describe("the list", () => {
  it("walks newest first, to the microsecond, without gap or repeat when a row is added", async () => {
    const w = await world();
    // Four costs approved at chosen times: two equal, two a microsecond apart.
    const at = [
      "2026-05-01T10:00:00.000001Z", "2026-05-01T10:00:00.000002Z", "2026-05-01T10:00:00.000002Z",
      "2026-05-01T10:00:00.000003Z",
    ];
    const made: { id: string; at: string }[] = [];
    for (const time of at) {
      const [id, recordId] = [randomUUID(), randomUUID()];
      await asOwner(async (query) => {
        await insert(query, "review.submissions", {
          company_id: w.companyId, submission_id: id, submission_type: "expense", job_id: w.jobId,
          submitter_id: w.worker.userId, requires_ceo: false,
        });
        await insert(query, "review.expense_submissions", {
          company_id: w.companyId, submission_id: id, amount: "1.00", currency: "GBP", category: "travel",
          date_incurred: "2026-03-02", description: "Bus", billable_to_client: false,
        });
        await query(
          "UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $2 WHERE submission_id = $1",
          [id, w.ceo.userId],
        );
        await query(
          "UPDATE review.submissions SET status = 'approved', decided_by = $2, decided_at = $3 WHERE submission_id = $1",
          [id, w.ceo.userId, time],
        );
        await query(
          `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no,
             worker_id, amount, currency, approved_by, approved_at)
           SELECT company_id, $2, 'expense_entry', job_id, submission_id, 0, submitter_id, 1.00, 'GBP', decided_by,
                  decided_at FROM review.submissions WHERE submission_id = $1`,
          [id, recordId],
        );
        await insert(query, "financial.expense_entries", {
          company_id: w.companyId, record_id: recordId, category: "travel", date_incurred: "2026-03-02",
          description: "Bus", billable_to_client: false,
        });
      });
      made.push({ id: recordId, at: time });
    }
    const expected = [...made].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)).map((r) => r.id);

    const walked: string[] = [];
    let cursor: string | null = null;
    let added: string | null = null;
    do {
      const body: Body = await read(w.pm, `/records?limit=1${cursor === null ? "" : `&cursor=${cursor}`}`);
      walked.push(...ids(body));
      cursor = body.pagination.nextCursor;
      added ??= (await cost(w, { billable_to_client: false })).entry;
    } while (cursor !== null);
    expect(walked).toEqual(expected);
    expect(ids(await read(w.pm, "/records"))).toEqual([added, ...expected]);
    // A time that is none never reaches the database's cast.
    const of = (approvedAt: string) =>
      Buffer.from(JSON.stringify({ approvedAt, recordId: randomUUID() })).toString("base64url");
    for (const time of ["2026-02-30T10:00:00.000001Z", "0000-01-01T00:00:00.000000Z", "2026-05-01T25:00:00.000000Z"]) {
      expect([time, await status(w.pm, `/records?cursor=${of(time)}`)]).toEqual([time, 400]);
    }
    expect(await status(w.pm, `/records?cursor=${of("2028-02-29T23:59:59.999999Z")}`)).toBe(200);
  });

  it("filters, and lists a differing cost and charge once each whichever side was changed", async () => {
    const w = await world();
    const theirs = await w.job(w.otherPm);
    const hours = await labour(w, 6);
    const first = await cost(w);
    const second = await cost(w);
    const elsewhere = await cost(w, {}, {}, theirs);
    await cost(w, { billable_to_client: false });
    const differing = async (who: Person, more = "") => ids(await read(who, `/records?chargeDiffers=true${more}`)).sort();
    const pair = (made: { entry: string; line: string | null }) => [made.entry, made.line!].sort();
    expect(await differing(w.ceo)).toEqual([]);

    // The cost voided, the line left: both are listed, the line still normalized.
    await voidCost(w, first.entry);
    expect(await differing(w.ceo)).toEqual(pair(first));
    expect(await differing(w.ceo, "&type=invoice_line_item")).toEqual([first.line]);
    expect(await differing(w.ceo, "&status=normalized")).toEqual([first.line]);
    expect(await differing(w.ceo, "&status=voided")).toEqual([first.entry]);
    expect((await read(w.pm, `/records/${first.line}`)).data.charge).toMatchObject({
      expenseAmount: "0.00", chargeAmount: "18.40", chargeDiffers: true,
    });
    // The line voided too: equal again.
    await apply(w, await ask(w, first.line!), first.line!, { corrected_amount: "0.00" });
    expect(await differing(w.ceo)).toEqual([]);
    // The lines' amounts alone changed: each pair differs.
    await setLine(w, second.line!, "20.00");
    await setLine(w, elsewhere.line!, "99.00");
    expect(await differing(w.ceo)).toEqual([...pair(second), ...pair(elsewhere)].sort());
    expect(await differing(w.ceo, `&jobId=${theirs}`)).toEqual(pair(elsewhere));
    expect(await differing(w.pm)).toEqual(pair(second));
    expect(await differing(w.otherPm)).toEqual(pair(elsewhere));
    const walked = [];
    let cursor: string | null = null;
    do {
      const body: Body = await read(w.pm, `/records?chargeDiffers=true&limit=1${cursor === null ? "" : `&cursor=${cursor}`}`);
      walked.push(...ids(body));
      cursor = body.pagination.nextCursor;
    } while (cursor !== null);
    expect(walked.sort()).toEqual(pair(second));
    await setLine(w, second.line!, "18.40");
    expect(await differing(w.pm)).toEqual([]);

    expect(ids(await read(w.ceo, "/records?type=timesheet_entry"))).toEqual([hours.recordId]);
    expect(ids(await read(w.ceo, `/records?jobId=${theirs}`)).sort()).toEqual(pair(elsewhere));
    expect(ids(await read(w.ceo, `/records?workerId=${w.worker.userId}`))).toHaveLength(8);
    expect(ids(await read(w.ceo, `/records?workerId=${w.ceo.userId}`))).toEqual([]);
    expect(ids(await read(w.ceo, "/records?status=voided")).sort()).toEqual(pair(first));
  });

  it("sends as many statements for one row as for a page of several jobs", async () => {
    const w = await world();
    const first = await usage(w, w.jobId);
    await cost(w);
    const one = await sentFor(w.pm, "/records?limit=1");
    const second = await w.job();
    await usage(w, second);
    await cost(w, {}, {}, second);
    const many = await sentFor(w.pm, "/records");
    // The manager's jobs, the records, the titles, the names and contexts of people; then a name read for
    // each kind of thing on the page.
    expect([one.length, many.length]).toEqual([5, 8]);
    expect((await sentFor(w.ceo, "/records")).length).toBe(7);
    expect((await read(w.pm, "/records")).data).toHaveLength(8);
    // The record, its job, its chain, two reads of its people; then the item and the place of a stock record.
    expect((await sentFor(w.pm, `/records/${first.mutationId}`)).length).toBe(7);
  });
});

/** What the worker writes when it takes an approved usage off the count. */
async function applied(
  w: World,
  made: Awaited<ReturnType<typeof usage>>,
  quantity = "2.500",
  durationMinutes = 90,
) {
  const company = { company_id: w.companyId, job_id: w.jobId, worker_id: w.worker.userId, submission_id: made.submissionId };
  await asOwner(async (query) => {
    await insert(query, "inventory.stock_movements", {
      ...company, movement_id: randomUUID(), kind: "usage", stock_item_id: made.itemId, location_id: made.locationId,
      quantity: `-${quantity}`, source_mutation_id: made.mutationId,
    });
    await insert(query, "inventory.asset_usage", {
      ...company, equipment_record_id: made.usageId, asset_id: made.assetId, duration_minutes: durationMinutes,
    });
  });
}

describe("usage that never reached the count", () => {
  it("is what Inventory lacks or holds differently, of the records old enough, by those examined", async () => {
    const w = await world();
    const missing = await usage(w, w.jobId, ago(5));
    const differing = await usage(w, w.jobId, ago(4));
    const counted = await usage(w, w.jobId, ago(3));
    await usage(w, w.jobId);
    await applied(w, counted);
    await applied(w, differing, "2.000", 60);
    await cost(w);

    const path = "/attention/unapplied-usage";
    const both = (made: { mutationId: string; usageId: string }) => [made.mutationId, made.usageId].sort();
    const all = (await read(w.ceo, path)).data;
    expect(all.map((row: Body) => row.recordId).sort()).toEqual([...both(differing), ...both(missing)].sort());
    expect(all[0]).toEqual({
      recordId: expect.any(String), recordType: expect.any(String), jobId: w.jobId, approvedAt: ago(4),
    });
    expect(all.filter((row: Body) => row.recordType === "inventory_mutation")).toHaveLength(2);

    // `limit` is the number examined: the newest two are counted, so the first page is empty and goes on.
    const pages: string[][] = [];
    let cursor: string | null = null;
    do {
      const body: Body = await read(w.ceo, `${path}?limit=2${cursor === null ? "" : `&cursor=${cursor}`}`);
      pages.push(ids(body).sort());
      cursor = body.pagination.nextCursor;
    } while (cursor !== null);
    expect(pages).toEqual([[], both(differing), both(missing)]);
    // The records, then Inventory's one read of each kind.
    expect(await sentFor(w.ceo, path)).toHaveLength(3);

    for (const who of [w.pm, w.worker]) {
      let answered = 0;
      const sent = await statementsDuring(pools.app, async () => void (answered = await status(who, path)));
      expect(answered).toBe(403);
      expect(sent.filter((statement) => /financial|inventory/.test(statement.text))).toEqual([]);
    }
    expect((await read((await world()).ceo, path)).data).toEqual([]);
    expect([await status(w.ceo, `${path}?jobId=${w.jobId}`), await status(w.ceo, `${path}?limit=201`)]).toEqual([400, 400]);
  });
});
