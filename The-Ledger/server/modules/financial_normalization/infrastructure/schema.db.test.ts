import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type TestPools } from "../../../platform/testing/index";

// The financial tables, their grants, constraints and triggers (Phase 5 spec §3.1 to §3.10; gate rows
// G5-01 to 12 and 84), asked of the database itself and tried as the app, the worker, the runtime role
// and the owner, whom no grant stops. Rows that must reach a check or a key that a trigger would answer
// first are tried with the table's triggers off, in a transaction that is rolled back.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

type Pool = Pick<TestPools["app"], "withClient">;
type Row = Record<string, unknown>;
type Query = (text: string, values?: unknown[]) => Promise<unknown>;

const TABLES = [
  "correction_records",
  "correction_requests",
  "equipment_usage_records",
  "expense_entries",
  "inventory_mutations",
  "invoice_line_items",
  "payroll_exports",
  "payroll_record_entries",
  "payroll_records",
  "records",
  "timesheet_entries",
] as const;

async function rows<T = Row>(text: string, values: unknown[] = [], pool: Pool = pools.owner): Promise<T[]> {
  return pool.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}
const lines = async (text: string) => (await rows<{ line: string }>(text)).map((row) => row.line);

/** "accepted", or the SQLSTATE and constraint that refused. */
async function attempt(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return "accepted";
  } catch (error) {
    const found = ((error as { cause?: unknown }).cause ?? error) as { code?: string; constraint?: string };
    return found.constraint === undefined ? String(found.code) : `${found.code} ${found.constraint}`;
  }
}
/** A value as SQL text, for this file's own ids and figures. */
const literal = (value: unknown) =>
  value === null || value === undefined ? "NULL" : `'${String(value).replaceAll("'", "''")}'`;

/**
 * The statements `work` asks for, in one transaction of the role: the server runs a text of several
 * statements as one, and a deferred rule answers at its end. No statement's result is read.
 */
const together = (work: (query: Query) => Promise<unknown>, pool: Pool = pools.owner) =>
  attempt(async () => {
    const statements: string[] = [];
    await work(async (text, values = []) => {
      statements.push(text.replace(/\$(\d+)/g, (_, n: string) => literal(values[Number(n) - 1])));
    });
    await rows(statements.join(";\n"), [], pool);
  });
const run = (text: string, values: unknown[] = [], pool: Pool = pools.owner) =>
  together((query) => query(text, values), pool);

class RolledBack extends Error {}
/** One statement with the table's triggers off, so that a check or a key answers. Nothing stays. */
async function bare(table: string, text: string, values: unknown[] = []): Promise<string> {
  const result = await attempt(() =>
    pools.owner.inTransaction(async (client) => {
      await client.query(`ALTER TABLE financial.${table} DISABLE TRIGGER USER`);
      await client.query(text, values);
      throw new RolledBack();
    }),
  );
  // The deliberate rollback has no SQLSTATE.
  return result === "undefined" ? "accepted" : result;
}

const insertText = (table: string, row: Row) => {
  const columns = Object.keys(row);
  return `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`;
};
const insert = (query: Query, table: string, row: Row) => query(insertText(table, row), Object.values(row));
const add = async (table: string, row: Row) => {
  expect.soft(await run(insertText(table, row), Object.values(row)), table).toBe("accepted");
};

const refused = (trigger: string) => `42501 ${trigger}`;

// ---- the world ------------------------------------------------------------------------------------

const START = "2026-03-02T08:00:00Z";
const END = "2026-03-02T16:00:00Z";

/** A company with a CEO, a manager, two workers, a job, a stock item, a depot and an asset. */
async function world() {
  const [companyId, ceoId, managerId, workerId, otherId, clientId, siteId, jobId, itemId, locationId] = Array.from(
    { length: 10 },
    () => randomUUID(),
  ) as [string, string, string, string, string, string, string, string, string, string];
  await seedCompanies(pools.owner, companyId);
  for (const userId of [ceoId, managerId, workerId, otherId]) {
    await add("identity.users", { company_id: companyId, user_id: userId, display_name: "Ada" });
  }
  await add("operational.clients", { company_id: companyId, client_id: clientId, name: "A", created_by: managerId });
  await add("operational.sites", {
    company_id: companyId, site_id: siteId, client_id: clientId, name: "D", address_street: "S", address_city: "C",
    address_postcode: "P", address_country: "GB", site_type: "other", created_by: managerId,
  });
  await add("operational.jobs", {
    company_id: companyId, job_id: jobId, client_id: clientId, site_id: siteId, title: "Clean",
    assigned_pm_id: managerId, scheduled_date: "2026-03-01", created_by: managerId,
  });
  const assignments: Record<string, string> = {};
  for (const userId of [workerId, otherId]) {
    await add("operational.worker_profiles", {
      company_id: companyId, user_id: userId, classification: "employee", created_by: managerId,
    });
    assignments[userId] = randomUUID();
    await add("operational.job_assignments", {
      company_id: companyId, assignment_id: assignments[userId], job_id: jobId, worker_id: userId,
      assigned_by: managerId,
    });
  }
  expect(
    await together(async (query) => {
      await insert(query, "inventory.stock_items", {
        company_id: companyId, stock_item_id: itemId, name: "Bleach", category: "cleaning_chemicals", unit: "litre",
        created_by: managerId,
      });
      await insert(query, "inventory.stock_item_costs", {
        company_id: companyId, cost_id: randomUUID(), stock_item_id: itemId, unit_cost: "1.5", currency: "GBP",
        set_by: managerId,
      });
      await insert(query, "inventory.stock_locations", {
        company_id: companyId, location_id: locationId, location_type: "depot", name: "Depot", is_default: true,
        created_by: managerId,
      });
    }),
  ).toBe("accepted");
  const assetId = await seedAsset(companyId, managerId);
  return { companyId, ceoId, managerId, workerId, otherId, jobId, itemId, locationId, assetId, assignments };
}
type World = Awaited<ReturnType<typeof world>>;

/** The one place that makes an asset, with the rate it needs at commit. */
async function seedAsset(companyId: string, userId: string): Promise<string> {
  const assetId = randomUUID();
  expect(
    await together(async (query) => {
      await insert(query, "inventory.assets", {
        company_id: companyId, asset_id: assetId, name: "Scrubber", asset_type: "cleaning_machine", created_by: userId,
      });
      await insert(query, "inventory.asset_rates", {
        company_id: companyId, rate_id: randomUUID(), asset_id: assetId, cost_model: "per_hour", cost_rate: "15",
        currency: "GBP", set_by: userId,
      });
    }),
  ).toBe("accepted");
  return assetId;
}

// ---- submissions, opened and waiting --------------------------------------------------------------

const header = (w: World, id: string, type: string, shiftId: string | null, change: Row = {}): Row => ({
  company_id: w.companyId, submission_id: id, submission_type: type, job_id: w.jobId, submitter_id: w.workerId,
  shift_id: shiftId, requires_ceo: false, ...change,
});

async function shift(w: World, query: Query, workerId: string): Promise<string> {
  const shiftId = randomUUID();
  await insert(query, "operational.shift_keys", { company_id: w.companyId, shift_id: shiftId });
  await insert(query, "operational.shifts", {
    company_id: w.companyId, shift_id: shiftId, assignment_id: w.assignments[workerId], job_id: w.jobId,
    worker_id: workerId, status: "ended", started_at: START, ended_at: END, break_minutes: 30, recorded_by: workerId,
    start_received_at: START, end_received_at: END, offline_queued: false,
  });
  return shiftId;
}

interface Pending {
  readonly id: string;
  readonly shiftId: string | null;
}

async function open(w: World, id: string, query: Query): Promise<void> {
  await query("UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $2 WHERE submission_id = $1", [
    id,
    w.ceoId,
  ]);
}

async function pendingTimesheet(w: World, workerId = w.workerId, priced: Row = {}): Promise<Pending> {
  const id = randomUUID();
  let shiftId = "";
  expect(
    await together(async (query) => {
      shiftId = await shift(w, query, workerId);
      await insert(query, "review.submissions", header(w, id, "timesheet", shiftId, { submitter_id: workerId }));
      await insert(query, "review.timesheet_submissions", {
        company_id: w.companyId, submission_id: id, worker_id: workerId, assignment_id: w.assignments[workerId],
        started_at: START, ended_at: END, break_minutes: 30, worked_seconds: 27000, pm_closed: false,
        recorded_by: workerId, start_received_at: START, end_received_at: END, starts_before_assignment: false,
        ends_after_removal: false, ends_after_completion: false,
      });
      await insert(query, "review.timesheet_pricing", {
        company_id: w.companyId, submission_id: id, worked_seconds: 27000, rate: "20.00", rate_currency: "GBP",
        rate_source: "worker_profile", rate_set_by: w.ceoId, billable_seconds: 27000, gross_value: "150.00", ...priced,
      });
      await open(w, id, query);
    }),
  ).toBe("accepted");
  return { id, shiftId };
}

interface Cost extends Pending {
  readonly receiptId: string | null;
}

async function pendingExpense(
  w: World,
  change: Row = {},
  headerChange: Row = {},
  receipt = true,
  arrived = true,
): Promise<Cost> {
  const id = randomUUID();
  const receiptId = receipt ? randomUUID() : null;
  const direct = headerChange.is_direct === true;
  const sender = (headerChange.submitter_id as string | undefined) ?? w.workerId;
  expect(
    await together(async (query) => {
      await insert(query, "review.submissions", header(w, id, "expense", null, headerChange));
      await insert(query, "review.expense_submissions", {
        company_id: w.companyId, submission_id: id, amount: "185.00", currency: "GBP", category: "travel",
        date_incurred: "2026-03-01", description: "Train", billable_to_client: true,
        ...(direct ? { direct_reason: "Paid at the counter" } : {}), ...change,
      });
      if (receiptId !== null) {
        await insert(query, "review.files", {
          company_id: w.companyId, file_id: receiptId, submission_id: id, purpose: "receipt", position: 1,
          content_type: "image/png", byte_size: 10, uploaded_by: sender,
        });
        if (arrived) {
          await query("UPDATE review.files SET storage_key = $2, uploaded_at = clock_timestamp() WHERE file_id = $1", [
            receiptId, `${w.companyId}/files/${receiptId}`,
          ]);
        }
      }
      await open(w, id, query);
    }, pools.owner),
  ).toBe("accepted");
  return { id, shiftId: null, receiptId };
}

async function pendingReport(w: World): Promise<Pending> {
  const id = randomUUID();
  let shiftId = "";
  expect(
    await together(async (query) => {
      shiftId = await shift(w, query, w.workerId);
      await insert(query, "review.submissions", header(w, id, "report", shiftId));
      await insert(query, "review.report_submissions", { company_id: w.companyId, submission_id: id, work_summary: "Done" });
      await insert(query, "review.report_stock_lines", {
        company_id: w.companyId, submission_id: id, line_no: 1, stock_item_id: w.itemId, quantity: "2.500", unit: "litre",
      });
      await insert(query, "review.report_equipment_lines", {
        company_id: w.companyId, submission_id: id, line_no: 1, asset_id: w.assetId, duration_minutes: 90,
      });
      await open(w, id, query);
    }),
  ).toBe("accepted");
  return { id, shiftId };
}

// ---- records ---------------------------------------------------------------------------------------

const approve = (w: World, query: Query, submissionId: string, by = w.ceoId) =>
  query(
    `UPDATE review.submissions SET status = 'approved', decided_by = $2, decided_at = clock_timestamp()
      WHERE submission_id = $1`,
    [submissionId, by],
  );

/** A header, its approval facts copied from the submission unless `change` states them. */
async function headerRow(
  query: Query,
  submissionId: string,
  recordId: string,
  recordType: string,
  amount: string,
  change: Row = {},
): Promise<void> {
  const expressions: Row = {
    company_id: "company_id", record_id: recordId, record_type: recordType, job_id: "job_id",
    submission_id: "submission_id", line_no: ["inventory_mutation", "equipment_usage_record"].includes(recordType) ? 1 : 0,
    worker_id: "CASE WHEN is_direct THEN NULL ELSE coalesce(work_of, submitter_id) END", amount, currency: "GBP",
    approved_by: "decided_by", approved_at: "decided_at",
  };
  const fromRow = new Set(["company_id", "job_id", "submission_id", "worker_id", "approved_by", "approved_at"]);
  const values: unknown[] = [submissionId];
  const select = Object.entries({ ...expressions, ...change }).map(([column, value]) => {
    if (fromRow.has(column) && !(column in change)) return String(value);
    values.push(value);
    return `$${values.length}`;
  });
  await query(
    `INSERT INTO financial.records (${Object.keys({ ...expressions, ...change }).join(", ")})
     SELECT ${select.join(", ")} FROM review.submissions WHERE submission_id = $1`,
    values,
  );
}

