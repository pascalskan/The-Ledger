import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

// The financial schema (Phase 5 spec §3.2 to §3.6, §3.10): T5-1 to 11. Every constraint is named, and
// every key holds company_id. The keys into other schemas (tenant, identity, operational, review,
// inventory) are in a custom migration: a module imports no other module's tables. Check expressions
// use plain column names, with backslashes doubled. 'NaN' is at or above every number in PostgreSQL, so
// each numeric rule names it.

export const financialSchema = pgSchema("financial");

const forbiddenCharacters = sql`'[\\u0001-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;
const forbiddenInLines = sql`'[\\u0001-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;

// `max` is a fragment such as sql`200`: module code may not use sql.raw.
const textRule = (column: SQL, max: SQL, forbidden: SQL = forbiddenCharacters): SQL =>
  sql`length(${column}) BETWEEN 1 AND ${max} AND ${column} = btrim(${column}) AND ${column} !~ ${forbidden}`;
const inLines = (column: SQL, max: SQL): SQL => textRule(column, max, forbiddenInLines);

/** The id of a transaction, which the database alone writes. */
const xid8 = customType<{ data: string }>({ dataType: () => "xid8" });
const createdXact = () => xid8("created_xact").notNull().default(sql`pg_current_xact_id()`);

const at = (name: string) => timestamp(name, { withTimezone: true });
// A column default and never granted: it runs at the insert, so after the caller's locks.
const stamped = (name: string) => at(name).notNull().default(sql`clock_timestamp()`);
const companyId = () => uuid("company_id").notNull();
const total = (name: string) => numeric(name, { precision: 30, scale: 2 }).notNull();
const seconds = (name: string) => bigint(name, { mode: "number" }).notNull();

const categoryList = sql`('travel','accommodation','materials','tools_equipment','subcontractor','meals_subsistence','communication','other')`;
const classificationList = sql`('employee','contractor')`;

/** T5-1: the header of every record. Only `status` ever changes. */
export const records = financialSchema.table(
  "records",
  {
    recordId: uuid("record_id").notNull(),
    companyId: companyId(),
    recordType: text("record_type").notNull(),
    jobId: uuid("job_id").notNull(),
    submissionId: uuid("submission_id").notNull(),
    lineNo: integer("line_no").notNull(),
    workerId: uuid("worker_id"),
    // Set by records_approved_only from the submission, and never inserted.
    submittedBy: uuid("submitted_by").notNull(),
    isDirect: boolean("is_direct").notNull(),
    amount: total("amount"),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("normalized"),
    approvedBy: uuid("approved_by").notNull(),
    approvedAt: at("approved_at").notNull(),
  },
  (table) => [
    primaryKey({ name: "records_pkey", columns: [table.companyId, table.recordId] }),
    unique("records_submission_key").on(table.companyId, table.submissionId, table.recordType, table.lineNo),
    // For the kind tables' keys, so that a child cannot belong to another kind.
    unique("records_type_key").on(table.companyId, table.recordId, table.recordType),
    check(
      "records_type_check",
      sql`record_type IN ('timesheet_entry','expense_entry','inventory_mutation','equipment_usage_record','invoice_line_item')`,
    ),
    check(
      "records_line_no_check",
      sql`CASE WHEN record_type IN ('inventory_mutation','equipment_usage_record') THEN line_no >= 1 ELSE line_no = 0 END`,
    ),
    check("records_worker_check", sql`(worker_id IS NULL) = is_direct`),
    check("records_direct_check", sql`NOT is_direct OR record_type IN ('expense_entry','invoice_line_item')`),
    check("records_amount_check", sql`amount >= 0 AND amount <> 'NaN'`),
    check("records_currency_check", sql`currency ~ '^[A-Z]{3}$'`),
    check("records_status_check", sql`status IN ('normalized','voided','adjusted')`),
    index("records_company_id_approved_at_idx").on(table.companyId, table.approvedAt, table.recordId),
    index("records_company_id_job_id_approved_at_idx").on(table.companyId, table.jobId, table.approvedAt, table.recordId),
    index("records_company_id_worker_id_approved_at_idx").on(
      table.companyId,
      table.workerId,
      table.approvedAt,
      table.recordId,
    ),
    // Where a cost and its charge can differ: one of the two has been corrected.
    index("records_corrected_charge_idx")
      .on(table.companyId, table.approvedAt, table.recordId)
      .where(sql`status <> 'normalized' AND record_type IN ('expense_entry','invoice_line_item')`),
  ],
);

