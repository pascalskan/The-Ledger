import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppError, bind, type ModuleRegistration, type UnitOfWork } from "../../platform";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import {
  buildRegistries,
  createApiApp,
  createExecutionContext,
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
  toCompanyId,
  type AuthKeys,
  type TestPools,
} from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { tenantModule } from "../tenant";
import { seedCatalogued } from "./catalogue-fixture.test";
import {
  approvalEffectsPort,
  ApprovalRefused,
  createReviewCentreModule,
  readApprovalForEffects,
  type ApprovalEffects,
  type UsageCatalogue,
} from "./index";

// UC4-08 against the real database and through real HTTP (§4.7): approval, its inputs, what the port
// is given and answers, and the races, each with a transaction held open. The effects port is bound by
// a test module, so the platform's wrapper runs. The entries and the event are in approval.test.ts.

/** A rate nothing else holds. */
const RATE = "7391.17";
const usageCatalogue: UsageCatalogue = {
  resolveStock: async () => [],
  resolveAssets: async () => [],
  describeUsage: async (_uow, { stockItemIds, assetIds }) => ({
    stock: stockItemIds.map((id) => ({ id, name: "Cable", unit: "m", status: "active" as const })),
    assets: assetIds.map((id) => ({ id, name: "Saw", status: "assigned" as const, assignment: "here" as const })),
  }),
  suggestStockLocations: async () => [],
  judgeNamedLocations: async () => null,
};

const record = (recordType: string) => ({ recordType, recordId: randomUUID() });

interface Call {
  readonly method: keyof ApprovalEffects;
  readonly input: Record<string, unknown> & { readonly submissionId: string };
  /** What `readApprovalForEffects` answered inside the approval. */
  readonly read: unknown;
}
const calls: Call[] = [];
const callsFor = (id: string) => calls.filter((made) => made.input.submissionId === id);
/** For one submission: may change the answer, wait or throw. */
const plans = new Map<string, (answer: unknown) => unknown>();

async function answered(method: keyof ApprovalEffects, uow: UnitOfWork, input: Call["input"], answer: unknown) {
  calls.push({ method, input, read: await readApprovalForEffects(uow, input.submissionId) });
  return (plans.get(input.submissionId)?.(answer) ?? answer) as never;
}

const effects: ApprovalEffects = {
  timesheetApproved: (uow, input) =>
    answered("timesheetApproved", uow, input as never, [record("timesheet_entry")]),
  expenseApproved: (uow, input) =>
    answered("expenseApproved", uow, input as never, [
      record("expense_entry"),
      ...(input.billableToClient ? [record("invoice_line_item")] : []),
    ]),
  reportApproved: (uow, input) =>
    answered("reportApproved", uow, input as never, {
      records: [
        ...input.stockLines.map(() => record("inventory_mutation")),
        ...input.equipmentLines.map(() => record("equipment_usage_record")),
      ],
      applied: {
        stockLines: input.stockLines.map((line) => ({
          lineNo: line.lineNo, locationId: line.locationId ?? randomUUID(), locationName: "Store",
          unitCost: "4321.99", currency: "GBP",
        })),
        equipmentLines: input.equipmentLines.map((line) => ({
          lineNo: line.lineNo, costModel: "per_hour", costRate: "8765.43", currency: "GBP",
        })),
      },
    }),
};

/** What a port writes before it fails. */
const EFFECT_ENTRY = "test_effect_written";
const finance: ModuleRegistration = {
  name: "financial_normalization",
  auditEntryTypes: [{ type: EFFECT_ENTRY, jobRequired: false }],
  providesPorts: [bind(approvalEffectsPort, () => effects)],
};

let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
/** The production wiring: no provider of the port. */
let bare: ReturnType<typeof createApiApp>;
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
  const logger = createLogger({ service: "api", level: "fatal" });
  const build = (provided: boolean) => {
    const registries = buildRegistries({
      modules: [
        createIdentityModule({ provideCeoReentry: true }), tenantModule, operationalModule,
        createReviewCentreModule({ usageCatalogue, requireApprovalEffects: provided }),
        ...(provided ? [finance] : []),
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
  app = build(true);
  bare = build(false);
});
afterAll(async () => {
  await pools.end();
});
beforeEach(() => {
  calls.length = 0;
  plans.clear();
});

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };

async function owner<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}

async function call(who: Person, method: "get" | "post", path: string, body?: object) {
  return (await signedIn(who, method, path, body))();
}