const sheetRow = (w: World, recordId: string, sub: Pending, change: Row = {}): Row => ({
  company_id: w.companyId, record_id: recordId, shift_id: sub.shiftId, started_at: START, ended_at: END,
  work_date: "2026-03-02", break_minutes: 30, worked_seconds: 27000, billable_seconds: 27000, rate: "20.00",
  rate_source: "worker_profile", classification: "employee", pm_closed: false, ...change,
});
const expenseRow = (w: World, recordId: string, sub: Cost, change: Row = {}): Row => ({
  company_id: w.companyId, record_id: recordId, category: "travel", date_incurred: "2026-03-01", description: "Train",
  billable_to_client: true, receipt_file_id: sub.receiptId, ...change,
});
const lineRow = (w: World, recordId: string, sourceId: string, change: Row = {}): Row => ({
  company_id: w.companyId, record_id: recordId, source_record_id: sourceId, description: "Train", ...change,
});
const mutationRow = (w: World, recordId: string, change: Row = {}): Row => ({
  company_id: w.companyId, record_id: recordId, stock_item_id: w.itemId, quantity: "2.500", unit: "litre",
  location_id: w.locationId, unit_cost: "1.5000", ...change,
});
const usageRow = (w: World, recordId: string, change: Row = {}): Row => ({
  company_id: w.companyId, record_id: recordId, asset_id: w.assetId, duration_minutes: 90, cost_model: "per_hour",
  cost_rate: "15.00", ...change,
});

/** Approves a timesheet and writes its record, in one transaction. */
async function makeTimesheet(w: World, pool: Pool = pools.app, workerId = w.workerId) {
  const sub = await pendingTimesheet(w, workerId);
  const recordId = randomUUID();
  const result = await together(async (query) => {
    await approve(w, query, sub.id);
    await headerRow(query, sub.id, recordId, "timesheet_entry", "150.00");
    await insert(query, "financial.timesheet_entries", sheetRow(w, recordId, sub));
  }, pool);
  expect(result).toBe("accepted");
  return { sub, recordId };
}

async function makeExpense(w: World, pool: Pool = pools.app) {
  const sub = await pendingExpense(w);
  const [recordId, lineId] = [randomUUID(), randomUUID()];
  const result = await together(async (query) => {
    await approve(w, query, sub.id);
    await headerRow(query, sub.id, recordId, "expense_entry", "185.00");
    await insert(query, "financial.expense_entries", expenseRow(w, recordId, sub));
    await headerRow(query, sub.id, lineId, "invoice_line_item", "185.00");
    await insert(query, "financial.invoice_line_items", lineRow(w, lineId, recordId));
  }, pool);
  expect(result).toBe("accepted");
  return { sub, recordId, lineId };
}

async function makeReport(w: World, pool: Pool = pools.app) {
  const sub = await pendingReport(w);
  const [mutationId, usageId] = [randomUUID(), randomUUID()];
  const result = await together(async (query) => {
    await approve(w, query, sub.id);
    await headerRow(query, sub.id, mutationId, "inventory_mutation", "3.75");
    await insert(query, "financial.inventory_mutations", mutationRow(w, mutationId));
    await headerRow(query, sub.id, usageId, "equipment_usage_record", "22.50");
    await insert(query, "financial.equipment_usage_records", usageRow(w, usageId));
  }, pool);
  expect(result).toBe("accepted");
  return { sub, mutationId, usageId };
}

// ---- corrections -----------------------------------------------------------------------------------

const requestRow = (w: World, requestId: string, recordId: string, change: Row = {}): Row => ({
  company_id: w.companyId, request_id: requestId, record_id: recordId, kind: "void", reason: "Entered on the wrong job",
  base_sequence: 0, requested_by: w.managerId, ...change,
});
async function ask(w: World, recordId: string, change: Row = {}): Promise<string> {
  const requestId = randomUUID();
  expect(
    await run(
      insertText("financial.correction_requests", requestRow(w, requestId, recordId, change)),
      Object.values(requestRow(w, requestId, recordId, change)),
      pools.app,
    ),
  ).toBe("accepted");
  return requestId;
}

const decide = (query: Query, requestId: string, by: string, status = "approved") =>
  query(
    `UPDATE financial.correction_requests SET status = $3, decided_by = $2, decided_at = clock_timestamp(),
            decision_note = CASE WHEN $3 = 'rejected' THEN 'Not a mistake at all' END
      WHERE request_id = $1`,
    [requestId, by, status],
  );

/** The correction record of a request, its approval facts and job taken from the rows unless stated. */
async function correct(query: Query, requestId: string, recordId: string, values: Row): Promise<void> {
  const copied: Row = { job_id: "r.job_id", currency: "r.currency", approved_by: "q.decided_by", approved_at: "q.decided_at" };
  const row: Row = { sequence: 1, kind: "void", previous_amount: "150.00", corrected_amount: "0.00", ...values };
  const stated = Object.entries(row);
  const fromRows = Object.entries(copied).filter(([column]) => !(column in row));
  const columns = [...stated, ...fromRows].map(([column]) => column);
  await query(
    `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, ${columns.join(", ")})
     SELECT q.company_id, $1, q.request_id, $3, ${[...stated.map((_, i) => `$${i + 4}`), ...fromRows.map(([, from]) => String(from))].join(", ")}
       FROM financial.correction_requests AS q
       JOIN financial.records AS r ON r.company_id = q.company_id AND r.record_id = $3
      WHERE q.request_id = $2`,
    [randomUUID(), requestId, recordId, ...stated.map(([, value]) => value)],
  );
}
const setStatus = (query: Query, recordId: string, status: string) =>
  query("UPDATE financial.records SET status = $2 WHERE record_id = $1", [recordId, status]);

const SHEET_VOID = { corrected_quantity: 0, corrected_unit_value: "20", corrected_worked_seconds: 0 };

const approveCorrection = (
  w: World,
  requestId: string,
  recordId: string,
  values: Row,
  status = "voided",
  by = w.ceoId,
) =>
  together(async (query) => {
    await decide(query, requestId, by);
    await correct(query, requestId, recordId, values);
    await setStatus(query, recordId, status);
  }, pools.app);

// ---- payroll ----------------------------------------------------------------------------------------

const exportRow = (w: World, exportId: string, change: Row = {}): Row => ({
  company_id: w.companyId, export_id: exportId, period_start: "2026-03-01", period_end: "2026-03-07",
  created_by: w.ceoId, ...change,
});
const payRow = (w: World, payrollId: string, exportId: string, change: Row = {}): Row => ({
  company_id: w.companyId, payroll_record_id: payrollId, export_id: exportId, worker_id: w.workerId,
  classification: "employee", worked_seconds: 27000, billable_seconds: 27000, gross_value: "150.00", entry_count: 1,
  ...change,
});
const claimRow = (w: World, recordId: string, payrollId: string, change: Row = {}): Row => ({
  company_id: w.companyId, record_id: recordId, payroll_record_id: payrollId, worked_seconds: 27000,
  billable_seconds: 27000, gross_value: "150.00", correction_sequence: 0, ...change,
});
async function makeExport(w: World, recordId: string, pool: Pool = pools.app) {
  const [exportId, payrollId] = [randomUUID(), randomUUID()];
  const result = await together(async (query) => {
    await insert(query, "financial.payroll_exports", exportRow(w, exportId));
    await insert(query, "financial.payroll_records", payRow(w, payrollId, exportId));
    await insert(query, "financial.payroll_record_entries", claimRow(w, recordId, payrollId));
  }, pool);
  expect(result).toBe("accepted");
  return { exportId, payrollId };
}

/** One valid row in every table. */
async function ledger() {
  const w = await world();
  const sheet = await makeTimesheet(w);
  const cost = await makeExpense(w);
  const report = await makeReport(w);
  const pendingId = await ask(w, cost.recordId);
  const doneId = await ask(w, sheet.recordId);
  const exported = await makeExport(w, sheet.recordId);
  expect(await approveCorrection(w, doneId, sheet.recordId, SHEET_VOID)).toBe("accepted");
  return { w, sheet, cost, report, pendingId, doneId, ...exported };
}

// ===================================================================================================