// T5-2 to T5-6. Each kind's record_type is a constant the database writes, and part of its key to the
// header.
const kind = () => ({ recordId: uuid("record_id").notNull(), companyId: companyId() });
const headerKey = (
  name: string,
  table: { companyId: AnyPgColumn; recordId: AnyPgColumn; recordType: AnyPgColumn },
) =>
  foreignKey({
    name,
    columns: [table.companyId, table.recordId, table.recordType],
    foreignColumns: [records.companyId, records.recordId, records.recordType],
  }).onDelete("restrict");

/** T5-2. */
export const timesheetEntries = financialSchema.table(
  "timesheet_entries",
  {
    ...kind(),
    recordType: text("record_type").notNull().generatedAlwaysAs(sql`'timesheet_entry'`),
    shiftId: uuid("shift_id").notNull(),
    startedAt: at("started_at").notNull(),
    endedAt: at("ended_at").notNull(),
    workDate: date("work_date", { mode: "string" }).notNull(),
    breakMinutes: integer("break_minutes").notNull(),
    workedSeconds: seconds("worked_seconds"),
    billableSeconds: seconds("billable_seconds"),
    rate: numeric("rate", { precision: 10, scale: 2 }).notNull(),
    rateSource: text("rate_source").notNull(),
    classification: text("classification").notNull(),
    pmClosed: boolean("pm_closed").notNull(),
    billableAdjustmentReason: text("billable_adjustment_reason"),
  },
  (table) => [
    primaryKey({ name: "timesheet_entries_pkey", columns: [table.companyId, table.recordId] }),
    headerKey("timesheet_entries_record_id_fkey", table),
    check("timesheet_entries_rate_source_check", sql`rate_source IN ('worker_profile','job_assignment_override')`),
    check("timesheet_entries_classification_check", sql`classification IN ${classificationList}`),
    check(
      "timesheet_entries_billable_adjustment_reason_check",
      inLines(sql`billable_adjustment_reason`, sql`1000`),
    ),
    index("timesheet_entries_company_id_work_date_idx").on(table.companyId, table.workDate, table.recordId),
  ],
);