/** The request with its session made, so that it can be sent while something is held. */
async function signedIn(who: Person, method: "get" | "post", path: string, body?: object, target = app) {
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
  return () => (body === undefined ? request : request.send(body));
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

/** An expense with a receipt that has arrived, or only been declared. */
async function withReceipt(w: World, arrived: boolean) {
  const id = randomUUID();
  const fileId = randomUUID();
  await pools.owner.inTransaction(async (client) => {
    await client.query(
      `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, requires_ceo)
       VALUES ($1, $2, 'expense', $3, $4, false)`,
      [w.companyId, id, w.jobId, w.worker.userId],
    );
    await client.query(
      `INSERT INTO review.expense_submissions (company_id, submission_id, amount, category, date_incurred, description)
       VALUES ($1, $2, '40.00', 'travel', '2026-03-04', 'Train')`,
      [w.companyId, id],
    );
    await client.query(
      `INSERT INTO review.files (company_id, file_id, submission_id, purpose, position, content_type, byte_size,
                                 uploaded_by)
       VALUES ($1, $2, $3, 'receipt', 1, 'image/jpeg', 10, $4)`,
      [w.companyId, fileId, id, w.worker.userId],
    );
    if (arrived) {
      await client.query("UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1", [
        fileId,
        `${w.companyId}/files/${randomUUID()}`,
      ]);
    }
  });
  return { id, fileId };
}

const get = async (who: Person, path: string) => {
  const res = await call(who, "get", `/review-centre${path}`);
  return { status: res.status, body: res.body, data: res.body.data, code: res.body.error?.code as string | undefined };
};
const post = async (who: Person, path: string, body?: object) => {
  const res = await call(who, "post", `/review-centre${path}`, body);
  return { status: res.status, data: res.body.data, code: res.body.error?.code as string | undefined };
};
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
const KIND = { timesheet: "timesheets", report: "reports", expense: "expenses" } as const;
type Kind = keyof typeof KIND;

/** Opens as this reviewer, and gives the token of what they were shown. */
async function opened(who: Person, kind: Kind, id: string): Promise<string> {
  const res = await post(who, `/${KIND[kind]}/${id}/open`);
  expect([res.status, res.code]).toEqual([200, undefined]);
  return res.data.reviewToken;
}
const approve = (who: Person, kind: Kind, id: string, body: object) => post(who, `/${KIND[kind]}/${id}/approve`, body);
const approveFresh = async (who: Person, kind: Kind, id: string, more: object = {}) =>
  approve(who, kind, id, { reviewToken: await opened(who, kind, id), ...more });

const row = async (id: string) =>
  (await owner<{ status: string; decided_by: string | null }>(
    "SELECT status, decided_by FROM review.submissions WHERE submission_id = $1",
    [id],
  ))[0]!;
const price = async (id: string) =>
  (await owner<{ billable: number; gross: string; reason: string | null }>(
    `SELECT billable_seconds::int AS billable, gross_value AS gross, billable_adjustment_reason AS reason
       FROM review.timesheet_pricing WHERE submission_id = $1`,
    [id],
  ))[0]!;

/** A report with one stock line and one equipment line, on the shift of a timesheet. */
async function report(w: World) {
  const sheet = await hours(w, 6);
  const [shift] = await owner<{ shift_id: string }>("SELECT shift_id FROM review.submissions WHERE submission_id = $1", [
    sheet,
  ]);
  const [id, itemId, assetId] = [randomUUID(), randomUUID(), randomUUID()];
  await seedCatalogued(pools.owner, w.companyId, w.ceo.userId, { stock: [itemId], assets: [assetId] });
  await pools.owner.inTransaction(async (client) => {
    const insert = (text: string, values: unknown[]) => client.query(text, [w.companyId, id, ...values]);
    await insert(
      `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo)
       VALUES ($1, $2, 'report', $3, $4, $5, false)`,
      [w.jobId, w.worker.userId, shift!.shift_id],
    );
    await insert("INSERT INTO review.report_submissions (company_id, submission_id, work_summary) VALUES ($1, $2, 'Rewired')", []);
    await insert(
      `INSERT INTO review.report_stock_lines (company_id, submission_id, line_no, stock_item_id, quantity, unit)
       VALUES ($1, $2, 1, $3, 2, 'm')`,
      [itemId],
    );
    await insert(
      `INSERT INTO review.report_equipment_lines (company_id, submission_id, line_no, asset_id, duration_minutes)
       VALUES ($1, $2, 1, $3, 15)`,
      [assetId],
    );
  });
  return id;
}

type Client = { query: (text: string, values?: unknown[]) => Promise<unknown> };

/** Until some backend of this database waits for a lock: the request under test is then really held. */
async function blocked(waiting = 1, on: string | null = null): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    const [{ n }] = (await owner<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = coalesce($1, wait_event)`,
      [on],
    )) as [{ n: number }];
    if (n >= waiting) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("nothing was held");
}

/** Sends the request while the owner holds what `change` took, and commits once the request waits. */
async function whileHeld<T>(
  change: (client: Client) => Promise<unknown>,
  request: () => Promise<T>,
  meanwhile?: (client: Client) => Promise<unknown>,
): Promise<T> {
  let sent!: Promise<T>;
  await pools.owner.inTransaction(async (client) => {
    await change(client);
    sent = request();
    sent.catch(() => undefined);
    await blocked();
    await meanwhile?.(client);
  });
  return sent;
}

/** Holds a header as a command does, then changes what the owner may. */
const holdingRow =
  (id: string, ...changes: [string, unknown[]][]) =>
  async (client: Client) => {
    await client.query("SELECT 1 FROM review.submissions WHERE submission_id = $1 FOR NO KEY UPDATE", [id]);
    for (const [text, values] of changes) await client.query(text, values);
  };

describe("approving hours", () => {
  it("is 503 without a provider of the port, and nothing is written", async () => {
    const w = await world();
    const id = await hours(w, 6);
    const reviewToken = await opened(w.pm, "timesheet", id);
    const real = app;
    app = bare;
    const res = await approve(w.pm, "timesheet", id, { reviewToken });
    app = real;
    expect([res.status, res.code, (await row(id)).status]).toEqual([503, "APPROVAL_UNAVAILABLE", "pending_review"]);
  });

  it("asks for an open, then the token shown; bills less with a reason; answers a repeat with the row", async () => {
    const w = await world();
    const id = await hours(w, 6);
    expect((await approve(w.pm, "timesheet", id, { reviewToken: "x" })).code).toBe("OPEN_REQUIRED");
    const reviewToken = await opened(w.pm, "timesheet", id);
    expect((await approve(w.pm, "timesheet", id, { reviewToken: "x" })).code).toBe("CONTENT_CHANGED");
    const send = (more: object) => approve(w.pm, "timesheet", id, { reviewToken, ...more });
    const reason = "Lunch was not taken off";
    expect((await send({ billableSeconds: 3601, billableAdjustmentReason: reason })).code).toBe("BILLABLE_OUT_OF_RANGE");
    expect((await send({ billableSeconds: 1800, billableAdjustmentReason: " " })).code).toBe("REASON_REQUIRED");
    for (const wrong of [
      { billableSeconds: 0, billableAdjustmentReason: reason },
      { billableSeconds: 3600, billableAdjustmentReason: reason },
      { rate: "1.00" },
      { confirmedOverlaps: [randomUUID()] },
    ]) {
      expect([wrong, (await send(wrong)).status]).toEqual([wrong, 400]);
    }
    expect([await row(id), await price(id)]).toMatchObject([{ status: "pending_review" }, { billable: 3600 }]);

    const res = await send({ billableSeconds: 1800, billableAdjustmentReason: reason });
    expect([res.status, res.data.status, res.data.decidedBy.userId, res.data.openRequired]).toEqual([
      200, "approved", w.pm.userId, false,
    ]);
    expect("applied" in res.data).toBe(false);
    // Pay follows the hours worked (D-47).
    expect(await price(id)).toEqual({ billable: 1800, gross: RATE, reason });
    expect(callsFor(id).map((made) => [made.method, made.input, made.read])).toMatchObject([
      [
        "timesheetApproved",
        { workerId: w.worker.userId, approvedBy: w.pm.userId, billableSeconds: 1800, rate: RATE, grossValue: RATE },
        { workerId: w.worker.userId, arrivedLate: false, approvedBy: w.pm.userId },
      ],
    ]);
    const again = await approve(w.ceo, "timesheet", id, { reviewToken: "x", billableSeconds: 9 });
    expect([again.status, again.data.decidedBy.userId, callsFor(id).length]).toEqual([200, w.pm.userId, 1]);
    // Outside the unit that approved it, even its approver is told nothing, and nor is the system.
    const approver = { kind: "user", userId: w.pm.userId, role: "pm" } as const;
    for (const context of [
      createExecutionContext({ companyId: toCompanyId(w.companyId), actor: approver }),
      createSystemContext(w.companyId, "approval-read-test"),
    ]) {
      await expect(
        createUnitOfWorkRunner({ pool: pools.app }).run("review_centre", context, (uow) =>
          readApprovalForEffects(uow, id),
        ),
      ).rejects.toThrow("has not approved");
    }
  });

  it("needs each overlapping approved timesheet named", async () => {
    const w = await world();
    const otherJob = await w.job();
    const [first, second] = [await hours(w, 6), await hours(w, 6, { jobId: otherJob })];
    expect((await approveFresh(w.pm, "timesheet", first)).status).toBe(200);
    const reviewToken = await opened(w.pm, "timesheet", second);
    const without = await call(w.pm, "post", `/review-centre/timesheets/${second}/approve`, { reviewToken });
    expect([without.status, without.body.error.code]).toEqual([409, "OVERLAP_NOT_CONFIRMED"]);
    expect(without.body.error.details.records).toMatchObject([{ submissionId: first, jobId: w.jobId }]);
    const named = await approve(w.pm, "timesheet", second, { reviewToken, confirmedOverlaps: [first.toUpperCase()] });
    expect([named.status, named.data.status]).toEqual([200, "approved"]);
    // Hours that begin as those end only touch them.
    const after = await hours(w, 5, { jobId: otherJob });
    expect((await approveFresh(w.pm, "timesheet", after)).status).toBe(200);
  });

  it("is refused on a finished job, and keeps the price of the day after a new rate", async () => {
    const w = await world();
    const [id, later] = [await hours(w, 6), await hours(w, 4)];
    const reviewToken = await opened(w.pm, "timesheet", id);
    expect((await call(w.ceo, "post", `/workers/${w.worker.userId}/rate`, { rate: "1.00" })).status).toBeLessThan(300);
    expect((await approve(w.pm, "timesheet", id, { reviewToken })).status).toBe(200);
    expect(callsFor(id)[0]!.input.rate).toBe(RATE);
    const laterToken = await opened(w.ceo, "timesheet", later);
    await close(w.jobId);
    expect((await approve(w.ceo, "timesheet", later, { reviewToken: laterToken })).code).toBe("JOB_NOT_OPEN");
    const repeat = await approve(w.pm, "timesheet", id, { reviewToken });
    expect([repeat.status, repeat.data.status]).toEqual([200, "approved"]);
  });
});

describe("approving a cost and a report", () => {
  it("asks why there is no receipt above 25.00, and only then", async () => {
    const w = await world();
    const [small, dear] = [await expense(w), await expense(w, { content: { amount: "25.01", date_incurred: "2026-03-03" } })];
    const why = { receiptOverrideReason: "The machine printed none" };
    expect((await approveFresh(w.pm, "expense", small, why)).status).toBe(400);
    expect((await approveFresh(w.pm, "expense", dear)).code).toBe("RECEIPT_REASON_REQUIRED");
    expect((await approveFresh(w.pm, "expense", dear, why)).status).toBe(200);
    expect((await approveFresh(w.pm, "expense", small)).status).toBe(200);
    expect(callsFor(dear)[0]!.input).toMatchObject({ amount: "25.01", receiptFileId: null, ...why });
  });

  it("asks the same of a receipt that was declared and never arrived", async () => {
    const w = await world();
    const { id } = await withReceipt(w, false);
    const reviewToken = await opened(w.ceo, "expense", id);
    expect((await approve(w.ceo, "expense", id, { reviewToken })).code).toBe("RECEIPT_REASON_REQUIRED");
    const why = { receiptOverrideReason: "The photo never came" };
    expect((await approve(w.ceo, "expense", id, { reviewToken, ...why })).status).toBe(200);
    expect(callsFor(id)[0]!.input).toMatchObject({ receiptFileId: null, ...why });
  });

  it("gives the port the report's lines with the chosen place, and says what was applied once", async () => {
    const w = await world();
    const id = await report(w);
    const locationId = randomUUID();
    const reviewToken = await opened(w.pm, "report", id);
    const send = (more: object) => approve(w.pm, "report", id, { reviewToken, ...more });
    expect((await send({ stockLocations: [{ lineNo: 2, locationId }] })).status).toBe(400);
    expect((await send({ stockLocations: [{ lineNo: 1, locationId }, { lineNo: 1, locationId }] })).status).toBe(400);
    const res = await send({ stockLocations: [{ lineNo: 1, locationId }] });
    expect([res.status, res.data.applied.stockLines[0].locationId]).toEqual([200, locationId]);
    expect(callsFor(id)[0]!.input.stockLines).toMatchObject([{ lineNo: 1, quantity: "2.000", unit: "m", locationId }]);
    const again = await send({});
    expect([again.status, again.data.applied]).toEqual([200, null]);
    expect(JSON.stringify((await get(w.pm, `/reports/${id}`)).data)).not.toContain("4321.99");
  });

  it("rolls everything back when the port fails or answers short, and passes its refusal on alone", async () => {
    const w = await world();
    const id = await expense(w, { content: { amount: "30.00" } });
    const reviewToken = await opened(w.pm, "expense", id);
    const send = () => approve(w.pm, "expense", id, { reviewToken, receiptOverrideReason: "The machine printed none" });
    const thrown = (error: Error) => () => {
      throw error;
    };
    const cases: [string, (answer: unknown) => unknown, number][] = [
      ["a refusal", thrown(new ApprovalRefused("LOCATION_NOT_AVAILABLE", [1])), 422],
      ["another 4xx", thrown(new AppError("NOT_FOUND", 404, "Not there")), 500],
      ["a fault", thrown(new Error("down")), 500],
      ["no records", () => [], 500],
    ];
    for (const [name, plan, status] of cases) {
      plans.set(id, plan);
      expect([name, (await send()).status]).toEqual([name, status]);
      const [kept] = await owner<{ reason: string | null }>(
        "SELECT receipt_override_reason AS reason FROM review.expense_submissions WHERE submission_id = $1",
        [id],
      );
      expect([name, (await row(id)).status, kept!.reason]).toEqual([name, "pending_review", null]);
    }
    plans.clear();
    expect((await send()).status).toBe(200);
  });
});

describe("late hours", () => {
  /** A shift of the worker ended after the job was closed, which Operational holds. Its id. */
  async function held(w: World, hoursAgo: number) {
    await close(w.jobId);
    const sent = completed(w, { startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1) });
    expect((await call(w.worker, "post", "/workers/me/shifts", sent)).status).toBeLessThan(300);
    return sent.shiftId;
  }
  const accept = (w: World, shiftId: string, body: object = {}) =>
    call(w.ceo, "post", `/held-hours/${shiftId}/accept`, { reason: REASON, ...body });
  const heldStatus = async (shiftId: string) =>
    (await owner<{ status: string }>("SELECT status FROM operational.held_shifts WHERE shift_id = $1", [shiftId]))[0]!
      .status;
  const made = async (shiftId: string) =>
    (await owner<{ submission_id: string; status: string; opened_at: Date | null }>(
      "SELECT submission_id, status, opened_at FROM review.submissions WHERE shift_id = $1",
      [shiftId],
    ))[0];

  it("are approved as they are accepted, once every refused or approved overlap is named", async () => {
    const w = await world();
    const [second, third] = [await w.job(), await w.job()];
    const rejected = await hours(w, 6, { jobId: second });
    expect((await post(w.ceo, `/timesheets/${rejected}/reject`, { reason: REASON })).status).toBe(200);
    const approvedOne = await hours(w, 6, { jobId: third });
    expect((await approveFresh(w.ceo, "timesheet", approvedOne)).status).toBe(200);
    const shiftId = await held(w, 6);

    const without = await accept(w, shiftId);
    expect([without.status, without.body.error.code, await heldStatus(shiftId)]).toEqual([
      409, "OVERLAP_NOT_CONFIRMED", "held",
    ]);
    const named = without.body.error.details.records.map((r: { submissionId: string }) => r.submissionId);
    expect(named.sort()).toEqual([rejected, approvedOne].sort());

    expect((await accept(w, shiftId, { confirmedOverlaps: named })).status).toBeLessThan(300);
    const row = (await made(shiftId))!;
    expect([row.status, row.opened_at, await heldStatus(shiftId)]).toEqual(["approved", null, "accepted"]);
    expect(callsFor(row.submission_id)[0]!.input).toMatchObject({
      approvedBy: w.ceo.userId, workerId: w.worker.userId, billableSeconds: 3600, rate: RATE,
    });
  });

  /** The same hours, typed by the CEO on the closed job. */
  async function heldTyped(w: World, hoursAgo: number) {
    await close(w.jobId);
    const { shiftId, startedAt, endedAt } = completed(w, { startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1) });
    const sent = { shiftId, workerId: w.worker.userId, startedAt, endedAt, breakMinutes: 0, reason: REASON };
    expect((await call(w.ceo, "post", `/jobs/${w.jobId}/shifts`, sent)).status).toBeLessThan(300);
    return shiftId;
  }
  const timesheetsOf = async (shiftId: string) =>
    (await owner("SELECT 1 FROM review.submissions WHERE shift_id = $1", [shiftId])).length;

  it.each([
    ["the worker sent", false, ["starts_before_assignment", "late_hours"]],
    ["the CEO typed", true, ["starts_before_assignment", "manual_entry", "pm_closed", "late_hours", "reviewer_involved"]],
  ])("mark the approval's entry for hours %s, and accepting again adds nothing", async (_name, typed, flags) => {
    const w = await world();
    const shiftId = typed ? await heldTyped(w, 6) : await held(w, 6);
    const sent = await statementsDuring(pools.owner, async () =>
      expect((await accept(w, shiftId)).status).toBe(200),
    );
    // The writer's values: the type is the second, the new value the thirteenth, the metadata the fifteenth.
    const entry = sent.find((statement) => statement.values[1] === "timesheet_approved")!;
    const [{ decided_at }] = (await owner<{ decided_at: Date }>(
      "SELECT decided_at FROM operational.held_shifts WHERE shift_id = $1",
      [shiftId],
    )) as [{ decided_at: Date }];
    expect(JSON.parse(entry.values[12] as string)).toMatchObject({
      flags,
      heldShiftId: shiftId,
      acceptedAt: decided_at.toISOString(),
      acceptedOwnEntry: typed,
      approverEnteredHours: typed,
    });
    expect(String(entry.values[14])).not.toMatch(/heldShiftId|acceptedAt|acceptedOwnEntry|late_hours/);
    expect(calls).toHaveLength(1);

    expect((await accept(w, shiftId)).status).toBe(200);
    expect([await timesheetsOf(shiftId), calls.length]).toEqual([1, 1]);
  });

  it.each([
    ["accept", "accept", false],
    ["accept", "accept", true],
    ["accept", "decline", false],
    ["decline", "accept", false],
  ])("go to whoever asked first: %s, then %s (the other CEO first: %s)", async (one, two, swapped) => {
    const w = await world();
    const shiftId = await held(w, 6);
    const other = await user(w.companyId, "ceo");
    const [leader, follower] = swapped ? [other, w.ceo] : [w.ceo, other];
    const path = (verb: string) => `/held-hours/${shiftId}/${verb}`;
    const first = await signedIn(leader, "post", path(one), { reason: REASON });
    const then = await signedIn(follower, "post", path(two), { reason: REASON });
    let sentFirst!: ReturnType<typeof first>;
    let sentThen!: ReturnType<typeof then>;
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT 1 FROM operational.held_shifts WHERE shift_id = $1 FOR UPDATE", [shiftId]);
      // `then` sends a request: the first waits before the second is sent.
      sentFirst = Promise.resolve(first()) as unknown as ReturnType<typeof first>;
      await blocked(1);
      sentThen = Promise.resolve(then()) as unknown as ReturnType<typeof then>;
      await blocked(2);
    });
    const [won, lost] = [await sentFirst, await sentThen];
    expect([won.status, lost.status, lost.body.error?.code]).toEqual([200, 409, "ALREADY_DECIDED"]);
    const [decided] = await owner<{ status: string; decided_by: string }>(
      "SELECT status, decided_by FROM operational.held_shifts WHERE shift_id = $1",
      [shiftId],
    );
    const accepted = one === "accept";
    expect(decided).toEqual({ status: accepted ? "accepted" : "declined", decided_by: leader.userId });
    expect([await timesheetsOf(shiftId), calls.length]).toEqual(accepted ? [1, 1] : [0, 0]);
    if (accepted) expect(calls[0]!.input).toMatchObject({ approvedBy: leader.userId });
  });

  it("wait for an approval of overlapping hours, then name it", async () => {
    const w = await world();
    const otherJob = await w.job();
    const approving = await hours(w, 6, { jobId: otherJob });
    const shiftId = await held(w, 6);
    // The job's manager approves: two commands of one person wait on that person's own row, and would
    // hide whether the worker's time serialises them.
    const reviewToken = await opened(w.pm, "timesheet", approving);
    let release!: () => void;
    let reached!: () => void;
    const holding = new Promise<void>((resolve) => (release = resolve));
    const inPort = new Promise<void>((resolve) => (reached = resolve));
    plans.set(approving, (answer) => {
      reached();
      return holding.then(() => answer);
    });
    const one = approve(w.pm, "timesheet", approving, { reviewToken });
    await inPort;
    const two = accept(w, shiftId);
    // The worker's time, and no row.
    try {
      await blocked(1, "advisory");
    } finally {
      release();
    }
    const refused = await two;
    expect([(await one).status, refused.status, refused.body.error?.code]).toEqual([200, 409, "OVERLAP_NOT_CONFIRMED"]);
    expect(refused.body.error.details.records).toMatchObject([{ submissionId: approving }]);
    expect([await heldStatus(shiftId), await timesheetsOf(shiftId)]).toEqual(["held", 0]);
  });

  it("stay held without a provider of the port", async () => {
    const w = await world();
    const shiftId = await held(w, 6);
    const real = app;
    app = bare;
    const without = await accept(w, shiftId);
    app = real;
    expect([without.status, without.body.error.code]).toEqual([503, "APPROVAL_UNAVAILABLE"]);
    expect([await heldStatus(shiftId), await timesheetsOf(shiftId)]).toEqual(["held", 0]);
  });

  /**
   * The acceptance fails after it has written, and leaves nothing: no row in either module, and the
   * transaction which wrote its audit entries and events is undone.
   */
  async function leavesNothing(w: World, shiftId: string, intercept?: Parameters<typeof statementsDuring>[2]) {
    const sent = await statementsDuring(
      pools.owner,
      async () => expect((await accept(w, shiftId)).status).toBe(500),
      intercept,
    );
    const written = sent.findIndex((statement) => statement.values[1] === "timesheet_pending_review");
    expect(written).toBeGreaterThan(-1);
    const ended = sent
      .slice(written)
      .find((statement) => statement.connection === sent[written]!.connection && /^(COMMIT|ROLLBACK)/.test(statement.text));
    expect(ended?.text).toMatch(/^ROLLBACK/);
    const count = async (from: string, id: string) => (await owner(`SELECT 1 FROM ${from} = $1`, [id])).length;
    expect([
      await heldStatus(shiftId),
      await count("operational.shifts WHERE shift_id", shiftId),
      await timesheetsOf(shiftId),
      await count("review.timesheet_pricing WHERE company_id", w.companyId),
    ]).toEqual(["held", 0, 0, 0]);
  }

  it("leave nothing when the port fails after writing, or the audit write fails, and are accepted afterwards", async () => {
    const w = await world();
    const shiftId = await held(w, 6);
    const real = effects.timesheetApproved;
    let wrote = false;
    effects.timesheetApproved = async (uow) => {
      await uow.audit.append({
        entryType: EFFECT_ENTRY, sourceObjectType: "Timesheet", sourceObjectId: shiftId, jobId: w.jobId,
      });
      wrote = true;
      throw new Error("down");
    };
    try {
      await leavesNothing(w, shiftId);
    } finally {
      effects.timesheetApproved = real;
    }
    expect(wrote).toBe(true);

    await leavesNothing(w, shiftId, (statement) => {
      if (statement.values[1] !== "timesheet_approved") return false;
      statement.loseReply(new Error("the audit log is down"));
      return true;
    });

    expect((await accept(w, shiftId)).status).toBe(200);
    expect(await timesheetsOf(shiftId)).toBe(1);
  });
});

describe("approving what was sent again", () => {
  /** Rejected, and then sent by the worker again through the route. The new submission's id. */
  async function sentAgain(w: World, kind: Kind, first: string, body: Record<string, unknown>) {
    expect((await post(w.ceo, `/${KIND[kind]}/${first}/reject`, { reason: "The details are wrong." })).status).toBe(200);
    const submissionId = randomUUID();
    await ok(w.worker, `/review-centre/me/${KIND[kind]}`, {
      submissionId, rejectedSubmissionRef: first, offlineQueued: false, ...body,
    });
    return submissionId;
  }

  /** Approves it, and gives the detail shown beforehand with the approval entries written. */
  async function approved(w: World, kind: Kind, id: string) {
    const shown = (await post(w.pm, `/${KIND[kind]}/${id}/open`)).data;
    const send = await signedIn(w.pm, "post", `/review-centre/${KIND[kind]}/${id}/approve`, {
      reviewToken: shown.reviewToken,
    });
    const sent = await statementsDuring(pools.owner, async () => expect((await send()).status).toBe(200));
    const entries = sent.flatMap((statement) => statement.values).filter((value) => /^[a-z]+_approved$/.test(String(value)));
    return { flags: (shown.flags as { code: string }[]).map((flag) => flag.code), chain: shown.chain, entries };
  }

  const shiftOf = async (id: string) =>
    (await owner<{ shift_id: string }>("SELECT shift_id FROM review.submissions WHERE submission_id = $1", [id]))[0]!
      .shift_id;

  it("says so of hours, a cost and a report, and keeps the price of the hours", async () => {
    const w = await world();
    const first = await hours(w, 6);
    const shiftId = await shiftOf(first);
    const again = await sentAgain(w, "timesheet", first, { shiftId, workedSeconds: 1800, breakMinutes: 0 });
    const timesheet = await approved(w, "timesheet", again);
    expect(timesheet.flags).toContain("resubmission");
    expect(timesheet.chain).toMatchObject([{ submissionId: first }, { submissionId: again }]);
    expect(timesheet.entries).toEqual(["timesheet_approved", "submission_approved"]);
    expect(callsFor(again)[0]!.input).toMatchObject({ rate: RATE, workedSeconds: 1800, grossValue: "3695.59" });

    const cost = await sentAgain(w, "expense", await expense(w), {
      jobId: w.jobId, amount: "12.00", category: "travel", dateIncurred: "2026-03-02", description: "Train",
      billableToClient: false,
    });
    const spent = await approved(w, "expense", cost);
    expect([spent.flags.includes("resubmission"), spent.chain.length, spent.entries]).toEqual([
      true, 2, ["expense_approved", "submission_approved"],
    ]);

    const written = await report(w);
    const reportShift = await shiftOf(written);
    const rewritten = await sentAgain(w, "report", written, {
      shiftId: reportShift, workSummary: "Rewired the board", stockLines: [], equipmentLines: [], observations: [],
      photos: [],
    });
    const described = await approved(w, "report", rewritten);
    expect([described.flags.includes("resubmission"), described.chain.length, described.entries]).toEqual([
      true, 2, ["report_approved", "submission_approved"],
    ]);
  });
});

describe("approval against what happens at the same moment", () => {
  it("waits for the approval of overlapping hours on another job, then finds it", async () => {
    const w = await world();
    const otherJob = await w.job();
    const [first, second] = [await hours(w, 6), await hours(w, 6, { jobId: otherJob })];
    const tokens = [await opened(w.pm, "timesheet", first), await opened(w.ceo, "timesheet", second)];
    let release!: () => void;
    let reached!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const inPort = new Promise<void>((resolve) => (reached = resolve));
    plans.set(first, (answer) => {
      reached();
      return held.then(() => answer);
    });
    const one = approve(w.pm, "timesheet", first, { reviewToken: tokens[0] });
    await inPort;
    const two = approve(w.ceo, "timesheet", second, { reviewToken: tokens[1] });
    await blocked();
    release();
    // What the second was shown has changed by then; shown again, it must name the first.
    expect([(await one).status, (await two).code]).toEqual([200, "CONTENT_CHANGED"]);
    expect((await approveFresh(w.ceo, "timesheet", second)).code).toBe("OVERLAP_NOT_CONFIRMED");
    expect((await row(second)).status).toBe("pending_review");
  });

  it("finds a rejection or a withdrawal that got the row first", async () => {
    const w = await world();
    const [rejected, withdrawn] = [await expense(w), await expense(w, { content: { date_incurred: "2026-03-05" } })];
    const reviewToken = await opened(w.ceo, "expense", rejected);
    const first = await whileHeld(
      holdingRow(rejected, [
        "INSERT INTO review.rejections (company_id, submission_id, reason) VALUES ($1, $2, $3)",
        [w.companyId, rejected, REASON],
      ], [
        `UPDATE review.submissions SET status = 'rejected', decided_by = $2, decided_at = now()
          WHERE submission_id = $1`,
        [rejected, w.ceo.userId],
      ]),
      () => approve(w.ceo, "expense", rejected, { reviewToken }),
    );
    const second = await whileHeld(
      holdingRow(withdrawn, [
        "UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = now() WHERE submission_id = $1",
        [withdrawn],
      ]),
      () => approve(w.ceo, "expense", withdrawn, { reviewToken: "x" }),
    );
    expect([first.code, second.code, calls.length]).toEqual(["ALREADY_DECIDED", "ALREADY_DECIDED", 0]);
  });

  it("finds a file that arrived while it waited", async () => {
    const w = await world();
    const { id, fileId } = await withReceipt(w, false);
    const reviewToken = await opened(w.ceo, "expense", id);
    const res = await whileHeld(
      holdingRow(id, [
        "UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1",
        [fileId, `${w.companyId}/files/${randomUUID()}`],
      ]),
      () => approve(w.ceo, "expense", id, { reviewToken, receiptOverrideReason: "The machine printed none" }),
    );
    expect([res.code, calls.length]).toEqual(["CONTENT_CHANGED", 0]);
  });

  it("locks the worker's time before the row", async () => {
    const w = await world();
    const id = await hours(w, 6);
    const reviewToken = await opened(w.pm, "timesheet", id);
    const res = await whileHeld(
      (client) =>
        client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `review.worker_time:${w.companyId}:${w.worker.userId}`.toLowerCase(),
        ]),
      () => approve(w.pm, "timesheet", id, { reviewToken }),
      // The approval waits for the worker's time and holds no lock on the row yet.
      (client) => client.query("SELECT 1 FROM review.submissions WHERE submission_id = $1 FOR UPDATE NOWAIT", [id]),
    );
    expect(res.status).toBe(200);
  });

  it("answers the second of two approvers with the row the first approved", async () => {
    const w = await world();
    const id = await expense(w);
    const tokens = [await opened(w.pm, "expense", id), await opened(w.ceo, "expense", id)];
    let release!: () => void;
    let reached!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const inPort = new Promise<void>((resolve) => (reached = resolve));
    plans.set(id, (answer) => {
      reached();
      return held.then(() => answer);
    });
    const one = approve(w.pm, "expense", id, { reviewToken: tokens[0] });
    await inPort;
    const two = approve(w.ceo, "expense", id, { reviewToken: tokens[1] });
    await blocked();
    release();
    const [first, second] = [await one, await two];
    expect([first.status, second.status, second.data.decidedBy.userId]).toEqual([200, 200, w.pm.userId]);
    expect(callsFor(id)).toHaveLength(1);
  });

  it("finds the job closed while it waited", async () => {
    const w = await world();
    const id = await expense(w);
    const reviewToken = await opened(w.ceo, "expense", id);
    const res = await whileHeld(
      async (client) => {
        for (const change of [
          "status = 'active'",
          "status = 'pending_closure', completed_at = now()",
          "status = 'closed', closed_at = now(), closed_by = created_by",
        ]) {
          await client.query(`UPDATE operational.jobs SET ${change}, updated_at = now() WHERE job_id = $1`, [w.jobId]);
        }
      },
      () => approve(w.ceo, "expense", id, { reviewToken }),
    );
    expect([res.code, (await row(id)).status, calls.length]).toEqual(["JOB_NOT_OPEN", "pending_review", 0]);
  });

  it("is refused to an approver archived while it waited", async () => {
    const w = await world();
    const id = await expense(w);
    const reviewToken = await opened(w.pm, "expense", id);
    const send = await signedIn(w.pm, "post", `/review-centre/expenses/${id}/approve`, { reviewToken });
    const res = await whileHeld(
      async (client) => {
        await client.query("SELECT 1 FROM identity.users WHERE user_id = $1 FOR UPDATE", [w.pm.userId]);
        await client.query("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [
          w.pm.userId,
        ]);
      },
      async () => await send(),
    );
    expect([[401, 403].includes(res.status), (await row(id)).status, calls.length]).toEqual([true, "pending_review", 0]);
  });

  it("is refused to a reviewer whose role changed while it waited", async () => {
    const w = await world();
    const id = await expense(w);
    const reviewToken = await opened(w.pm, "expense", id);
    const send = await signedIn(w.pm, "post", `/review-centre/expenses/${id}/approve`, { reviewToken });
    const res = await whileHeld(
      async (client) => {
        await client.query("SELECT 1 FROM identity.users WHERE user_id = $1 FOR UPDATE", [w.pm.userId]);
        await client.query("UPDATE identity.user_roles SET (role) = ROW('worker') WHERE user_id = $1", [w.pm.userId]);
      },
      async () => await send(),
    );
    expect([[401, 403].includes(res.status), (await row(id)).status, calls.length]).toEqual([true, "pending_review", 0]);
  });
});

describe("a correction on top of an approved report", () => {
  it("takes its text, and sends its lines to the record", async () => {
    const w = await world();
    const id = await report(w);
    expect((await approveFresh(w.pm, "report", id)).status).toBe(200);
    const correct = (field: string, value: unknown, lineNo?: number) =>
      post(w.ceo, `/submissions/${id}/corrections`, {
        correctionId: randomUUID(), afterCorrectionNo: 0, reason: "The ticket says otherwise",
        changes: [{ field, value, ...(lineNo === undefined ? {} : { lineNo }) }],
      });
    const line = await correct("stockLines.notes", "Spare", 1);
    expect([line.status, line.code]).toEqual([409, "CORRECT_THE_RECORD"]);
    const text = await correct("workSummary", "Refitted the board");
    expect([text.status, text.code]).toEqual([201, undefined]);
  });
});

describe("direct costs (UC4-18)", () => {
  const direct = (w: World, change: Record<string, unknown> = {}) => ({
    submissionId: randomUUID(), jobId: w.jobId, amount: "40.00", category: "materials", dateIncurred: "2026-03-02",
    description: "Cable", billableToClient: false, reason: "Paid at the counter", ...change,
  });
  const add = async (who: Person, body: object) => post(who, "/direct-costs", body);
  const receipt = () => ({ fileId: randomUUID(), contentType: "image/jpeg", byteSize: 10 });
  const storedOf = async (id: string) =>
    (await owner(
      `SELECT s.status, s.opened_at, s.decided_by, s.requires_ceo, e.receipt_override_reason AS override
         FROM review.submissions s JOIN review.expense_submissions e USING (company_id, submission_id)
        WHERE s.submission_id = $1`,
      [id],
    ))[0];

  it("is added and approved in one unit for a CEO with no receipt, and a repeat changes nothing", async () => {
    const w = await world();
    const body = direct(w, { billableToClient: true });
    const res = await add(w.ceo, body);
    expect([res.status, res.code, res.data.status, res.data.openRequired, res.data.openedBy]).toEqual([
      201, undefined, "approved", false, null,
    ]);
    expect(await storedOf(body.submissionId)).toEqual({
      status: "approved", opened_at: null, decided_by: w.ceo.userId, requires_ceo: true, override: body.reason,
    });
    expect(callsFor(body.submissionId).map((made) => made.input)).toMatchObject([
      {
        workerId: null, submittedBy: w.ceo.userId, isDirect: true, directReason: body.reason,
        receiptFileId: null, receiptOverrideReason: body.reason, billableToClient: true,
      },
    ]);
    // What a provider reads inside the approval names no worker either.
    expect(callsFor(body.submissionId)[0]!.read).toMatchObject({ workerId: null, isDirect: true });
    const again = await add(w.ceo, body);
    expect([again.status, again.data.status, callsFor(body.submissionId).length]).toEqual([200, "approved", 1]);
    expect((await add(w.ceo, { ...body, reason: "Another" })).code).toBe("SUBMISSION_KEY_REUSED");
  });

  it("gives no override reason up to £25.00, and leaves nothing when the port refuses", async () => {
    const w = await world();
    const small = direct(w, { amount: "25.00" });
    expect((await add(w.ceo, small)).data.receiptOverrideReason).toBeNull();
    const refused = direct(w);
    plans.set(refused.submissionId, () => {
      throw new Error("the port fails");
    });
    expect((await add(w.ceo, refused)).status).toBeGreaterThanOrEqual(400);
    expect(await storedOf(refused.submissionId)).toBeUndefined();
  });

  it("waits for a CEO when a PM adds it, or a CEO declares a receipt", async () => {
    const w = await world();
    const body = direct(w);
    const res = await add(w.pm, body);
    expect([res.status, res.data.status, res.data.openRequired, res.data.canDecide]).toEqual([
      201, "pending_review", false, false,
    ]);
    expect((await approve(w.pm, "expense", body.submissionId, { reviewToken: res.data.reviewToken })).code).toBe(
      "OWN_SUBMISSION",
    );
    expect((await approveFresh(w.ceo, "expense", body.submissionId, { receiptOverrideReason: "None" })).status).toBe(200);
    expect(callsFor(body.submissionId)[0]!.input).toMatchObject({ workerId: null, submittedBy: w.pm.userId });

    const theirs = direct(w, { receipt: receipt() });
    const waiting = await add(w.ceo, theirs);
    expect([waiting.data.status, waiting.data.openRequired, waiting.data.canDecide]).toEqual([
      "pending_review", false, true,
    ]);
    expect((await post(w.ceo, `/expenses/${theirs.submissionId}/reject`, { reason: REASON })).code).toBe(
      "OWN_SUBMISSION",
    );
    expect((await approve(w.ceo, "expense", theirs.submissionId, { reviewToken: waiting.data.reviewToken })).code).toBe(
      "OPEN_REQUIRED",
    );
    expect(
      (await approveFresh(w.ceo, "expense", theirs.submissionId, { receiptOverrideReason: "None" })).status,
    ).toBe(200);
  });

  it("answers a sender's repeat after the job has passed on, without what a reviewer sees", async () => {
    const w = await world();
    const body = direct(w);
    await add(w.pm, body);
    const other = await user(w.companyId, "pm");
    await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [
      w.jobId,
      other.userId,
    ]);
    await approveFresh(w.ceo, "expense", body.submissionId, { receiptOverrideReason: "None" });
    const again = await add(w.pm, body);
    expect(again.status).toBe(200);
    expect(again.data).toMatchObject({
      status: "approved", flags: [], corrections: [], canDecide: false, canApprove: false, openedBy: null,
      decidedBy: null, decidedAt: null, receiptOverrideReason: null, reviewToken: null,
    });
    expect((await add(w.pm, direct(w))).code).toBe("NOT_FOUND");
    expect((await add(w.pm, { ...body, reason: "Another" })).code).toBe("NOT_FOUND");
    expect((await add(other, body)).code).toBe("SUBMISSION_KEY_REUSED");
    expect((await add(w.worker, direct(w))).code).toBe("FORBIDDEN");
  });

  it("tells that repeat of no correction and no chain", async () => {
    const w = await world();
    const body = direct(w);
    await add(w.pm, body);
    expect((await post(w.ceo, `/expenses/${body.submissionId}/reject`, { reason: REASON })).status).toBe(200);
    const corrected = await post(w.ceo, `/submissions/${body.submissionId}/corrections`, {
      correctionId: randomUUID(), afterCorrectionNo: 0, reason: "The ticket says otherwise",
      changes: [{ field: "description", value: "Copper cable" }],
    });
    expect([corrected.status, corrected.code]).toEqual([201, undefined]);
    // In scope, the sender is told of both.
    const before = (await add(w.pm, body)).data;
    expect([before.corrections.length, before.correctionCount, before.chain.length]).toEqual([1, 1, 1]);

    const other = await user(w.companyId, "pm");
    await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [
      w.jobId,
      other.userId,
    ]);
    const after = (await add(w.pm, body)).data;
    expect([after.corrections, after.correctionCount, after.chain, after.chainHasHidden]).toEqual([
      [], 0, [expect.objectContaining({ submissionId: body.submissionId, correctionCount: 0 })], false,
    ]);
  });

  it("adds nothing for a CEO with no receipt where nothing can approve it", async () => {
    const w = await world();
    const body = direct(w);
    const res = await (await signedIn(w.ceo, "post", "/review-centre/direct-costs", body, bare))();
    expect([res.status, res.body.error.code]).toEqual([503, "APPROVAL_UNAVAILABLE"]);
    expect(await storedOf(body.submissionId)).toBeUndefined();
  });

  it("flags the same cost added twice, by the same sender and after one is refused", async () => {
    const w = await world();
    const first = direct(w);
    await add(w.pm, first);
    expect((await post(w.ceo, `/expenses/${first.submissionId}/reject`, { reason: REASON })).status).toBe(200);
    const second = await add(w.pm, direct(w));
    expect(second.data.flags).toMatchObject([
      { code: "receipt_missing" },
      { code: "same_cost_other_sender", rows: [{ submissionId: first.submissionId, status: "rejected" }] },
    ]);
    expect(second.data.flags).toHaveLength(2);
  });

  it("keeps its id from the worker's route, its own sender's included", async () => {
    const w = await world();
    // Their worker, made the job's manager since: the one manager who was ever assigned to it.
    await owner("UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [w.worker.userId]);
    await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [
      w.jobId,
      w.worker.userId,
    ]);
    const promoted: Person = { ...w.worker, role: "pm" };
    const body = direct(w);
    expect((await add(promoted, body)).status).toBe(201);
    const { reason: _reason, ...plain } = body;
    expect((await post(promoted, "/me/expenses", { ...plain, offlineQueued: false })).code).toBe("SUBMISSION_KEY_REUSED");
  });

  it("is not named by a correction", async () => {
    const w = await world();
    const body = direct(w);
    await add(w.pm, body);
    expect((await post(w.ceo, `/expenses/${body.submissionId}/reject`, { reason: REASON })).status).toBe(200);
    const res = await post(w.pm, "/me/expenses", {
      submissionId: randomUUID(), jobId: w.jobId, amount: "40.00", category: "materials", dateIncurred: "2026-03-02",
      description: "Cable", billableToClient: false, rejectedSubmissionRef: body.submissionId, offlineQueued: false,
    });
    expect(res.code).toBe("CORRECTION_NOT_ALLOWED");
  });
});