describe("the catalogue (§3.2 to §3.6, §3.10)", () => {
  it("has exactly these columns", async () => {
    const found = await lines(
      `SELECT c.relname || ': ' || string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
                || CASE WHEN a.attnotnull THEN '' ELSE '?' END, ', ' ORDER BY a.attnum) AS line
         FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE c.relnamespace = 'financial'::regnamespace AND c.relkind = 'r'
        GROUP BY c.relname ORDER BY c.relname COLLATE "C"`,
    );
    const id = "record_id uuid, company_id uuid, record_type text";
    const t = "timestamp with time zone";
    expect(found).toEqual([
      `correction_records: correction_id uuid, company_id uuid, request_id uuid, record_id uuid, sequence integer, kind text, job_id uuid, currency text, previous_amount numeric(30,2), corrected_amount numeric(30,2), delta numeric(30,2), corrected_quantity numeric(19,3)?, corrected_unit_value numeric(12,4)?, corrected_worked_seconds integer?, corrected_category text?, corrected_date_incurred date?, corrected_description text?, approved_by uuid, approved_at ${t}, created_xact xid8`,
      `correction_requests: request_id uuid, company_id uuid, record_id uuid, kind text, reason text, new_quantity numeric(19,3)?, new_worked_seconds integer?, new_unit_value numeric(12,4)?, new_amount numeric(30,2)?, new_category text?, new_date_incurred date?, new_description text?, base_sequence integer, requested_by uuid, requested_at ${t}, status text, decided_by uuid?, decided_at ${t}?, decision_note text?, decided_xact xid8?`,
      `equipment_usage_records: ${id}, asset_id uuid, duration_minutes bigint, cost_model text, cost_rate numeric(10,2)`,
      `expense_entries: ${id}, category text, date_incurred date, description text, billable_to_client boolean, receipt_file_id uuid?, receipt_override_reason text?, direct_reason text?`,
      `inventory_mutations: ${id}, stock_item_id uuid, quantity numeric(12,3), unit text, location_id uuid, unit_cost numeric(12,4)`,
      `invoice_line_items: ${id}, source_record_id uuid, description text, inclusion_status text`,
      `payroll_exports: export_id uuid, company_id uuid, period_start date, period_end date, created_by uuid, created_at ${t}, created_xact xid8`,
      "payroll_record_entries: record_id uuid, company_id uuid, payroll_record_id uuid, worked_seconds bigint, billable_seconds bigint, gross_value numeric(30,2), correction_sequence integer",
      "payroll_records: payroll_record_id uuid, company_id uuid, export_id uuid, worker_id uuid, classification text, worked_seconds bigint, billable_seconds bigint, gross_value numeric(30,2), entry_count integer",
      `records: record_id uuid, company_id uuid, record_type text, job_id uuid, submission_id uuid, line_no integer, worker_id uuid?, submitted_by uuid, is_direct boolean, amount numeric(30,2), currency text, status text, approved_by uuid, approved_at ${t}`,
      `timesheet_entries: ${id}, shift_id uuid, started_at ${t}, ended_at ${t}, work_date date, break_minutes integer, worked_seconds bigint, billable_seconds bigint, rate numeric(10,2), rate_source text, classification text, pm_closed boolean, billable_adjustment_reason text?`,
    ]);
  });

  it("gives the app exactly the granted columns, and the worker and runtime roles nothing", async () => {
    const privileges = (role: string) =>
      lines(
        `SELECT c.relname || ' ' || p.p || ' ' || string_agg(a.attname, ',' ORDER BY a.attname COLLATE "C") AS line
           FROM pg_class c
           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
           CROSS JOIN (VALUES ('INSERT'), ('UPDATE')) AS p(p)
          WHERE c.relnamespace = 'financial'::regnamespace AND c.relkind = 'r'
            AND has_column_privilege('${role}', c.oid, a.attnum, p.p)
          GROUP BY c.relname, p.p ORDER BY c.relname COLLATE "C", p.p`,
      );
    const withheld: Record<string, readonly string[]> = {
      records: ["status", "submitted_by", "is_direct"],
      timesheet_entries: ["record_type"],
      expense_entries: ["record_type"],
      inventory_mutations: ["record_type"],
      equipment_usage_records: ["record_type"],
      invoice_line_items: ["record_type", "inclusion_status"],
      correction_requests: ["requested_at", "status", "decided_by", "decided_at", "decision_note", "decided_xact"],
      correction_records: ["delta", "created_xact"],
      payroll_exports: ["created_at", "created_xact"],
    };
    const updates: Record<string, string> = {
      records: "status",
      correction_requests: "decided_at,decided_by,decision_note,status",
    };
    const columns = await rows<{ t: string; c: string }>(
      `SELECT c.relname AS t, a.attname AS c FROM pg_class c
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE c.relnamespace = 'financial'::regnamespace AND c.relkind = 'r'
        ORDER BY a.attname COLLATE "C"`,
    );
    const expected = TABLES.flatMap((table) => {
      const inserted = columns.filter(({ t, c }) => t === table && !withheld[table]?.includes(c)).map(({ c }) => c);
      const changed = updates[table];
      return [`${table} INSERT ${inserted.join(",")}`, ...(changed === undefined ? [] : [`${table} UPDATE ${changed}`])];
    });
    expect(await privileges("ledger_app")).toEqual(expected);
    for (const role of ["ledger_worker", "ledger_runtime"]) expect(await privileges(role)).toEqual([]);
    expect(await lines(`SELECT has_schema_privilege('ledger_runtime', 'financial', 'USAGE')::text AS line`)).toEqual(["false"]);
    // Phase 6 §3.4: the worker reads the two views of accounting and nothing else of the schema.
    expect(
      await lines(
        `SELECT c.relname || ' ' || r AS line FROM pg_class c, unnest(ARRAY['ledger_worker','ledger_runtime']) AS r
          WHERE c.relnamespace = 'financial'::regnamespace AND c.relkind IN ('r','v')
            AND has_any_column_privilege(r, c.oid, 'SELECT, INSERT, UPDATE') ORDER BY c.relname COLLATE "C"`,
      ),
    ).toEqual(["accounting_expense_changes ledger_worker", "accounting_expenses ledger_worker"]);
    expect(
      await lines(
        `SELECT c.relname AS line FROM pg_class c WHERE c.relnamespace = 'financial'::regnamespace AND c.relkind = 'r'
            AND has_table_privilege('ledger_app', c.oid, 'SELECT') ORDER BY c.relname COLLATE "C"`,
      ),
    ).toEqual([...TABLES]);
    expect(
      await lines(
        `SELECT c.relname || ' ' || r AS line FROM pg_class c, unnest(ARRAY['ledger_app','ledger_worker','ledger_runtime']) AS r
          WHERE c.relnamespace = 'financial'::regnamespace AND c.relkind = 'r'
            AND (has_table_privilege(r, c.oid, 'DELETE') OR has_table_privilege(r, c.oid, 'TRUNCATE'))`,
      ),
    ).toEqual([]);
  });

  it("refuses a withheld column to the app, and every access to the worker", async () => {
    const w = await world();
    const sub = await pendingTimesheet(w);
    for (const column of ["submitted_by", "is_direct", "status"]) {
      const value = column === "submitted_by" ? w.workerId : column === "is_direct" ? false : "voided";
      expect(
        await together(async (query) => {
          await approve(w, query, sub.id);
          await headerRow(query, sub.id, randomUUID(), "timesheet_entry", "150.00", { [column]: value });
        }, pools.app),
      ).toBe("42501");
    }
    for (const table of TABLES) {
      expect.soft(await run(`SELECT 1 FROM financial.${table}`, [], pools.worker), table).toBe("42501");
      const insertOne = `INSERT INTO financial.${table} (company_id) VALUES ($1)`;
      expect.soft(await run(insertOne, [w.companyId], pools.worker), table).toBe("42501");
    }
  });

  it("has these constraints and indexes", async () => {
    const found = await lines(
      `SELECT conname::text AS line FROM pg_constraint WHERE connamespace = 'financial'::regnamespace
          AND contype IN ('p','u','f','c')
       UNION SELECT indexname::text FROM pg_indexes WHERE schemaname = 'financial'
       ORDER BY line`,
    );
    const per = (table: string, ...names: string[]) => names.map((name) => `${table}_${name}`);
    const expected = [
      ...TABLES.flatMap((table) => per(table, "pkey", "company_id_fkey")),
      ...per(
        "records", "submission_key", "type_key", "type_check", "line_no_check", "worker_check", "direct_check",
        "amount_check", "currency_check", "status_check", "job_id_fkey", "submission_id_fkey", "worker_id_fkey",
        "submitted_by_fkey", "approved_by_fkey", "company_id_approved_at_idx", "company_id_job_id_approved_at_idx",
        "company_id_worker_id_approved_at_idx",
      ),
      "records_corrected_charge_idx",
      ...["timesheet_entries", "expense_entries", "inventory_mutations", "equipment_usage_records", "invoice_line_items"]
        .flatMap((table) => per(table, "record_id_fkey")),
      ...per("timesheet_entries", "rate_source_check", "classification_check", "billable_adjustment_reason_check", "company_id_work_date_idx"),
      ...per("expense_entries", "category_check", "description_check", "receipt_override_reason_check", "direct_reason_check"),
      ...per("inventory_mutations", "quantity_check", "unit_check", "unit_cost_check", "stock_item_id_fkey", "location_id_fkey"),
      ...per("equipment_usage_records", "duration_check", "cost_model_check", "cost_rate_check", "asset_id_fkey"),
      ...per("invoice_line_items", "source_record_id_fkey", "description_check", "inclusion_status_check"),
      ...per(
        "correction_requests", "record_id_fkey", "pending_key", "kind_check", "reason_check", "new_category_check",
        "new_description_check", "new_values_check", "base_sequence_check", "status_check", "decided_check",
        "decision_note_check", "requested_by_fkey", "decided_by_fkey", "company_id_status_requested_at_idx",
        "company_id_record_id_requested_at_idx",
      ),
      ...per(
        "correction_records", "sequence_key", "request_key", "record_id_fkey", "request_id_fkey", "job_id_fkey",
        "approved_by_fkey", "sequence_check", "kind_check", "amount_check", "values_check", "category_check",
        "description_check", "company_id_approved_at_idx",
      ),
      ...per("payroll_exports", "period_check", "created_by_fkey", "company_id_created_at_idx"),
      ...per(
        "payroll_records", "worker_key", "export_id_fkey", "worker_id_fkey", "classification_check",
        "entry_count_check", "gross_value_check",
      ),
      ...per("payroll_record_entries", "record_id_fkey", "payroll_record_id_fkey", "company_id_payroll_record_id_idx"),
    ];
    expect([...found].sort()).toEqual(expected.sort());
  });

  it("has exactly these triggers", async () => {
    const found = await lines(
      `SELECT c.relname || ' ' || t.tgname AS line FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relnamespace = 'financial'::regnamespace AND NOT t.tgisinternal
        ORDER BY c.relname COLLATE "C", t.tgname COLLATE "C"`,
    );
    const own: Record<string, readonly string[]> = {
      records: ["records_approved_only", "records_child_present", "records_status_only"],
      correction_records: ["correction_records_match_request", "correction_requests_applied"],
      correction_requests: ["correction_requests_applied", "correction_requests_rules"],
      payroll_records: ["payroll_records_totals"],
      payroll_record_entries: ["payroll_record_entries_rules", "payroll_records_totals"],
    };
    for (const table of ["timesheet_entries", "expense_entries", "inventory_mutations", "equipment_usage_records", "invoice_line_items"]) {
      own[table] = [`${table}_matches_source`];
    }
    const expected = TABLES.flatMap((table) =>
      [
        ...(own[table] ?? []),
        `${table}_no_delete`,
        `${table}_no_truncate`,
        ...(table === "records" || table === "correction_requests" ? [] : [`${table}_no_update`]),
      ]
        .sort()
        .map((name) => `${table} ${name}`),
    );
    expect(found).toEqual(expected);
  });

  it("revokes every function from the public, with invoker's rights and a fixed search path", async () => {
    const found = await lines(
      `SELECT p.prosecdef::text || ' ' || has_function_privilege('public', p.oid, 'EXECUTE')::text || ' '
              || array_to_string(p.proconfig, ',') || ' ' || (p.prosrc ~ 'set_config')::text AS line
         FROM pg_proc p WHERE p.pronamespace = 'financial'::regnamespace`,
    );
    expect(found).toHaveLength(17);
    expect(new Set(found)).toEqual(new Set(["false false search_path=pg_catalog false"]));
  });

  it("names no role in a trigger or a check (D-43)", async () => {
    const found = await lines(
      `SELECT p.prosrc AS line FROM pg_proc p WHERE p.pronamespace = 'financial'::regnamespace
       UNION ALL SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'financial'::regnamespace`,
    );
    expect(found.filter((text) => /'(ceo|pm)'|user_roles/.test(text))).toEqual([]);
  });
});