/** T5-3. */
export const expenseEntries = financialSchema.table(
  "expense_entries",
  {
    ...kind(),
    recordType: text("record_type").notNull().generatedAlwaysAs(sql`'expense_entry'`),
    category: text("category").notNull(),
    dateIncurred: date("date_incurred", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    billableToClient: boolean("billable_to_client").notNull(),
    receiptFileId: uuid("receipt_file_id"),
    receiptOverrideReason: text("receipt_override_reason"),
    directReason: text("direct_reason"),
  },
  (table) => [
    primaryKey({ name: "expense_entries_pkey", columns: [table.companyId, table.recordId] }),
    headerKey("expense_entries_record_id_fkey", table),
    check("expense_entries_category_check", sql`category IN ${categoryList}`),
    check("expense_entries_description_check", inLines(sql`description`, sql`500`)),
    check("expense_entries_receipt_override_reason_check", inLines(sql`receipt_override_reason`, sql`1000`)),
    check("expense_entries_direct_reason_check", inLines(sql`direct_reason`, sql`1000`)),
  ],
);

/** T5-4. */
export const inventoryMutations = financialSchema.table(
  "inventory_mutations",
  {
    ...kind(),
    recordType: text("record_type").notNull().generatedAlwaysAs(sql`'inventory_mutation'`),
    stockItemId: uuid("stock_item_id").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    unit: text("unit").notNull(),
    locationId: uuid("location_id").notNull(),
    unitCost: numeric("unit_cost", { precision: 12, scale: 4 }).notNull(),
  },
  (table) => [
    primaryKey({ name: "inventory_mutations_pkey", columns: [table.companyId, table.recordId] }),
    headerKey("inventory_mutations_record_id_fkey", table),
    check("inventory_mutations_quantity_check", sql`quantity > 0 AND quantity <> 'NaN'`),
    check("inventory_mutations_unit_check", textRule(sql`unit`, sql`20`)),
    check("inventory_mutations_unit_cost_check", sql`unit_cost >= 0 AND unit_cost <> 'NaN'`),
  ],
);

/** T5-5. */
export const equipmentUsageRecords = financialSchema.table(
  "equipment_usage_records",
  {
    ...kind(),
    recordType: text("record_type").notNull().generatedAlwaysAs(sql`'equipment_usage_record'`),
    assetId: uuid("asset_id").notNull(),
    durationMinutes: bigint("duration_minutes", { mode: "number" }).notNull(),
    costModel: text("cost_model").notNull(),
    costRate: numeric("cost_rate", { precision: 10, scale: 2 }).notNull(),
  },
  (table) => [
    primaryKey({ name: "equipment_usage_records_pkey", columns: [table.companyId, table.recordId] }),
    headerKey("equipment_usage_records_record_id_fkey", table),
    check("equipment_usage_records_duration_check", sql`duration_minutes > 0`),
    check("equipment_usage_records_cost_model_check", sql`cost_model IN ('per_hour','per_use')`),
    check("equipment_usage_records_cost_rate_check", sql`cost_rate >= 0 AND cost_rate <> 'NaN'`),
  ],
);

/** T5-6: the client charge of a billable cost. */
export const invoiceLineItems = financialSchema.table(
  "invoice_line_items",
  {
    ...kind(),
    recordType: text("record_type").notNull().generatedAlwaysAs(sql`'invoice_line_item'`),
    sourceRecordId: uuid("source_record_id").notNull(),
    description: text("description").notNull(),
    inclusionStatus: text("inclusion_status").notNull().default("pending_inclusion"),
  },
  (table) => [
    primaryKey({ name: "invoice_line_items_pkey", columns: [table.companyId, table.recordId] }),
    headerKey("invoice_line_items_record_id_fkey", table),
    foreignKey({
      name: "invoice_line_items_source_record_id_fkey",
      columns: [table.companyId, table.sourceRecordId],
      foreignColumns: [expenseEntries.companyId, expenseEntries.recordId],
    }).onDelete("restrict"),
    check("invoice_line_items_description_check", inLines(sql`description`, sql`500`)),
    check("invoice_line_items_inclusion_status_check", sql`inclusion_status IN ('pending_inclusion')`),
  ],
);

/** T5-7. */
export const correctionRequests = financialSchema.table(
  "correction_requests",
  {
    requestId: uuid("request_id").notNull(),
    companyId: companyId(),
    recordId: uuid("record_id").notNull(),
    kind: text("kind").notNull(),
    reason: text("reason").notNull(),
    newQuantity: numeric("new_quantity", { precision: 19, scale: 3 }),
    newWorkedSeconds: integer("new_worked_seconds"),
    newUnitValue: numeric("new_unit_value", { precision: 12, scale: 4 }),
    newAmount: numeric("new_amount", { precision: 30, scale: 2 }),
    newCategory: text("new_category"),
    newDateIncurred: date("new_date_incurred", { mode: "string" }),
    newDescription: text("new_description"),
    baseSequence: integer("base_sequence").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: stamped("requested_at"),
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by"),
    decidedAt: at("decided_at"),
    decisionNote: text("decision_note"),
    // Set by the trigger when the request is approved.
    decidedXact: xid8("decided_xact"),
  },
  (table) => [
    primaryKey({ name: "correction_requests_pkey", columns: [table.companyId, table.requestId] }),
    foreignKey({
      name: "correction_requests_record_id_fkey",
      columns: [table.companyId, table.recordId],
      foreignColumns: [records.companyId, records.recordId],
    }).onDelete("restrict"),
    // At most one request waits for a record.
    uniqueIndex("correction_requests_pending_key")
      .on(table.companyId, table.recordId)
      .where(sql`status = 'pending'`),
    check("correction_requests_kind_check", sql`kind IN ('void','adjustment')`),
    check("correction_requests_reason_check", sql`${inLines(sql`reason`, sql`1000`)} AND length(reason) >= 10`),
    check("correction_requests_new_category_check", sql`new_category IN ${categoryList}`),
    check("correction_requests_new_description_check", inLines(sql`new_description`, sql`500`)),
    check(
      "correction_requests_new_values_check",
      sql`new_quantity <> 'NaN' AND new_unit_value <> 'NaN' AND new_amount <> 'NaN'`,
    ),
    check("correction_requests_base_sequence_check", sql`base_sequence >= 0`),
    check("correction_requests_status_check", sql`status IN ('pending','approved','rejected')`),
    check(
      "correction_requests_decided_check",
      sql`(decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NOT NULL) = (status <> 'pending')`,
    ),
    check(
      "correction_requests_decision_note_check",
      sql`(status <> 'rejected' OR decision_note IS NOT NULL) AND ${inLines(sql`decision_note`, sql`1000`)} AND length(decision_note) >= 10`,
    ),
    index("correction_requests_company_id_status_requested_at_idx").on(
      table.companyId,
      table.status,
      table.requestedAt,
      table.requestId,
    ),
    index("correction_requests_company_id_record_id_requested_at_idx").on(
      table.companyId,
      table.recordId,
      table.requestedAt,
      table.requestId,
    ),
  ],
);

/** T5-8: one approved change of one record. Only added to. */
export const correctionRecords = financialSchema.table(
  "correction_records",
  {
    correctionId: uuid("correction_id").notNull(),
    companyId: companyId(),
    requestId: uuid("request_id").notNull(),
    recordId: uuid("record_id").notNull(),
    sequence: integer("sequence").notNull(),
    kind: text("kind").notNull(),
    jobId: uuid("job_id").notNull(),
    currency: text("currency").notNull(),
    previousAmount: total("previous_amount"),
    correctedAmount: total("corrected_amount"),
    delta: numeric("delta", { precision: 30, scale: 2 })
      .notNull()
      .generatedAlwaysAs(sql`corrected_amount - previous_amount`),
    correctedQuantity: numeric("corrected_quantity", { precision: 19, scale: 3 }),
    correctedUnitValue: numeric("corrected_unit_value", { precision: 12, scale: 4 }),
    correctedWorkedSeconds: integer("corrected_worked_seconds"),
    correctedCategory: text("corrected_category"),
    correctedDateIncurred: date("corrected_date_incurred", { mode: "string" }),
    correctedDescription: text("corrected_description"),
    approvedBy: uuid("approved_by").notNull(),
    approvedAt: at("approved_at").notNull(),
    createdXact: createdXact(),
  },
  (table) => [
    primaryKey({ name: "correction_records_pkey", columns: [table.companyId, table.correctionId] }),
    unique("correction_records_sequence_key").on(table.companyId, table.recordId, table.sequence),
    unique("correction_records_request_key").on(table.companyId, table.requestId),
    foreignKey({
      name: "correction_records_record_id_fkey",
      columns: [table.companyId, table.recordId],
      foreignColumns: [records.companyId, records.recordId],
    }).onDelete("restrict"),
    foreignKey({
      name: "correction_records_request_id_fkey",
      columns: [table.companyId, table.requestId],
      foreignColumns: [correctionRequests.companyId, correctionRequests.requestId],
    }).onDelete("restrict"),
    check("correction_records_sequence_check", sql`sequence >= 1`),
    check("correction_records_kind_check", sql`kind IN ('void','adjustment')`),
    check(
      "correction_records_amount_check",
      sql`previous_amount >= 0 AND previous_amount <> 'NaN' AND corrected_amount >= 0 AND corrected_amount <> 'NaN'`,
    ),
    // Billable within worked; an adjustment leaves something, a timesheet one a rate above zero.
    check(
      "correction_records_values_check",
      sql`corrected_quantity >= 0 AND corrected_quantity <> 'NaN' AND corrected_unit_value >= 0 AND corrected_unit_value <> 'NaN' AND corrected_worked_seconds >= 0 AND (corrected_worked_seconds IS NULL OR (corrected_quantity IS NOT NULL AND corrected_quantity <= corrected_worked_seconds)) AND (kind <> 'adjustment' OR (CASE WHEN corrected_quantity IS NULL THEN corrected_amount > 0 ELSE corrected_quantity > 0 END AND (corrected_worked_seconds IS NULL OR (corrected_unit_value IS NOT NULL AND corrected_unit_value > 0))))`,
    ),
    check("correction_records_category_check", sql`corrected_category IN ${categoryList}`),
    check("correction_records_description_check", inLines(sql`corrected_description`, sql`500`)),
    index("correction_records_company_id_approved_at_idx").on(table.companyId, table.approvedAt, table.correctionId),
  ],
);

/** T5-9. */
export const payrollExports = financialSchema.table(
  "payroll_exports",
  {
    exportId: uuid("export_id").notNull(),
    companyId: companyId(),
    periodStart: date("period_start", { mode: "string" }).notNull(),
    periodEnd: date("period_end", { mode: "string" }).notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    createdXact: createdXact(),
  },
  (table) => [
    primaryKey({ name: "payroll_exports_pkey", columns: [table.companyId, table.exportId] }),
    check("payroll_exports_period_check", sql`period_end >= period_start`),
    index("payroll_exports_company_id_created_at_idx").on(table.companyId, table.createdAt, table.exportId),
  ],
);

/** T5-10: one person's pay of one class in one export. */
export const payrollRecords = financialSchema.table(
  "payroll_records",
  {
    payrollRecordId: uuid("payroll_record_id").notNull(),
    companyId: companyId(),
    exportId: uuid("export_id").notNull(),
    workerId: uuid("worker_id").notNull(),
    classification: text("classification").notNull(),
    workedSeconds: seconds("worked_seconds"),
    billableSeconds: seconds("billable_seconds"),
    grossValue: total("gross_value"),
    entryCount: integer("entry_count").notNull(),
  },
  (table) => [
    primaryKey({ name: "payroll_records_pkey", columns: [table.companyId, table.payrollRecordId] }),
    unique("payroll_records_worker_key").on(table.companyId, table.exportId, table.workerId, table.classification),
    foreignKey({
      name: "payroll_records_export_id_fkey",
      columns: [table.companyId, table.exportId],
      foreignColumns: [payrollExports.companyId, payrollExports.exportId],
    }).onDelete("restrict"),
    check("payroll_records_classification_check", sql`classification IN ${classificationList}`),
    check("payroll_records_entry_count_check", sql`entry_count >= 1`),
    check("payroll_records_gross_value_check", sql`gross_value >= 0 AND gross_value <> 'NaN'`),
  ],
);

/** T5-11: the claim on an entry. It is exported once, ever. */
export const payrollRecordEntries = financialSchema.table(
  "payroll_record_entries",
  {
    recordId: uuid("record_id").notNull(),
    companyId: companyId(),
    payrollRecordId: uuid("payroll_record_id").notNull(),
    workedSeconds: seconds("worked_seconds"),
    billableSeconds: seconds("billable_seconds"),
    grossValue: total("gross_value"),
    correctionSequence: integer("correction_sequence").notNull(),
  },
  (table) => [
    primaryKey({ name: "payroll_record_entries_pkey", columns: [table.companyId, table.recordId] }),
    foreignKey({
      name: "payroll_record_entries_record_id_fkey",
      columns: [table.companyId, table.recordId],
      foreignColumns: [timesheetEntries.companyId, timesheetEntries.recordId],
    }).onDelete("restrict"),
    foreignKey({
      name: "payroll_record_entries_payroll_record_id_fkey",
      columns: [table.companyId, table.payrollRecordId],
      foreignColumns: [payrollRecords.companyId, payrollRecords.payrollRecordId],
    }).onDelete("restrict"),
    index("payroll_record_entries_company_id_payroll_record_id_idx").on(table.companyId, table.payrollRecordId),
  ],
);