describe("every check and key, tried with the triggers off (G5-05, G5-09)", () => {
  it("refuses each by name", async () => {
    const l = await ledger();
    const other = await ledger();
    const none = randomUUID();
    const { w } = l;
    // [constraint, table, statement, values]
    const tries: [string, (typeof TABLES)[number], string, unknown[]?][] = [];
    const set = (constraint: string, table: (typeof TABLES)[number], change: string, key: string, id: string, value?: unknown) =>
      tries.push([constraint, table, `UPDATE financial.${table} SET ${change} WHERE ${key} = $1`, value === undefined ? [id] : [id, value]]);
    const record = (constraint: string, change: string, id = l.sheet.recordId, value?: unknown) =>
      set(constraint, "records", change, "record_id", id, value);

    record("records_type_check", "record_type = 'other'");
    record("records_line_no_check", "line_no = 1");
    record("records_line_no_check", "line_no = 0", l.report.mutationId);
    record("records_worker_check", "worker_id = NULL");
    record("records_direct_check", "is_direct = true, worker_id = NULL");
    record("records_amount_check", "amount = -0.01");
    record("records_amount_check", "amount = 'NaN'");
    record("records_currency_check", "currency = 'gbp'");
    record("records_status_check", "status = 'synced'");
    record("records_job_id_fkey", "job_id = $2", l.sheet.recordId, other.w.jobId);
    record("records_submission_id_fkey", "submission_id = $2", l.sheet.recordId, other.sheet.sub.id);
    record("records_worker_id_fkey", "worker_id = $2", l.sheet.recordId, other.w.workerId);
    record("records_submitted_by_fkey", "submitted_by = $2", l.sheet.recordId, other.w.workerId);
    record("records_approved_by_fkey", "approved_by = $2", l.sheet.recordId, other.w.ceoId);
    // A new row, since a record with children is answered first by their keys.
    tries.push([
      "records_company_id_fkey", "records",
      `INSERT INTO financial.records SELECT (jsonb_populate_record(r, jsonb_build_object('company_id', $2::uuid, 'record_id', $3::uuid))).*
         FROM financial.records r WHERE record_id = $1`,
      [l.sheet.recordId, none, randomUUID()],
    ]);
    record("records_submission_key", "submission_id = $2, record_type = 'expense_entry'", l.sheet.recordId, l.cost.sub.id);

    const sheet = (constraint: string, change: string, value?: unknown) =>
      set(constraint, "timesheet_entries", change, "record_id", l.sheet.recordId, value);
    sheet("timesheet_entries_classification_check", "classification = 'subcontractor'");
    sheet("timesheet_entries_rate_source_check", "rate_source = 'other'");
    sheet("timesheet_entries_billable_adjustment_reason_check", "billable_adjustment_reason = ' x'");
    // Each kind's row under an id that has no header of that kind.
    for (const [table, recordId] of [
      ["timesheet_entries", l.sheet.recordId],
      ["expense_entries", l.cost.recordId],
      ["inventory_mutations", l.report.mutationId],
      ["equipment_usage_records", l.report.usageId],
      ["invoice_line_items", l.cost.lineId],
    ] as const) {
      const columns = (
        await lines(
          `SELECT attname::text AS line FROM pg_attribute WHERE attrelid = 'financial.${table}'::regclass
              AND attnum > 0 AND NOT attisdropped AND attgenerated = '' ORDER BY attnum`,
        )
      ).join(", ");
      tries.push([
        `${table}_record_id_fkey`, table,
        `INSERT INTO financial.${table} (${columns})
         SELECT ${columns.replace("record_id", "$2::uuid")} FROM financial.${table} WHERE record_id = $1`,
        [recordId, randomUUID()],
      ]);
    }

    const expense = (constraint: string, change: string) =>
      set(constraint, "expense_entries", change, "record_id", l.cost.recordId);
    expense("expense_entries_category_check", "category = 'fuel'");
    expense("expense_entries_description_check", "description = repeat('a', 501)");
    expense("expense_entries_receipt_override_reason_check", "receipt_override_reason = ''");
    expense("expense_entries_direct_reason_check", "direct_reason = E'a\\tb'");

    const mutation = (constraint: string, change: string, value?: unknown) =>
      set(constraint, "inventory_mutations", change, "record_id", l.report.mutationId, value);
    mutation("inventory_mutations_quantity_check", "quantity = 0");
    mutation("inventory_mutations_quantity_check", "quantity = 'NaN'");
    mutation("inventory_mutations_unit_check", "unit = E'a\\nb'");
    mutation("inventory_mutations_unit_cost_check", "unit_cost = -1");
    mutation("inventory_mutations_stock_item_id_fkey", "stock_item_id = $2", other.w.itemId);
    mutation("inventory_mutations_location_id_fkey", "location_id = $2", other.w.locationId);

    const usage = (constraint: string, change: string, value?: unknown) =>
      set(constraint, "equipment_usage_records", change, "record_id", l.report.usageId, value);
    usage("equipment_usage_records_asset_id_fkey", "asset_id = $2", other.w.assetId);
    usage("equipment_usage_records_duration_check", "duration_minutes = 0");
    usage("equipment_usage_records_cost_model_check", "cost_model = 'per_day'");
    usage("equipment_usage_records_cost_rate_check", "cost_rate = 'NaN'");

    const line = (constraint: string, change: string, value?: unknown) =>
      set(constraint, "invoice_line_items", change, "record_id", l.cost.lineId, value);
    line("invoice_line_items_description_check", "description = ''");
    line("invoice_line_items_inclusion_status_check", "inclusion_status = 'invoiced'");
    line("invoice_line_items_source_record_id_fkey", "source_record_id = $2", other.cost.recordId);

    const request = (constraint: string, change: string, value?: unknown) =>
      set(constraint, "correction_requests", change, "request_id", l.pendingId, value);
    request("correction_requests_kind_check", "kind = 'delete'");
    request("correction_requests_reason_check", "reason = 'too short'");
    request("correction_requests_new_category_check", "new_category = 'fuel'");
    request("correction_requests_new_description_check", "new_description = ''");
    request("correction_requests_new_values_check", "new_amount = 'NaN'");
    request("correction_requests_base_sequence_check", "base_sequence = -1");
    request("correction_requests_status_check", "status = 'done', decided_by = requested_by, decided_at = now()");
    request("correction_requests_decided_check", "status = 'approved'");
    request("correction_requests_decision_note_check", "status = 'rejected', decided_by = requested_by, decided_at = now()");
    request("correction_requests_record_id_fkey", "record_id = $2", other.cost.recordId);
    request("correction_requests_requested_by_fkey", "requested_by = $2", other.w.managerId);
    set("correction_requests_decided_by_fkey", "correction_requests", "decided_by = $2", "request_id", l.doneId, other.w.ceoId);
    tries.push([
      "correction_requests_pending_key", "correction_requests",
      `INSERT INTO financial.correction_requests (company_id, request_id, record_id, kind, reason, base_sequence, requested_by)
       SELECT company_id, $2, record_id, kind, reason, base_sequence, requested_by
         FROM financial.correction_requests WHERE request_id = $1`,
      [l.pendingId, none],
    ]);

    const made = (constraint: string, change: string, value?: unknown) =>
      set(constraint, "correction_records", change, "request_id", l.doneId, value);
    made("correction_records_sequence_check", "sequence = 0");
    made("correction_records_kind_check", "kind = 'delete'");
    made("correction_records_amount_check", "corrected_amount = -1");
    made("correction_records_amount_check", "previous_amount = 'NaN'");
    made("correction_records_values_check", "corrected_quantity = 1");
    made("correction_records_values_check", "corrected_unit_value = 'NaN'");
    made("correction_records_values_check", "kind = 'adjustment'");
    made("correction_records_values_check", "kind = 'adjustment', corrected_quantity = 1, corrected_worked_seconds = 1, corrected_unit_value = 0");
    made("correction_records_category_check", "corrected_category = 'fuel'");
    made("correction_records_description_check", "corrected_description = ''");
    made("correction_records_record_id_fkey", "record_id = $2", other.sheet.recordId);
    made("correction_records_request_id_fkey", "request_id = $2", other.doneId);
    made("correction_records_job_id_fkey", "job_id = $2", other.w.jobId);
    made("correction_records_approved_by_fkey", "approved_by = $2", other.w.ceoId);
    for (const [constraint, key] of [["correction_records_request_key", "record_id"], ["correction_records_sequence_key", "request_id"]] as const) {
      const columns = "company_id, request_id, record_id, sequence, kind, job_id, currency, previous_amount, corrected_amount, approved_by, approved_at";
      const [from, changed] = key === "record_id" ? ["record_id", l.cost.recordId] : ["request_id", l.pendingId];
      tries.push([
        constraint, "correction_records",
        `INSERT INTO financial.correction_records (correction_id, ${columns})
         SELECT $2, ${columns.replace(from, "$3::uuid")} FROM financial.correction_records WHERE request_id = $1`,
        [l.doneId, none, changed],
      ]);
    }

    const exports = (constraint: string, change: string, value?: unknown) =>
      set(constraint, "payroll_exports", change, "export_id", l.exportId, value);
    exports("payroll_exports_period_check", "period_end = period_start - 1");
    exports("payroll_exports_created_by_fkey", "created_by = $2", other.w.ceoId);
    const pay = (constraint: string, change: string, value?: unknown) =>
      set(constraint, "payroll_records", change, "payroll_record_id", l.payrollId, value);
    pay("payroll_records_classification_check", "classification = 'subcontractor'");
    pay("payroll_records_entry_count_check", "entry_count = 0");
    pay("payroll_records_gross_value_check", "gross_value = 'NaN'");
    pay("payroll_records_export_id_fkey", "export_id = $2", other.exportId);
    pay("payroll_records_worker_id_fkey", "worker_id = $2", other.w.workerId);
    tries.push([
      "payroll_records_worker_key", "payroll_records",
      `INSERT INTO financial.payroll_records SELECT (jsonb_populate_record(p, jsonb_build_object('payroll_record_id', $2::uuid))).*
         FROM financial.payroll_records p WHERE payroll_record_id = $1`,
      [l.payrollId, none],
    ]);
    const claim = (constraint: string, change: string, value: unknown) =>
      set(constraint, "payroll_record_entries", change, "record_id", l.sheet.recordId, value);
    claim("payroll_record_entries_record_id_fkey", "record_id = $2", l.cost.recordId);
    claim("payroll_record_entries_payroll_record_id_fkey", "payroll_record_id = $2", other.payrollId);
    // As the owner, one entry in two exports (G5-11a).
    tries.push([
      "payroll_record_entries_pkey", "payroll_record_entries",
      `INSERT INTO financial.payroll_record_entries SELECT * FROM financial.payroll_record_entries WHERE record_id = $1`,
      [l.sheet.recordId],
    ]);

    for (const [constraint, table, text, values] of tries) {
      const result = await bare(table, text, values);
      expect.soft(result.split(" ")[1], `${constraint}: ${text}`).toBe(constraint);
    }
    expect(w.companyId).not.toBe(other.w.companyId);
  });
});

describe("no delete, no truncate, no rewrite (G5-03, G5-04)", () => {
  it("refuses DELETE and TRUNCATE to every role, the owner and a cascade included", async () => {
    await ledger();
    for (const table of TABLES) {
      for (const pool of [pools.app, pools.worker]) {
        expect.soft(await run(`DELETE FROM financial.${table}`, [], pool), table).toBe("42501");
        expect.soft(await run(`TRUNCATE financial.${table}`, [], pool), table).toBe("42501");
      }
      expect.soft(await run(`DELETE FROM financial.${table}`)).toBe(refused(`${table}_no_delete`));
      // A referenced table cannot be truncated alone, so the cascade is what reaches its trigger.
      expect.soft(await run(`TRUNCATE financial.${table} CASCADE`), table).toBe(refused(`${table}_no_truncate`));
    }
  });

  it("changes no content, for the app by grant and for the owner by trigger", async () => {
    const l = await ledger();
    for (const table of TABLES) {
      const columns = await lines(
        `SELECT attname::text AS line FROM pg_attribute WHERE attrelid = 'financial.${table}'::regclass
            AND attnum > 0 AND NOT attisdropped AND attgenerated = ''`,
      );
      const trigger = table === "records" ? "records_status_only" : table === "correction_requests" ? "correction_requests_rules" : `${table}_no_update`;
      for (const column of columns) {
        if (table === "records" && column === "status") continue;
        const text = `UPDATE financial.${table} SET ${column} = ${column} WHERE company_id = $1`;
        const byApp = table === "correction_requests" && /^(status|decided_by|decided_at|decision_note)$/.test(column) ? null : "42501";
        if (byApp !== null) expect.soft(await run(text, [l.w.companyId], pools.app), `${table}.${column}`).toBe(byApp);
        // A status-less update of a record is refused too: nothing but a correction's status passes.
        expect.soft(await run(text, [l.w.companyId]), `${table}.${column}`).toBe(refused(trigger));
      }
    }
    expect.soft(await run("UPDATE financial.records SET status = 'adjusted' WHERE record_id = $1", [l.cost.recordId], pools.app)).toBe(
      refused("records_status_only"),
    );
    // Content of a waiting request, as the owner; and a decided one.
    expect.soft(await run("UPDATE financial.correction_requests SET reason = 'Another reason here' WHERE request_id = $1", [l.pendingId])).toBe(
      refused("correction_requests_rules"),
    );
    expect.soft(await together((query) => decide(query, l.doneId, l.w.ceoId, "rejected"), pools.app)).toBe(
      refused("correction_requests_rules"),
    );
    expect.soft(await together((query) => decide(query, l.pendingId, l.w.ceoId, "rejected"), pools.app)).toBe("accepted");
    expect.soft(await together((query) => decide(query, l.pendingId, l.w.ceoId), pools.app)).toBe(
      refused("correction_requests_rules"),
    );
  });
});

describe("a record only from this transaction's approval (G5-06, invariant 1)", () => {
  it("refuses a submission that is waiting, rejected, unknown or approved earlier, and facts that differ", async () => {
    const w = await world();
    const sub = await pendingTimesheet(w);
    const rejected = await pendingTimesheet(w, w.otherId);
    expect(
      await together(async (query) => {
        await query(
          `UPDATE review.submissions SET status = 'rejected', decided_by = $2, decided_at = clock_timestamp()
            WHERE submission_id = $1`,
          [rejected.id, w.ceoId],
        );
        await insert(query, "review.rejections", { company_id: w.companyId, submission_id: rejected.id, reason: "Not these hours" });
      }),
    ).toBe("accepted");

    const attemptHeader = (submissionId: string, change: Row = {}, approved = true) =>
      together(async (query) => {
        if (approved) await approve(w, query, sub.id);
        await headerRow(query, submissionId, randomUUID(), "timesheet_entry", "150.00", {
          approved_by: w.ceoId, ...change,
        });
      }, pools.app);
    // Waiting and rejected submissions have no approval facts to copy, so state them.
    const facts = { approved_at: new Date().toISOString() };
    expect.soft(await attemptHeader(sub.id, facts, false)).toBe(refused("records_approved_only"));
    expect.soft(await attemptHeader(rejected.id, facts, false)).toBe(refused("records_approved_only"));
    expect.soft(
      await run(
        `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
           amount, currency, approved_by, approved_at)
         VALUES ($1, $2, 'timesheet_entry', $3, $4, 0, $5, 150, 'GBP', $6, now())`,
        [w.companyId, randomUUID(), w.jobId, randomUUID(), w.workerId, w.ceoId],
        pools.app,
      ),
    ).toBe(refused("records_approved_only"));
    for (const change of [
      { approved_by: w.managerId },
      { approved_at: "2026-03-03T09:00:00Z" },
      { job_id: randomUUID() },
      { worker_id: w.otherId },
      { record_type: "expense_entry" },
      { record_type: "inventory_mutation", line_no: 1 },
    ]) {
      expect.soft(await attemptHeader(sub.id, change), JSON.stringify(change)).toBe(refused("records_approved_only"));
    }
    // Approved, committed, and only then recorded.
    expect(await together((query) => approve(w, query, sub.id), pools.app)).toBe("accepted");
    expect.soft(
      await together((query) => headerRow(query, sub.id, randomUUID(), "timesheet_entry", "150.00"), pools.app),
    ).toBe(refused("records_approved_only"));
  });

  it("sets who sent it and whether it is direct, and takes the author of a re-entry", async () => {
    const w = await world();
    const rejected = await pendingExpense(w, {}, {}, false);
    expect(
      await together(async (query) => {
        await query(
          `UPDATE review.submissions SET status = 'rejected', decided_by = $2, decided_at = clock_timestamp()
            WHERE submission_id = $1`,
          [rejected.id, w.ceoId],
        );
        await insert(query, "review.rejections", { company_id: w.companyId, submission_id: rejected.id, reason: "Not this cost" });
      }),
    ).toBe("accepted");
    const again = await pendingExpense(
      w,
      { billable_to_client: false },
      { submitter_id: w.managerId, work_of: w.workerId, rejected_submission_ref: rejected.id },
      false,
    );
    const recordId = randomUUID();
    const record = (change: Row) =>
      together(async (query) => {
        await approve(w, query, again.id);
        await headerRow(query, again.id, recordId, "expense_entry", "185.00", change);
        await insert(query, "financial.expense_entries", expenseRow(w, recordId, again, { billable_to_client: false }));
      }, pools.app);
    expect(await record({ worker_id: w.managerId })).toBe(refused("records_approved_only"));
    expect(await record({})).toBe("accepted");
    expect(await rows("SELECT worker_id, submitted_by, is_direct FROM financial.records WHERE record_id = $1", [recordId])).toEqual([
      { worker_id: w.workerId, submitted_by: w.managerId, is_direct: false },
    ]);
  });
});

describe("a record holds what was approved (G5-07, INV5-02)", () => {
  /** One record, its header and kind row, in the transaction that approves. */
  const record = (
    w: World,
    sub: Pending,
    type: string,
    amount: string,
    table: string,
    row: (recordId: string) => Row,
    headerChange: Row = {},
  ) => {
    const recordId = randomUUID();
    return together(async (query) => {
      await approve(w, query, sub.id);
      await headerRow(query, sub.id, recordId, type, amount, headerChange);
      await insert(query, table, row(recordId));
    }, pools.app);
  };

  it("refuses each wrong value of a timesheet entry, the worker's current rate and billable pricing included", async () => {
    const w = await world();
    const sub = await pendingTimesheet(w);
    const sheet = (change: Row, amount = "150.00", headerChange: Row = {}) =>
      record(w, sub, "timesheet_entry", amount, "financial.timesheet_entries", (id) => sheetRow(w, id, sub, change), headerChange);
    for (const change of [
      { shift_id: randomUUID() },
      { started_at: "2026-03-02T08:00:00.000001Z" },
      { ended_at: "2026-03-02T17:00:00Z" },
      { work_date: "2026-03-03" },
      { break_minutes: 29 },
      { worked_seconds: 28800 },
      { billable_seconds: 3600 },
      { rate: "21.00" },
      { rate_source: "job_assignment_override" },
      { pm_closed: true },
      { billable_adjustment_reason: "Left early" },
    ]) {
      expect.soft(await sheet(change), JSON.stringify(change)).toBe(refused("timesheet_entries_matches_source"));
    }
    expect.soft(await sheet({}, "150.01")).toBe(refused("timesheet_entries_matches_source"));
    expect.soft(await sheet({ rate: "21.00" }, "157.50")).toBe(refused("timesheet_entries_matches_source"));
    expect.soft(await sheet({}, "150.00", { currency: "EUR" })).toBe(refused("timesheet_entries_matches_source"));
    // Classification is not the database's to check (§3.9).
    expect.soft(await sheet({ classification: "contractor" })).toBe("accepted");
  });

  it("refuses each wrong value of a cost and of its charge", async () => {
    const w = await world();
    const sub = await pendingExpense(w, { receipt_override_reason: null });
    const cost = (change: Row, amount = "185.00", headerChange: Row = {}) =>
      record(w, sub, "expense_entry", amount, "financial.expense_entries", (id) => expenseRow(w, id, sub, change), headerChange);
    for (const change of [
      { category: "other" },
      { date_incurred: "2026-03-02" },
      { description: "Taxi" },
      { billable_to_client: false },
      { receipt_file_id: null },
      { receipt_file_id: randomUUID() },
      { receipt_override_reason: "Lost" },
    ]) {
      expect.soft(await cost(change), JSON.stringify(change)).toBe(refused("expense_entries_matches_source"));
    }
    expect.soft(await cost({}, "185.01")).toBe(refused("expense_entries_matches_source"));
    // A cost in euros stored as pounds, and the other way round.
    expect.soft(await cost({}, "185.00", { currency: "EUR" })).toBe(refused("expense_entries_matches_source"));

    const [entryId, lineId] = [randomUUID(), randomUUID()];
    const charge = (change: Row, amount = "185.00", headerChange: Row = {}) =>
      together(async (query) => {
        await approve(w, query, sub.id);
        await headerRow(query, sub.id, entryId, "expense_entry", "185.00");
        await insert(query, "financial.expense_entries", expenseRow(w, entryId, sub));
        await headerRow(query, sub.id, lineId, "invoice_line_item", amount, headerChange);
        await insert(query, "financial.invoice_line_items", lineRow(w, lineId, entryId, change));
      }, pools.app);
    expect.soft(await charge({ description: "Taxi" })).toBe(refused("invoice_line_items_matches_source"));
    expect.soft(await charge({}, "200.00")).toBe(refused("invoice_line_items_matches_source"));
    expect.soft(await charge({}, "185.00", { currency: "EUR" })).toBe(refused("invoice_line_items_matches_source"));
    // Naming the line itself, not a cost.
    expect.soft(await charge({ source_record_id: lineId })).toBe(refused("invoice_line_items_matches_source"));
    expect.soft(await charge({})).toBe("accepted");

    // A charge for a cost that is not billable, and one naming another submission's cost.
    const plain = await pendingExpense(w, { billable_to_client: false });
    const otherId = randomUUID();
    const bill = (sourceId: string | null) =>
      together(async (query) => {
        await approve(w, query, plain.id);
        await headerRow(query, plain.id, otherId, "expense_entry", "185.00");
        await insert(query, "financial.expense_entries", expenseRow(w, otherId, plain, { billable_to_client: false }));
        const id = randomUUID();
        await headerRow(query, plain.id, id, "invoice_line_item", "185.00");
        await insert(query, "financial.invoice_line_items", lineRow(w, id, sourceId ?? otherId));
      }, pools.app);
    expect.soft(await bill(null)).toBe(refused("invoice_line_items_matches_source"));
    expect.soft(await bill(entryId)).toBe(refused("invoice_line_items_matches_source"));
  });

  it("refuses each wrong value of a stock and an equipment record, per use included", async () => {
    const w = await world();
    const sub = await pendingReport(w);
    const mutation = (change: Row, amount = "3.75", headerChange: Row = {}) =>
      record(w, sub, "inventory_mutation", amount, "financial.inventory_mutations", (id) => mutationRow(w, id, change), headerChange);
    for (const change of [{ stock_item_id: randomUUID() }, { quantity: "2.501" }, { unit: "box" }, { unit_cost: "1.6" }]) {
      expect.soft(await mutation(change), JSON.stringify(change)).toBe(refused("inventory_mutations_matches_source"));
    }
    expect.soft(await mutation({}, "3.76")).toBe(refused("inventory_mutations_matches_source"));
    expect.soft(await mutation({}, "3.75", { currency: "EUR" })).toBe(refused("inventory_mutations_matches_source"));
    expect.soft(await mutation({}, "3.75", { line_no: 2 })).toBe(refused("inventory_mutations_matches_source"));
    expect.soft(await mutation({})).toBe("accepted");

    const second = await pendingReport(w);
    const usage = (change: Row, amount = "22.50", headerChange: Row = {}) =>
      record(w, second, "equipment_usage_record", amount, "financial.equipment_usage_records", (id) => usageRow(w, id, change), headerChange);
    for (const change of [{ asset_id: randomUUID() }, { duration_minutes: 91 }, { cost_rate: "16" }, { cost_model: "per_use" }]) {
      expect.soft(await usage(change), JSON.stringify(change)).toBe(refused("equipment_usage_records_matches_source"));
    }
    expect.soft(await usage({}, "22.50", { currency: "EUR" })).toBe(refused("equipment_usage_records_matches_source"));
    expect.soft(await usage({ cost_model: "per_use" }, "15.00")).toBe("accepted");
  });

  it("takes one header for a submission: no second line number, and none below 1 for a report", async () => {
    const w = await world();
    const sheet = await pendingTimesheet(w);
    const cost = await pendingExpense(w);
    const report = await pendingReport(w);
    const line = (sub: Pending, type: string, lineNo: number) =>
      together(async (query) => {
        await approve(w, query, sub.id);
        await headerRow(query, sub.id, randomUUID(), type, "1.00", { line_no: lineNo });
      }, pools.app);
    for (const [sub, type, lineNo] of [
      [sheet, "timesheet_entry", 1],
      [cost, "expense_entry", 1],
      [cost, "invoice_line_item", 1],
      [report, "inventory_mutation", 0],
      [report, "equipment_usage_record", 0],
    ] as const) {
      expect.soft(await line(sub, type, lineNo), `${type} ${lineNo}`).toBe("23514 records_line_no_check");
    }
  });

  it("refuses a header committed with no row of its kind (G5-08)", async () => {
    const w = await world();
    const sub = await pendingTimesheet(w);
    expect(
      await together(async (query) => {
        await approve(w, query, sub.id);
        await headerRow(query, sub.id, randomUUID(), "timesheet_entry", "150.00");
      }, pools.app),
    ).toBe(refused("records_child_present"));
  });
});

describe("a child written before its parent in one statement is refused (G5-07(e), 11)", () => {
  /** The kind's row first and its header from what it returns: the key is asked only afterwards. */
  const childFirst = (
    query: Query,
    table: string,
    row: Row,
    submissionId: string,
    type: string,
    amount: string,
    lineNo = 0,
  ) => {
    const values = Object.values(row);
    const n = values.length;
    return query(
      `WITH c AS (${insertText(table, row)} RETURNING company_id, record_id)
       INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
         amount, currency, approved_by, approved_at)
       SELECT s.company_id, c.record_id, $${n + 1}, s.job_id, s.submission_id, $${n + 2},
              CASE WHEN s.is_direct THEN NULL ELSE coalesce(s.work_of, s.submitter_id) END, $${n + 3}, 'GBP',
              s.decided_by, s.decided_at
         FROM c JOIN review.submissions AS s ON s.company_id = c.company_id AND s.submission_id = $${n + 4}`,
      [...values, type, lineNo, amount, submissionId],
    );
  };

  it("for each of the five kinds, at a wrong rate and amount", async () => {
    const w = await world();
    const sheet = await pendingTimesheet(w);
    const cost = await pendingExpense(w);
    const report = await pendingReport(w);
    const id = randomUUID();
    const inApproval = (sub: Pending, work: (query: Query) => Promise<unknown>) =>
      together(async (query) => {
        await approve(w, query, sub.id);
        await work(query);
      }, pools.app);
    expect.soft(
      await inApproval(sheet, (query) =>
        childFirst(query, "financial.timesheet_entries", sheetRow(w, id, sheet, { rate: "99.00" }), sheet.id,
          "timesheet_entry", "9999.00"),
      ),
    ).toBe(refused("timesheet_entries_matches_source"));
    expect.soft(
      await inApproval(cost, (query) =>
        childFirst(query, "financial.expense_entries", expenseRow(w, id, cost), cost.id, "expense_entry", "9999.00"),
      ),
    ).toBe(refused("expense_entries_matches_source"));
    expect.soft(
      await inApproval(cost, async (query) => {
        const entryId = randomUUID();
        await headerRow(query, cost.id, entryId, "expense_entry", "185.00");
        await insert(query, "financial.expense_entries", expenseRow(w, entryId, cost));
        await childFirst(query, "financial.invoice_line_items", lineRow(w, id, entryId), cost.id,
          "invoice_line_item", "9999.00");
      }),
    ).toBe(refused("invoice_line_items_matches_source"));
    expect.soft(
      await inApproval(report, (query) =>
        childFirst(query, "financial.inventory_mutations", mutationRow(w, id, { unit_cost: "99" }), report.id,
          "inventory_mutation", "247.50", 1),
      ),
    ).toBe(refused("inventory_mutations_matches_source"));
    expect.soft(
      await inApproval(report, (query) =>
        childFirst(query, "financial.equipment_usage_records", usageRow(w, id, { cost_rate: "99" }), report.id,
          "equipment_usage_record", "148.50", 1),
      ),
    ).toBe(refused("equipment_usage_records_matches_source"));
  });

  it("for a payroll entry, into a new export and into an earlier one", async () => {
    const w = await world();
    const first = await makeTimesheet(w);
    const { exportId } = await makeExport(w, first.recordId);
    const second = await makeTimesheet(w, pools.app, w.otherId);
    const early = (target: string, newExport: boolean) => {
      const payrollId = randomUUID();
      const claim = claimRow(w, second.recordId, payrollId);
      const pay = payRow(w, payrollId, target, { worker_id: w.otherId });
      const values = Object.values(claim);
      const rest = Object.keys(pay).filter((column) => column !== "company_id" && column !== "payroll_record_id");
      return together(async (query) => {
        if (newExport) await insert(query, "financial.payroll_exports", exportRow(w, target));
        await query(
          `WITH e AS (${insertText("financial.payroll_record_entries", claim)} RETURNING company_id, payroll_record_id)
           INSERT INTO financial.payroll_records (company_id, payroll_record_id, ${rest.join(", ")})
           SELECT e.company_id, e.payroll_record_id, ${rest.map((_, i) => `$${values.length + i + 1}`).join(", ")} FROM e`,
          [...values, ...rest.map((column) => pay[column])],
        );
      }, pools.app);
    };
    expect.soft(await early(randomUUID(), true)).toBe(refused("payroll_record_entries_rules"));
    expect.soft(await early(exportId, false)).toBe(refused("payroll_record_entries_rules"));
  });

  it("for a request, on a record of one's own", async () => {
    const w = await world();
    const sub = await pendingTimesheet(w);
    const recordId = randomUUID();
    const request = requestRow(w, randomUUID(), recordId, { requested_by: w.workerId });
    const values = Object.values(request);
    expect(
      await together(async (query) => {
        await approve(w, query, sub.id);
        await query(
          `WITH q AS (${insertText("financial.correction_requests", request)} RETURNING company_id, record_id)
           INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no,
             worker_id, amount, currency, approved_by, approved_at)
           SELECT s.company_id, q.record_id, 'timesheet_entry', s.job_id, s.submission_id, 0, s.submitter_id, 150,
                  'GBP', s.decided_by, s.decided_at
             FROM q JOIN review.submissions AS s
               ON s.company_id = q.company_id AND s.submission_id = $${values.length + 1}`,
          [...values, sub.id],
        );
        await insert(query, "financial.timesheet_entries", sheetRow(w, recordId, sub));
      }, pools.app),
    ).toBe(refused("correction_requests_rules"));
  });
});

/** A cost another re-entered for the worker, after theirs was rejected: sender and worker differ. */
async function reEntry(w: World): Promise<Cost> {
  const rejected = await pendingExpense(w, { billable_to_client: false }, {}, false);
  expect(
    await together(async (query) => {
      await query(
        `UPDATE review.submissions SET status = 'rejected', decided_by = $2, decided_at = clock_timestamp()
          WHERE submission_id = $1`,
        [rejected.id, w.ceoId],
      );
      await insert(query, "review.rejections", { company_id: w.companyId, submission_id: rejected.id, reason: "Not this cost" });
    }),
  ).toBe("accepted");
  return pendingExpense(
    w,
    { billable_to_client: false },
    { submitter_id: w.managerId, work_of: w.workerId, rejected_submission_ref: rejected.id },
    false,
  );
}

describe("each rule on its own", () => {
  it("makes no record of a submission this transaction rejected", async () => {
    const w = await world();
    const sub = await pendingTimesheet(w);
    const recordId = randomUUID();
    expect(
      await together(async (query) => {
        await query(
          `UPDATE review.submissions SET status = 'rejected', decided_by = $2, decided_at = clock_timestamp()
            WHERE submission_id = $1`,
          [sub.id, w.ceoId],
        );
        await insert(query, "review.rejections", { company_id: w.companyId, submission_id: sub.id, reason: "Not these hours" });
        await headerRow(query, sub.id, recordId, "timesheet_entry", "150.00");
        await insert(query, "financial.timesheet_entries", sheetRow(w, recordId, sub));
      }, pools.app),
    ).toBe(refused("records_approved_only"));
  });

  it("changes only the status, and only beside a correction of this transaction", async () => {
    const w = await world();
    const { recordId } = await makeTimesheet(w);
    const requestId = await ask(w, recordId);
    expect.soft(
      await together(async (query) => {
        await decide(query, requestId, w.ceoId);
        await correct(query, requestId, recordId, SHEET_VOID);
        await query("UPDATE financial.records SET status = 'voided', amount = 0 WHERE record_id = $1", [recordId]);
      }),
    ).toBe(refused("records_status_only"));
    expect(await approveCorrection(w, requestId, recordId, SHEET_VOID)).toBe("accepted");
    expect.soft(await together((query) => setStatus(query, recordId, "voided"), pools.app)).toBe(
      refused("records_status_only"),
    );
  });

  it("keeps the status of the latest correction after the deferred checks were asked early", async () => {
    const w = await world();
    const { recordId } = await makeTimesheet(w);
    const first = await ask(w, recordId, { kind: "adjustment" });
    const same = {
      kind: "adjustment", corrected_amount: "150.00", corrected_quantity: 27000, corrected_unit_value: "20",
      corrected_worked_seconds: 27000,
    };
    const second = randomUUID();
    expect(
      await together(async (query) => {
        await decide(query, first, w.ceoId);
        await correct(query, first, recordId, same);
        await setStatus(query, recordId, "adjusted");
        const row = requestRow(w, second, recordId, { base_sequence: 1 });
        await insert(query, "financial.correction_requests", row);
        await decide(query, second, w.ceoId);
        await correct(query, second, recordId, { ...SHEET_VOID, sequence: 2 });
        await setStatus(query, recordId, "voided");
        await query("SET CONSTRAINTS ALL IMMEDIATE");
        await setStatus(query, recordId, "adjusted");
      }, pools.app),
    ).toBe(refused("records_status_only"));
  });

  it("changes no content of a waiting request while deciding it, and decides no other kind or count", async () => {
    const w = await world();
    const { recordId } = await makeTimesheet(w);
    const stale = await ask(w, recordId, { base_sequence: 1 });
    expect.soft(await approveCorrection(w, stale, recordId, SHEET_VOID)).toBe(
      refused("correction_records_match_request"),
    );
    expect.soft(
      await run(
        `UPDATE financial.correction_requests SET status = 'rejected', decided_by = $2, decided_at = now(),
                decision_note = 'Not a mistake at all', reason = 'Another reason here' WHERE request_id = $1`,
        [stale, w.ceoId],
      ),
    ).toBe(refused("correction_requests_rules"));
    expect(await together((query) => decide(query, stale, w.ceoId, "rejected"), pools.app)).toBe("accepted");
    // Asked as an adjustment, written as a void that is right in every figure.
    const other = await ask(w, recordId, { kind: "adjustment" });
    expect.soft(await approveCorrection(w, other, recordId, SHEET_VOID)).toBe(
      refused("correction_records_match_request"),
    );
  });

  it("refuses the worker's request on a re-entry that another sent", async () => {
    const w = await world();
    const again = await reEntry(w);
    const recordId = randomUUID();
    expect(
      await together(async (query) => {
        await approve(w, query, again.id);
        await headerRow(query, again.id, recordId, "expense_entry", "185.00");
        await insert(query, "financial.expense_entries", expenseRow(w, recordId, again, { billable_to_client: false }));
      }, pools.app),
    ).toBe("accepted");
    const row = requestRow(w, randomUUID(), recordId, { requested_by: w.workerId });
    expect(await run(insertText("financial.correction_requests", row), Object.values(row), pools.app)).toBe(
      refused("correction_requests_rules"),
    );
  });

  it("takes no receipt that has not arrived, no other equipment line, and no other minutes at a per-use rate", async () => {
    const w = await world();
    const cost = await pendingExpense(w, {}, {}, true, false);
    const report = await pendingReport(w);
    const recordId = randomUUID();
    const expense = (change: Row) =>
      together(async (query) => {
        await approve(w, query, cost.id);
        await headerRow(query, cost.id, recordId, "expense_entry", "185.00");
        await insert(query, "financial.expense_entries", expenseRow(w, recordId, cost, change));
      }, pools.app);
    expect.soft(await expense({})).toBe(refused("expense_entries_matches_source"));
    expect.soft(await expense({ receipt_file_id: null })).toBe("accepted");
    const usage = (change: Row, amount: string, lineNo = 1) =>
      together(async (query) => {
        await approve(w, query, report.id);
        const id = randomUUID();
        await headerRow(query, report.id, id, "equipment_usage_record", amount, { line_no: lineNo });
        await insert(query, "financial.equipment_usage_records", usageRow(w, id, change));
      }, pools.app);
    expect.soft(await usage({}, "22.50", 2)).toBe(refused("equipment_usage_records_matches_source"));
    expect.soft(await usage({ cost_model: "per_use", duration_minutes: 91 }, "15.00")).toBe(
      refused("equipment_usage_records_matches_source"),
    );
  });

  it("works an equipment adjustment out by its rate's model, to the half penny", async () => {
    const w = await world();
    for (const [costModel, approved, right, wrong] of [
      ["per_hour", "22.50", "7.51", "7.50"],
      ["per_use", "15.00", "15.01", "7.51"],
    ] as const) {
      const sub = await pendingReport(w);
      const usageId = randomUUID();
      expect(
        await together(async (query) => {
          await approve(w, query, sub.id);
          await headerRow(query, sub.id, usageId, "equipment_usage_record", approved);
          await insert(query, "financial.equipment_usage_records", usageRow(w, usageId, { cost_model: costModel }));
        }, pools.app),
      ).toBe("accepted");
      const requestId = await ask(w, usageId, { kind: "adjustment", new_quantity: 30, new_unit_value: "15.01" });
      const values = {
        kind: "adjustment", previous_amount: approved, corrected_quantity: 30, corrected_unit_value: "15.01",
      };
      expect.soft(
        await approveCorrection(w, requestId, usageId, { ...values, corrected_amount: wrong }, "adjusted"),
        costModel,
      ).toBe(refused("correction_records_match_request"));
      expect(await approveCorrection(w, requestId, usageId, { ...values, corrected_amount: right }, "adjusted")).toBe(
        "accepted",
      );
    }
  });
});

describe("what a request may state, and what a voided record takes (G5-10(f))", () => {
  it("refuses a value of another type, any value on a void, and a fraction of a second or minute", async () => {
    const w = await world();
    const sheet = await makeTimesheet(w);
    const cost = await makeExpense(w);
    const report = await makeReport(w);
    const asked = (recordId: string, change: Row) => {
      const row = requestRow(w, randomUUID(), recordId, { kind: "adjustment", ...change });
      return run(insertText("financial.correction_requests", row), Object.values(row), pools.app);
    };
    for (const [recordId, change] of [
      [sheet.recordId, { kind: "void", new_unit_value: "21" }],
      [cost.recordId, { kind: "void", new_amount: "1" }],
      [sheet.recordId, { new_amount: "1" }],
      [sheet.recordId, { new_quantity: "1.5" }],
      [cost.recordId, { new_quantity: 1 }],
      [cost.recordId, { new_unit_value: "1" }],
      [cost.lineId, { new_unit_value: "1" }],
      [report.mutationId, { new_worked_seconds: 1 }],
      [report.usageId, { new_amount: "1" }],
      [report.usageId, { new_quantity: "1.5" }],
    ] as const) {
      expect.soft(await asked(recordId, change), JSON.stringify(change)).toBe(refused("correction_requests_rules"));
    }
    expect.soft(await asked(report.mutationId, { new_quantity: "1.5" })).toBe("accepted");
  });

  it("voids no record twice, and puts one back only with its quantity or amount stated", async () => {
    const w = await world();
    const sheet = await makeTimesheet(w);
    const cost = await makeExpense(w);
    const report = await makeReport(w);
    const facts = { corrected_category: "travel", corrected_date_incurred: "2026-03-01", corrected_description: "Train" };
    const voids = [
      [sheet.recordId, "150.00", SHEET_VOID],
      [cost.recordId, "185.00", facts],
      [cost.lineId, "185.00", {}],
      [report.mutationId, "3.75", { corrected_quantity: 0, corrected_unit_value: "1.5" }],
      [report.usageId, "22.50", { corrected_quantity: 0, corrected_unit_value: "15" }],
    ] as const;
    for (const [recordId, previous, values] of voids) {
      const requestId = await ask(w, recordId);
      expect(await approveCorrection(w, requestId, recordId, { ...values, previous_amount: previous })).toBe("accepted");
    }
    /** A second request and its correction; a refused one is rejected, so that the next may wait. */
    const tried = async (recordId: string, request: Row, values: Row, status = "adjusted") => {
      const requestId = await ask(w, recordId, { base_sequence: 1, ...request });
      const row = { sequence: 2, previous_amount: "0.00", ...values };
      const result = await approveCorrection(w, requestId, recordId, row, status);
      if (result !== "accepted") {
        expect(await together((query) => decide(query, requestId, w.ceoId, "rejected"), pools.app)).toBe("accepted");
      }
      return result;
    };
    const no = refused("correction_records_match_request");
    for (const [recordId, , values] of voids) {
      expect.soft(await tried(recordId, {}, values, "voided")).toBe(no);
    }
    // Each row is what the trigger would otherwise work out from a request that states too little.
    const sheetBack = (worked: number, billable: number, amount: string) => ({
      kind: "adjustment", corrected_amount: amount, corrected_quantity: billable, corrected_unit_value: "20",
      corrected_worked_seconds: worked,
    });
    const onlyWorked = { kind: "adjustment", new_worked_seconds: 3600 };
    expect.soft(await tried(sheet.recordId, onlyWorked, sheetBack(3600, 3600, "20.00"))).toBe(no);
    const onlyBillable = { kind: "adjustment", new_quantity: 0 };
    expect.soft(await tried(sheet.recordId, onlyBillable, sheetBack(0, 0, "0.00"))).toBe(no);
    const costBack = { ...facts, kind: "adjustment", corrected_amount: "0.00", corrected_category: "other" };
    expect.soft(await tried(cost.recordId, { kind: "adjustment", new_category: "other" }, costBack)).toBe(no);
    const lineBack = { kind: "adjustment", corrected_amount: "0.00" };
    expect.soft(await tried(cost.lineId, { kind: "adjustment" }, lineBack)).toBe(no);
    for (const [recordId, rate] of [[report.mutationId, "2"], [report.usageId, "16"]] as const) {
      const back = { kind: "adjustment", corrected_amount: "0.00", corrected_quantity: 0, corrected_unit_value: rate };
      expect.soft(await tried(recordId, { kind: "adjustment", new_unit_value: rate }, back)).toBe(no);
    }
    // With it stated, each comes back.
    const both = { ...onlyWorked, new_quantity: 3600 };
    expect(await tried(sheet.recordId, both, sheetBack(3600, 3600, "20.00"))).toBe("accepted");
    const lineAmount = { kind: "adjustment", new_amount: "10" };
    expect(await tried(cost.lineId, lineAmount, { kind: "adjustment", corrected_amount: "10.00" })).toBe("accepted");
  });
});

describe("direct costs in the database (G5-84, INV5-08)", () => {
  it("has no worker on a direct cost's records, and a worker on every other", async () => {
    const w = await world();
    const direct = await pendingExpense(w, {}, { is_direct: true, submitter_id: w.managerId }, false);
    const plain = await pendingExpense(w, {}, {}, false);
    const sheet = await pendingTimesheet(w);
    const report = await pendingReport(w);
    const blank = (sub: Pending, type: string) =>
      together(async (query) => {
        await approve(w, query, sub.id);
        await headerRow(query, sub.id, randomUUID(), type, "185.00", { worker_id: null });
      }, pools.app);
    for (const [sub, type] of [
      [plain, "expense_entry"],
      [plain, "invoice_line_item"],
      [sheet, "timesheet_entry"],
      [report, "equipment_usage_record"],
      [report, "inventory_mutation"],
    ] as const) {
      expect.soft(await blank(sub, type), type).toBe(refused("records_approved_only"));
    }
    const [entryId, lineId] = [randomUUID(), randomUUID()];
    const make = (entryChange: Row, headerChange: Row = {}, lineChange: Row = headerChange) =>
      together(async (query) => {
        await approve(w, query, direct.id);
        await headerRow(query, direct.id, entryId, "expense_entry", "185.00", headerChange);
        await insert(query, "financial.expense_entries", expenseRow(w, entryId, direct, entryChange));
        await headerRow(query, direct.id, lineId, "invoice_line_item", "185.00", lineChange);
        await insert(query, "financial.invoice_line_items", lineRow(w, lineId, entryId));
      }, pools.app);
    const reason = { direct_reason: "Paid at the counter" };
    expect.soft(await make(reason, { worker_id: w.managerId })).toBe(refused("records_approved_only"));
    expect.soft(await make(reason, {}, { worker_id: w.managerId })).toBe(refused("records_approved_only"));
    expect.soft(await make({})).toBe(refused("expense_entries_matches_source"));
    expect.soft(await make({ direct_reason: "Another" })).toBe(refused("expense_entries_matches_source"));
    expect(await make(reason)).toBe("accepted");
    expect(
      await rows("SELECT worker_id, submitted_by, is_direct FROM financial.records WHERE submission_id = $1", [direct.id]),
    ).toEqual(Array.from({ length: 2 }, () => ({ worker_id: null, submitted_by: w.managerId, is_direct: true })));
    // A reason on an ordinary cost.
    const ordinary = randomUUID();
    expect.soft(
      await together(async (query) => {
        await approve(w, query, plain.id);
        await headerRow(query, plain.id, ordinary, "expense_entry", "185.00");
        await insert(query, "financial.expense_entries", expenseRow(w, ordinary, plain, reason));
      }, pools.app),
    ).toBe(refused("expense_entries_matches_source"));
  });
});

describe("nobody corrects their own item, in the database (G5-04, D-36, D-49)", () => {
  it("refuses the worker and the sender on a cost, and nobody on its charge", async () => {
    const w = await world();
    const sheet = await makeTimesheet(w);
    const direct = await pendingExpense(w, {}, { is_direct: true, submitter_id: w.managerId }, false);
    const [entryId, lineId] = [randomUUID(), randomUUID()];
    expect(
      await together(async (query) => {
        await approve(w, query, direct.id);
        await headerRow(query, direct.id, entryId, "expense_entry", "185.00");
        await insert(query, "financial.expense_entries", expenseRow(w, entryId, direct, { direct_reason: "Paid at the counter" }));
        await headerRow(query, direct.id, lineId, "invoice_line_item", "185.00");
        await insert(query, "financial.invoice_line_items", lineRow(w, lineId, entryId));
      }, pools.app),
    ).toBe("accepted");
    const asked = (recordId: string, by: string) => {
      const row = requestRow(w, randomUUID(), recordId, { requested_by: by });
      return run(insertText("financial.correction_requests", row), Object.values(row), pools.app);
    };
    expect.soft(await asked(sheet.recordId, w.workerId)).toBe(refused("correction_requests_rules"));
    expect.soft(await asked(entryId, w.managerId)).toBe(refused("correction_requests_rules"));

    const requestId = await ask(w, sheet.recordId);
    expect.soft(await together((query) => decide(query, requestId, w.workerId), pools.app)).toBe(
      refused("correction_requests_rules"),
    );
    // Under the worker's id, the correction record is not that of the approved request.
    expect.soft(
      await together(async (query) => {
        await decide(query, requestId, w.ceoId);
        await query(
          `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind,
             job_id, currency, previous_amount, corrected_amount, corrected_quantity, corrected_unit_value,
             corrected_worked_seconds, approved_by, approved_at)
           SELECT company_id, $2, request_id, record_id, 1, 'void', $3, 'GBP', 150, 0, 0, 20, 0, $4, decided_at
             FROM financial.correction_requests WHERE request_id = $1`,
          [requestId, randomUUID(), w.jobId, w.workerId],
        );
      }, pools.app),
    ).toBe(refused("correction_records_match_request"));
    // The charge: asked and decided by its sender.
    expect.soft(await asked(lineId, w.managerId)).toBe("accepted");
    const [{ request_id }] = await rows<{ request_id: string }>(
      "SELECT request_id FROM financial.correction_requests WHERE record_id = $1",
      [lineId],
    ) as [{ request_id: string }];
    expect.soft(await together((query) => decide(query, request_id, w.managerId, "rejected"), pools.app)).toBe("accepted");
  });

  it("lets the worker of a client charge ask and decide on it (D-49)", async () => {
    const w = await world();
    const cost = await makeExpense(w);
    const requestId = await ask(w, cost.lineId, { requested_by: w.workerId });
    const gone = { previous_amount: "185.00" };
    expect(await approveCorrection(w, requestId, cost.lineId, gone, "voided", w.workerId)).toBe("accepted");
  });

  it("states a cost's facts only on an adjustment of a cost", async () => {
    const w = await world();
    const sheet = await makeTimesheet(w);
    const cost = await makeExpense(w);
    const asked = (recordId: string, change: Row) => {
      const row = requestRow(w, randomUUID(), recordId, change);
      return run(insertText("financial.correction_requests", row), Object.values(row), pools.app);
    };
    for (const [recordId, change] of [
      [sheet.recordId, { kind: "adjustment", new_category: "other" }],
      [cost.lineId, { kind: "adjustment", new_description: "Taxi" }],
      [cost.recordId, { kind: "void", new_date_incurred: "2026-03-01" }],
    ] as const) {
      expect.soft(await asked(recordId, change)).toBe(refused("correction_requests_rules"));
    }
    expect.soft(await asked(cost.recordId, { kind: "adjustment", new_category: "other" })).toBe("accepted");
  });
});

describe("a correction is what its request makes of the record (G5-10, invariants 3 and 4)", () => {
  it("applies a chain: a raise that billable follows, a void, and the entry put back", async () => {
    const w = await world();
    const { recordId } = await makeTimesheet(w);
    const raise = await ask(w, recordId, { kind: "adjustment", new_worked_seconds: 36000 });
    const raised = {
      kind: "adjustment", corrected_amount: "200.00", corrected_quantity: 36000, corrected_unit_value: "20",
      corrected_worked_seconds: 36000,
    };
    for (const wrong of [
      { corrected_amount: "150.00" },
      { corrected_quantity: 27000 },
      { corrected_unit_value: "21" },
      { corrected_worked_seconds: 36001 },
      { previous_amount: "149.00" },
      { sequence: 2 },
      { kind: "void" },
      { job_id: randomUUID() },
      { currency: "EUR" },
      { approved_at: "2026-03-03T09:00:00Z" },
      { approved_by: w.managerId },
      { corrected_category: "travel", corrected_date_incurred: "2026-03-01", corrected_description: "x" },
    ]) {
      expect.soft(await approveCorrection(w, raise, recordId, { ...raised, ...wrong }, "adjusted"), JSON.stringify(wrong)).toBe(
        refused("correction_records_match_request"),
      );
    }
    expect(await approveCorrection(w, raise, recordId, raised, "adjusted")).toBe("accepted");

    const gone = await ask(w, recordId, { base_sequence: 1 });
    const voided = { ...SHEET_VOID, sequence: 2, previous_amount: "200.00" };
    expect.soft(await approveCorrection(w, gone, recordId, { ...voided, corrected_amount: "50.00" })).toBe(
      refused("correction_records_match_request"),
    );
    expect(await approveCorrection(w, gone, recordId, voided)).toBe("accepted");

    // A voided entry is put back with its worked and billable time stated.
    const back = await ask(w, recordId, {
      kind: "adjustment", base_sequence: 2, new_worked_seconds: 3600, new_quantity: 3600,
    });
    expect(
      await approveCorrection(
        w, back, recordId,
        { kind: "adjustment", sequence: 3, previous_amount: "0.00", corrected_amount: "20.00", corrected_quantity: 3600,
          corrected_unit_value: "20", corrected_worked_seconds: 3600 },
        "adjusted",
      ),
    ).toBe("accepted");
    expect(
      await rows("SELECT sequence, delta FROM financial.correction_records WHERE record_id = $1 ORDER BY sequence", [recordId]),
    ).toEqual([
      { sequence: 1, delta: "50.00" },
      { sequence: 2, delta: "-200.00" },
      { sequence: 3, delta: "20.00" },
    ]);
  });

  it("prices a timesheet on worked time, and leaves billable time that differs from it (D-47)", async () => {
    const w = await world();
    const billed = { billable_seconds: 3600, billable_adjustment_reason: "One hour is charged" };
    const sub = await pendingTimesheet(w, w.workerId, billed);
    const recordId = randomUUID();
    const make = (amount: string) =>
      together(async (query) => {
        await approve(w, query, sub.id);
        await headerRow(query, sub.id, recordId, "timesheet_entry", amount);
        await insert(query, "financial.timesheet_entries", sheetRow(w, recordId, sub, billed));
      }, pools.app);
    // The hour charged, at the rate: what pricing on billable time would pay.
    expect.soft(await make("20.00")).toBe(refused("timesheet_entries_matches_source"));
    expect(await make("150.00")).toBe("accepted");
    const raise = await ask(w, recordId, { kind: "adjustment", new_worked_seconds: 36000 });
    const right = {
      kind: "adjustment", corrected_amount: "200.00", corrected_quantity: 3600, corrected_unit_value: "20",
      corrected_worked_seconds: 36000,
    };
    for (const wrong of [{ corrected_amount: "20.00" }, { corrected_quantity: 36000 }]) {
      expect.soft(await approveCorrection(w, raise, recordId, { ...right, ...wrong }, "adjusted"), JSON.stringify(wrong)).toBe(
        refused("correction_records_match_request"),
      );
    }
    expect(await approveCorrection(w, raise, recordId, right, "adjusted")).toBe("accepted");
  });

  it("voids a per-use record to nothing, whatever its rate, and prices a stock and a cost correction", async () => {
    const w = await world();
    const sub = await pendingReport(w);
    const [usageId, mutationId] = [randomUUID(), randomUUID()];
    expect(
      await together(async (query) => {
        await approve(w, query, sub.id);
        await headerRow(query, sub.id, usageId, "equipment_usage_record", "15.00");
        await insert(query, "financial.equipment_usage_records", usageRow(w, usageId, { cost_model: "per_use" }));
        await headerRow(query, sub.id, mutationId, "inventory_mutation", "3.75");
        await insert(query, "financial.inventory_mutations", mutationRow(w, mutationId));
      }, pools.app),
    ).toBe("accepted");
    const gone = await ask(w, usageId);
    const zero = { previous_amount: "15.00", corrected_quantity: 0, corrected_unit_value: "15" };
    expect.soft(await approveCorrection(w, gone, usageId, { ...zero, corrected_amount: "15.00" })).toBe(
      refused("correction_records_match_request"),
    );
    expect(await approveCorrection(w, gone, usageId, zero)).toBe("accepted");

    const less = await ask(w, mutationId, { kind: "adjustment", new_quantity: "2" });
    expect(
      await approveCorrection(
        w, less, mutationId,
        { kind: "adjustment", previous_amount: "3.75", corrected_amount: "3.00", corrected_quantity: "2", corrected_unit_value: "1.5" },
        "adjusted",
      ),
    ).toBe("accepted");

    const cost = await makeExpense(w);
    const facts = await ask(w, cost.recordId, { kind: "adjustment", new_category: "other" });
    const kept = {
      kind: "adjustment", previous_amount: "185.00", corrected_amount: "185.00", corrected_category: "other",
      corrected_date_incurred: "2026-03-01", corrected_description: "Train",
    };
    expect.soft(await approveCorrection(w, facts, cost.recordId, { ...kept, corrected_category: "travel" }, "adjusted")).toBe(
      refused("correction_records_match_request"),
    );
    expect(await approveCorrection(w, facts, cost.recordId, kept, "adjusted")).toBe("accepted");
  });

  it("refuses a correction with no approval of this transaction, another record's, and a second one", async () => {
    const w = await world();
    const sheet = await makeTimesheet(w);
    const cost = await makeExpense(w);
    const requestId = await ask(w, sheet.recordId);
    const alone = () => together((query) => correct(query, requestId, sheet.recordId, SHEET_VOID), pools.app);
    // Waiting: there is no decision to copy.
    expect.soft(await alone()).toBe(refused("correction_records_match_request"));
    // The cost's charge is not the record the request is about.
    const chargeRequest = await ask(w, cost.recordId);
    expect.soft(
      await approveCorrection(w, chargeRequest, cost.lineId, {
        previous_amount: "185.00",
      }),
    ).toBe(refused("correction_records_match_request"));

    expect.soft(await together((query) => decide(query, requestId, w.ceoId), pools.app)).toBe(
      refused("correction_requests_applied"),
    );
    expect.soft(
      await together(async (query) => {
        await decide(query, requestId, w.ceoId);
        await correct(query, requestId, sheet.recordId, SHEET_VOID);
      }, pools.app),
    ).toBe(refused("correction_requests_applied"));
    expect.soft(await approveCorrection(w, requestId, sheet.recordId, SHEET_VOID, "adjusted")).toBe(
      refused("records_status_only"),
    );
    expect.soft(
      await together(async (query) => {
        await decide(query, requestId, w.ceoId);
        await correct(query, requestId, sheet.recordId, SHEET_VOID);
        await correct(query, requestId, sheet.recordId, SHEET_VOID);
      }, pools.app),
    ).toBe(refused("correction_records_match_request"));
    expect(await approveCorrection(w, requestId, sheet.recordId, SHEET_VOID)).toBe("accepted");
    // Approved earlier: the decision is not this transaction's.
    expect.soft(await alone()).toBe(refused("correction_records_match_request"));
  });
});

describe("payroll (G5-11, INV5-04)", () => {
  it("takes an entry only as it is, in the export that makes it, and only once", async () => {
    const w = await world();
    const mine = await makeTimesheet(w);
    const theirs = await makeTimesheet(w, pools.app, w.otherId);
    const [exportId, payrollId] = [randomUUID(), randomUUID()];
    const make = (claim: Row = {}, pay: Row = {}, period: Row = {}, recordId = mine.recordId) =>
      together(async (query) => {
        await insert(query, "financial.payroll_exports", exportRow(w, exportId, period));
        await insert(query, "financial.payroll_records", payRow(w, payrollId, exportId, pay));
        await insert(query, "financial.payroll_record_entries", claimRow(w, recordId, payrollId, claim));
      }, pools.app);
    for (const claim of [
      { worked_seconds: 27001 },
      { billable_seconds: 26999 },
      { gross_value: "150.01" },
      { correction_sequence: 1 },
    ]) {
      expect.soft(await make(claim), JSON.stringify(claim)).toBe(refused("payroll_record_entries_rules"));
    }
    expect.soft(await make({}, {}, {}, theirs.recordId)).toBe(refused("payroll_record_entries_rules"));
    expect.soft(await make({}, { classification: "contractor" })).toBe(refused("payroll_record_entries_rules"));
    expect.soft(await make({}, {}, { period_start: "2026-03-01", period_end: "2026-03-01" })).toBe(
      refused("payroll_record_entries_rules"),
    );
    for (const pay of [{ worked_seconds: 1 }, { billable_seconds: 1 }, { gross_value: "1" }, { entry_count: 2 }]) {
      expect.soft(await make({}, pay), JSON.stringify(pay)).toBe(refused("payroll_records_totals"));
    }
    expect(await make()).toBe("accepted");

    // Added to an earlier export.
    const late = (pay: Row) => {
      const row = payRow(w, randomUUID(), exportId, { worker_id: w.otherId, ...pay });
      return run(insertText("financial.payroll_records", row), Object.values(row), pools.app);
    };
    expect.soft(await late({ entry_count: 0 })).toBe("23514 payroll_records_entry_count_check");
    expect.soft(await late({})).toBe(refused("payroll_records_totals"));
    const entry = claimRow(w, theirs.recordId, payrollId);
    expect.soft(await run(insertText("financial.payroll_record_entries", entry), Object.values(entry), pools.app)).toBe(
      refused("payroll_record_entries_rules"),
    );
    // The same worker's own entry, into the export made earlier.
    const later = await makeTimesheet(w);
    const added = claimRow(w, later.recordId, payrollId);
    expect.soft(await run(insertText("financial.payroll_record_entries", added), Object.values(added), pools.app)).toBe(
      refused("payroll_record_entries_rules"),
    );
    // A later entry, after the deferred checks were asked early.
    const more = await makeTimesheet(w);
    const [third, thirdPay] = [randomUUID(), randomUUID()];
    expect.soft(
      await together(async (query) => {
        await insert(query, "financial.payroll_exports", exportRow(w, third));
        await insert(query, "financial.payroll_records", payRow(w, thirdPay, third));
        await insert(query, "financial.payroll_record_entries", claimRow(w, later.recordId, thirdPay));
        await query("SET CONSTRAINTS ALL IMMEDIATE");
        await insert(query, "financial.payroll_record_entries", claimRow(w, more.recordId, thirdPay));
      }, pools.app),
    ).toBe(refused("payroll_records_totals"));
    // A second export of the same entry.
    const [again, secondPay] = [randomUUID(), randomUUID()];
    expect.soft(
      await together(async (query) => {
        await insert(query, "financial.payroll_exports", exportRow(w, again));
        await insert(query, "financial.payroll_records", payRow(w, secondPay, again));
        await insert(query, "financial.payroll_record_entries", claimRow(w, mine.recordId, secondPay));
      }, pools.app),
    ).toBe("23505 payroll_record_entries_pkey");
  });

  it("asks about the entries once for each statement, when the statement writes them", async () => {
    const w = await world();
    const [mine, more] = [await makeTimesheet(w), await makeTimesheet(w)];
    const theirs = await makeTimesheet(w, pools.app, w.otherId);
    const both = { worked_seconds: 54000, billable_seconds: 54000, gross_value: "300.00", entry_count: 2 };
    const [exportId, payrollId, otherPayroll] = [randomUUID(), randomUUID(), randomUUID()];
    const make = (pay: Row, then: (query: Query) => Promise<unknown>) =>
      together(async (query) => {
        await insert(query, "financial.payroll_exports", exportRow(w, exportId));
        await insert(query, "financial.payroll_records", payRow(w, payrollId, exportId, pay));
        await then(query);
      }, pools.app);

    // As many entries as stated and other totals: refused by the statement, before the next one can fail.
    expect.soft(
      await make({ gross_value: "150.01" }, async (query) => {
        await insert(query, "financial.payroll_record_entries", claimRow(w, mine.recordId, payrollId));
        await query("SELECT 1/0");
      }),
    ).toBe(refused("payroll_records_totals"));
    // One statement for two payroll records, of which the second alone is wrong.
    expect.soft(
      await make({}, async (query) => {
        const wrong = { worker_id: w.otherId, gross_value: "150.01" };
        await insert(query, "financial.payroll_records", payRow(w, otherPayroll, exportId, wrong));
        const rows = [claimRow(w, mine.recordId, payrollId), claimRow(w, theirs.recordId, otherPayroll)];
        const values = rows.flatMap((row) => Object.values(row));
        const width = Object.keys(rows[0]!).length;
        const tuples = rows.map((_, r) => `(${Array.from({ length: width }, (_, i) => `$${r * width + i + 1}`).join()})`);
        await query(
          `INSERT INTO financial.payroll_record_entries (${Object.keys(rows[0]!).join()}) VALUES ${tuples.join()}`,
          values,
        );
        await query("SELECT 1/0");
      }),
    ).toBe(refused("payroll_records_totals"));
    // Fewer than stated is left to the end, so the entries may come in several statements.
    expect(
      await make(both, async (query) => {
        await insert(query, "financial.payroll_record_entries", claimRow(w, mine.recordId, payrollId));
        await insert(query, "financial.payroll_record_entries", claimRow(w, more.recordId, payrollId));
      }),
    ).toBe("accepted");
  });

  it("takes a corrected entry at its current values, and never a voided one", async () => {
    const w = await world();
    const { recordId } = await makeTimesheet(w);
    const raise = await ask(w, recordId, { kind: "adjustment", new_worked_seconds: 36000 });
    const raised = {
      kind: "adjustment", corrected_amount: "200.00", corrected_quantity: 36000, corrected_unit_value: "20",
      corrected_worked_seconds: 36000,
    };
    expect(await approveCorrection(w, raise, recordId, raised, "adjusted")).toBe("accepted");
    const current = { worked_seconds: 36000, billable_seconds: 36000, gross_value: "200.00" };
    const make = (claim: Row, pay: Row) =>
      together(async (query) => {
        const [exportId, payrollId] = [randomUUID(), randomUUID()];
        await insert(query, "financial.payroll_exports", exportRow(w, exportId));
        await insert(query, "financial.payroll_records", payRow(w, payrollId, exportId, pay));
        await insert(query, "financial.payroll_record_entries", claimRow(w, recordId, payrollId, claim));
      }, pools.app);
    expect.soft(await make({}, {})).toBe(refused("payroll_record_entries_rules"));
    const gone = await ask(w, recordId, { base_sequence: 1 });
    expect(await make({ ...current, correction_sequence: 1 }, current)).toBe("accepted");
    expect(await approveCorrection(w, gone, recordId, { ...SHEET_VOID, sequence: 2, previous_amount: "200.00" })).toBe("accepted");

    const other = await makeTimesheet(w, pools.app, w.otherId);
    const voidRequest = await ask(w, other.recordId);
    expect(await approveCorrection(w, voidRequest, other.recordId, SHEET_VOID)).toBe("accepted");
    const none = { worked_seconds: 0, billable_seconds: 0, gross_value: "0.00" };
    expect.soft(
      await together(async (query) => {
        const [exportId, payrollId] = [randomUUID(), randomUUID()];
        await insert(query, "financial.payroll_exports", exportRow(w, exportId));
        await insert(query, "financial.payroll_records", payRow(w, payrollId, exportId, { ...none, worker_id: w.otherId }));
        await insert(
          query, "financial.payroll_record_entries",
          claimRow(w, other.recordId, payrollId, { ...none, correction_sequence: 1 }),
        );
      }, pools.app),
    ).toBe(refused("payroll_record_entries_rules"));
  });
});
