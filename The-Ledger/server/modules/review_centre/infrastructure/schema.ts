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
  jsonb,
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

// The review schema (Phase 4 spec §3.2 to §3.9a, §3.11, §3.11a, §3.12). Every constraint
// is named, and every key holds company_id. The keys to tenant.companies, identity.users,
// operational.jobs and operational.shifts are in a custom migration: a module imports no other
// module's tables. Check expressions use plain column names, with backslashes doubled.

export const reviewSchema = pgSchema("review");

// Operational's text rule, copied: a module cannot import it. Multi-line columns also allow a line
// feed (U+000A).
const forbiddenCharacters = sql`'[\\u0001-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;
const forbiddenInLines = sql`'[\\u0001-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;

// `max` is a fragment such as sql`200`: module code may not use sql.raw.
const textRule = (column: SQL, max: SQL, forbidden: SQL = forbiddenCharacters): SQL =>
  sql`length(${column}) BETWEEN 1 AND ${max} AND ${column} = btrim(${column}) AND ${column} !~ ${forbidden}`;

/** The id of a transaction, which the database alone writes. */
const xid8 = customType<{ data: string }>({ dataType: () => "xid8" });

const at = (name: string) => timestamp(name, { withTimezone: true });
// A column default and never granted: it runs at the insert, so after the caller's locks.
const stamped = (name: string) => at(name).notNull().default(sql`clock_timestamp()`);
const companyId = () => uuid("company_id").notNull();
const seconds = (name: string) => bigint(name, { mode: "number" }).notNull();

/** T4-1: what the three reviewable types share. */
export const submissions = reviewSchema.table(
  "submissions",
  {
    submissionId: uuid("submission_id").notNull(),
    companyId: companyId(),
    submissionType: text("submission_type").notNull(),
    jobId: uuid("job_id").notNull(),
    submitterId: uuid("submitter_id").notNull(),
    shiftId: uuid("shift_id"),
    status: text("status").notNull().default("pending_review"),
    requiresCeo: boolean("requires_ceo").notNull(),
    rejectedSubmissionRef: uuid("rejected_submission_ref"),
    capturedAt: at("captured_at"),
    offlineQueued: boolean("offline_queued").notNull().default(false),
    deviceId: text("device_id"),
    submittedAt: stamped("submitted_at"),
    createdXact: xid8("created_xact").notNull().default(sql`pg_current_xact_id()`),
    openedAt: at("opened_at"),
    openedBy: uuid("opened_by"),
    decidedAt: at("decided_at"),
    decidedBy: uuid("decided_by"),
    decidedXact: xid8("decided_xact"),
    withdrawnAt: at("withdrawn_at"),
    // §3.11b. A late cost (D-35), marked once at intake.
    arrivedLate: boolean("arrived_late").notNull().default(false),
    // Whose work it is when the sender is not the author: a re-entry only (§4.16, D-36).
    workOf: uuid("work_of"),
    authorId: uuid("author_id").notNull().generatedAlwaysAs(sql`coalesce(work_of, submitter_id)`),
    // A cost a manager added without a worker (§4.5a, D-48).
    isDirect: boolean("is_direct").notNull().default(false),
  },
  (table) => [
    primaryKey({ name: "submissions_pkey", columns: [table.companyId, table.submissionId] }),
    foreignKey({
      name: "submissions_rejected_ref_fkey",
      columns: [table.companyId, table.rejectedSubmissionRef],
      foreignColumns: [table.companyId, table.submissionId],
    }).onDelete("restrict"),
    // One live timesheet and one live report for a shift (INV4-02, invariant 17).
    uniqueIndex("submissions_live_shift_key")
      .on(table.companyId, table.submissionType, table.shiftId)
      .where(sql`shift_id IS NOT NULL AND status IN ('pending_review','approved')`),
    // One correction that counts for a rejection (INV4-03).
    uniqueIndex("submissions_correction_key")
      .on(table.companyId, table.rejectedSubmissionRef)
      .where(sql`status <> 'withdrawn'`),
    // A chain towards its corrections, the withdrawn ones included (§3.12).
    index("submissions_company_id_rejected_submission_ref_idx").on(table.companyId, table.rejectedSubmissionRef),
    check("submissions_type_check", sql`submission_type IN ('timesheet','report','expense')`),
    check("submissions_status_check", sql`status IN ('pending_review','approved','rejected','withdrawn')`),
    check("submissions_shift_check", sql`(shift_id IS NOT NULL) = (submission_type <> 'expense')`),
    check("submissions_opened_check", sql`(opened_at IS NULL) = (opened_by IS NULL)`),
    // Never one's own: neither the author nor, unless a manager entered it again, the sender (§4.3).
    // Whether the sender of a re-entry may is asked by the trigger and, under the locks, the domain;
    // of a direct cost, by the domain alone. A direct cost's sender never rejects it.
    check(
      "submissions_self_open_check",
      sql`opened_by IS NULL OR (opened_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR is_direct OR opened_by <> submitter_id))`,
    ),
    check(
      "submissions_decided_check",
      sql`(decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NOT NULL) = (status IN ('approved','rejected')) AND (decided_xact IS NULL) = (decided_at IS NULL)`,
    ),
    check(
      "submissions_self_decision_check",
      sql`decided_by IS NULL OR (decided_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR (is_direct AND status = 'approved') OR decided_by <> submitter_id))`,
    ),
    check(
      "submissions_direct_check",
      sql`NOT is_direct OR (submission_type = 'expense' AND work_of IS NULL AND rejected_submission_ref IS NULL AND NOT offline_queued AND device_id IS NULL)`,
    ),
    check("submissions_withdrawn_check", sql`(withdrawn_at IS NOT NULL) = (status = 'withdrawn')`),
    check("submissions_self_ref_check", sql`rejected_submission_ref <> submission_id`),
    check("submissions_device_id_check", textRule(sql`device_id`, sql`100`)),
    check("submissions_arrived_late_check", sql`NOT arrived_late OR submission_type = 'expense'`),
    check(
      "submissions_work_of_check",
      sql`work_of IS NULL OR (work_of <> submitter_id AND submission_type IN ('report','expense') AND rejected_submission_ref IS NOT NULL)`,
    ),
    // The lists of §3.12: the queue, history, a worker's own, by shift, decisions and expenses.
    index("submissions_company_id_submitted_at_pending_idx")
      .on(table.companyId, table.submittedAt, table.submissionId)
      .where(sql`status = 'pending_review'`),
    index("submissions_company_id_job_id_submitted_at_pending_idx")
      .on(table.companyId, table.jobId, table.submittedAt, table.submissionId)
      .where(sql`status = 'pending_review'`),
    index("submissions_company_id_job_id_submitted_at_idx").on(
      table.companyId,
      table.jobId,
      table.submittedAt,
      table.submissionId,
    ),
    index("submissions_company_id_submitted_at_idx").on(table.companyId, table.submittedAt, table.submissionId),
    index("submissions_company_id_submitter_id_submitted_at_idx").on(
      table.companyId,
      table.submitterId,
      table.submittedAt,
      table.submissionId,
    ),
    index("submissions_company_id_shift_id_type_idx").on(
      table.companyId,
      table.shiftId,
      table.submissionType,
      table.submittedAt,
      table.submissionId,
    ),
    index("submissions_company_id_decided_at_idx")
      .on(table.companyId, table.decidedAt)
      .where(sql`decided_at IS NOT NULL`),
    index("submissions_company_id_job_id_author_id_idx")
      .on(table.companyId, table.jobId, table.authorId)
      .where(sql`submission_type = 'expense'`),
    index("submissions_company_id_work_of_submitted_at_idx")
      .on(table.companyId, table.workOf, table.submittedAt, table.submissionId)
      .where(sql`work_of IS NOT NULL`),
    index("submissions_company_id_job_id_late_pending_idx")
      .on(table.companyId, table.jobId)
      .where(sql`status = 'pending_review' AND arrived_late`),
  ],
);

/** T4-2: the facts of the shift. No rule here is stricter than the rule on operational.shifts. */
export const timesheetSubmissions = reviewSchema.table(
  "timesheet_submissions",
  {
    submissionId: uuid("submission_id").notNull(),
    companyId: companyId(),
    workerId: uuid("worker_id").notNull(),
    assignmentId: uuid("assignment_id").notNull(),
    startedAt: at("started_at").notNull(),
    endedAt: at("ended_at").notNull(),
    breakMinutes: integer("break_minutes").notNull(),
    workedSeconds: seconds("worked_seconds"),
    notes: text("notes"),
    pmClosed: boolean("pm_closed").notNull(),
    pmClosedBy: uuid("pm_closed_by"),
    pmCloseReason: text("pm_close_reason"),
    recordedBy: uuid("recorded_by").notNull(),
    startReceivedAt: at("start_received_at").notNull(),
    endReceivedAt: at("end_received_at"),
    removedAt: at("removed_at"),
    heldShiftId: uuid("held_shift_id"),
    startsBeforeAssignment: boolean("starts_before_assignment").notNull(),
    endsAfterRemoval: boolean("ends_after_removal").notNull(),
    endsAfterCompletion: boolean("ends_after_completion").notNull(),
  },
  (table) => [
    primaryKey({ name: "timesheet_submissions_pkey", columns: [table.companyId, table.submissionId] }),
    foreignKey({
      name: "timesheet_submissions_submission_id_fkey",
      columns: [table.companyId, table.submissionId],
      foreignColumns: [submissions.companyId, submissions.submissionId],
    }).onDelete("restrict"),
    // For the pricing row's key, which keeps its copy of the worked time true.
    unique("timesheet_submissions_worked_key").on(table.companyId, table.submissionId, table.workedSeconds),
    unique("timesheet_submissions_held_shift_key").on(table.companyId, table.heldShiftId),
    check("timesheet_submissions_interval_check", sql`ended_at > started_at`),
    check("timesheet_submissions_break_check", sql`break_minutes >= 0`),
    check("timesheet_submissions_worked_check", sql`worked_seconds >= 1`),
    check("timesheet_submissions_notes_check", textRule(sql`notes`, sql`2000`, forbiddenInLines)),
    check(
      "timesheet_submissions_pm_closed_check",
      sql`pm_closed = (pm_closed_by IS NOT NULL) AND pm_closed = (pm_close_reason IS NOT NULL)`,
    ),
    index("timesheet_submissions_company_id_worker_id_ended_at_idx").on(
      table.companyId,
      table.workerId,
      table.endedAt,
      table.startedAt,
      table.submissionId,
    ),
  ],
);

/** T4-3: everything with money about a timesheet, and nowhere else. */
export const timesheetPricing = reviewSchema.table(
  "timesheet_pricing",
  {
    submissionId: uuid("submission_id").notNull(),
    companyId: companyId(),
    workedSeconds: seconds("worked_seconds"),
    rate: numeric("rate", { precision: 10, scale: 2 }).notNull(),
    rateCurrency: text("rate_currency").notNull(),
    rateSource: text("rate_source").notNull(),
    rateSetBy: uuid("rate_set_by").notNull(),
    billableSeconds: seconds("billable_seconds"),
    grossValue: numeric("gross_value", { precision: 20, scale: 2 }).notNull(),
    billableAdjustmentReason: text("billable_adjustment_reason"),
  },
  (table) => [
    primaryKey({ name: "timesheet_pricing_pkey", columns: [table.companyId, table.submissionId] }),
    foreignKey({
      name: "timesheet_pricing_submission_id_fkey",
      columns: [table.companyId, table.submissionId, table.workedSeconds],
      foreignColumns: [
        timesheetSubmissions.companyId,
        timesheetSubmissions.submissionId,
        timesheetSubmissions.workedSeconds,
      ],
    }).onDelete("restrict"),
    check("timesheet_pricing_rate_check", sql`rate > 0 AND rate <> 'NaN'`),
    check("timesheet_pricing_currency_check", sql`rate_currency = 'GBP'`),
    check("timesheet_pricing_source_check", sql`rate_source IN ('worker_profile','job_assignment_override')`),
    check("timesheet_pricing_billable_check", sql`billable_seconds BETWEEN 1 AND worked_seconds`),
    // Pay follows the hours worked (D-47): the expression the insert computes the value with.
    check("timesheet_pricing_gross_check", sql`gross_value = round(rate * worked_seconds / 3600, 2)`),
    check(
      "timesheet_pricing_reason_check",
      sql`(billable_adjustment_reason IS NOT NULL) = (billable_seconds < worked_seconds) AND ${textRule(sql`billable_adjustment_reason`, sql`1000`, forbiddenInLines)}`,
    ),
  ],
);

/** T4-9: the reason of one rejected submission. Who and when are on the header. */
export const rejections = reviewSchema.table(
  "rejections",
  {
    submissionId: uuid("submission_id").notNull(),
    companyId: companyId(),
    reason: text("reason").notNull(),
    createdAt: stamped("created_at"),
  },
  (table) => [
    primaryKey({ name: "rejections_pkey", columns: [table.companyId, table.submissionId] }),
    foreignKey({
      name: "rejections_submission_id_fkey",
      columns: [table.companyId, table.submissionId],
      foreignColumns: [submissions.companyId, submissions.submissionId],
    }).onDelete("restrict"),
    check(
      "rejections_reason_check",
      sql`${textRule(sql`reason`, sql`1000`, forbiddenInLines)} AND length(reason) >= 10`,
    ),
  ],
);

const oneToFifty = (column: SQL): SQL => sql`${column} BETWEEN 1 AND 50`;
const toHeader = (name: string, table: { companyId: AnyPgColumn; submissionId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [table.companyId, table.submissionId],
    foreignColumns: [submissions.companyId, submissions.submissionId],
  }).onDelete("restrict");

/** T4-13: the right facts beside a decided item (§3.7a). Insert only: it changes nothing of the item. */
export const itemCorrections = reviewSchema.table(
  "item_corrections",
  {
    correctionId: uuid("correction_id").notNull(),
    companyId: companyId(),
    submissionId: uuid("submission_id").notNull(),
    correctionNo: integer("correction_no").notNull(),
    correctedBy: uuid("corrected_by").notNull(),
    reason: text("reason").notNull(),
    changes: jsonb("changes").notNull(),
    correctedAt: stamped("corrected_at"),
  },
  (table) => [
    primaryKey({ name: "item_corrections_pkey", columns: [table.companyId, table.correctionId] }),
    unique("item_corrections_sequence_key").on(table.companyId, table.submissionId, table.correctionNo),
    toHeader("item_corrections_submission_id_fkey", table),
    check("item_corrections_no_check", sql`correction_no BETWEEN 1 AND 100`),
    check(
      "item_corrections_reason_check",
      sql`${textRule(sql`reason`, sql`1000`, forbiddenInLines)} AND length(reason) >= 10`,
    ),
    check(
      "item_corrections_changes_check",
      sql`CASE WHEN jsonb_typeof(changes) = 'array' THEN jsonb_array_length(changes) BETWEEN 1 AND 50 ELSE false END`,
    ),
  ],
);

/** T4-4: a report's summary. */
export const reportSubmissions = reviewSchema.table(
  "report_submissions",
  {
    submissionId: uuid("submission_id").notNull(),
    companyId: companyId(),
    workSummary: text("work_summary").notNull(),
  },
  (table) => [
    primaryKey({ name: "report_submissions_pkey", columns: [table.companyId, table.submissionId] }),
    toHeader("report_submissions_submission_id_fkey", table),
    check("report_submissions_summary_check", textRule(sql`work_summary`, sql`2000`, forbiddenInLines)),
  ],
);

/** T4-5: stock used. Its key into the stock catalogue is in a custom migration. */
export const reportStockLines = reviewSchema.table(
  "report_stock_lines",
  {
    submissionId: uuid("submission_id").notNull(),
    companyId: companyId(),
    lineNo: integer("line_no").notNull(),
    stockItemId: uuid("stock_item_id").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    unit: text("unit").notNull(),
    notes: text("notes"),
  },
  (table) => [
    primaryKey({ name: "report_stock_lines_pkey", columns: [table.companyId, table.submissionId, table.lineNo] }),
    toHeader("report_stock_lines_submission_id_fkey", table),
    check("report_stock_lines_line_no_check", oneToFifty(sql`line_no`)),
    check("report_stock_lines_quantity_check", sql`quantity > 0 AND quantity <> 'NaN'`),
    check("report_stock_lines_unit_check", textRule(sql`unit`, sql`20`)),
    check("report_stock_lines_notes_check", textRule(sql`notes`, sql`200`, forbiddenInLines)),
  ],
);

/** T4-6: equipment used. Its key into the asset register is in a custom migration. */
export const reportEquipmentLines = reviewSchema.table(
  "report_equipment_lines",
  {
    submissionId: uuid("submission_id").notNull(),
    companyId: companyId(),
    lineNo: integer("line_no").notNull(),
    assetId: uuid("asset_id").notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    notes: text("notes"),
  },
  (table) => [
    primaryKey({ name: "report_equipment_lines_pkey", columns: [table.companyId, table.submissionId, table.lineNo] }),
    toHeader("report_equipment_lines_submission_id_fkey", table),
    check("report_equipment_lines_line_no_check", oneToFifty(sql`line_no`)),
    check("report_equipment_lines_duration_check", sql`duration_minutes > 0`),
    check("report_equipment_lines_notes_check", textRule(sql`notes`, sql`200`, forbiddenInLines)),
  ],
);

/** T4-7: what the worker observed. A photo of one names it by its number. */
export const reportQaObservations = reviewSchema.table(
  "report_qa_observations",
  {
    submissionId: uuid("submission_id").notNull(),
    companyId: companyId(),
    observationNo: integer("observation_no").notNull(),
    observationType: text("observation_type").notNull(),
    description: text("description").notNull(),
  },
  (table) => [
    primaryKey({
      name: "report_qa_observations_pkey",
      columns: [table.companyId, table.submissionId, table.observationNo],
    }),
    toHeader("report_qa_observations_submission_id_fkey", table),
    check("report_qa_observations_line_no_check", oneToFifty(sql`observation_no`)),
    check(
      "report_qa_observations_type_check",
      sql`observation_type IN ('completed','incomplete','site_condition','client_asset','defect','safety')`,
    ),
    check("report_qa_observations_description_check", textRule(sql`description`, sql`500`, forbiddenInLines)),
  ],
);

/** T4-10: an issue. Its lifecycle is its own: everything above `status` never changes. */
export const issueLogs = reviewSchema.table(
  "issue_logs",
  {
    issueId: uuid("issue_id").notNull(),
    companyId: companyId(),
    jobId: uuid("job_id").notNull(),
    siteId: uuid("site_id").notNull(),
    reportedBy: uuid("reported_by").notNull(),
    issueType: text("issue_type").notNull(),
    severity: text("severity").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    costRequest: boolean("cost_request").notNull().default(false),
    capturedAt: at("captured_at"),
    offlineQueued: boolean("offline_queued").notNull().default(false),
    deviceId: text("device_id"),
    assignmentRemovedAt: at("assignment_removed_at"),
    createdAt: stamped("created_at"),
    createdXact: xid8("created_xact").notNull().default(sql`pg_current_xact_id()`),
    status: text("status").notNull().default("open"),
    acknowledgedAt: at("acknowledged_at"),
    acknowledgedBy: uuid("acknowledged_by"),
    inProgressAt: at("in_progress_at"),
    inProgressBy: uuid("in_progress_by"),
    resolvedAt: at("resolved_at"),
    resolvedBy: uuid("resolved_by"),
    resolutionNote: text("resolution_note"),
    closedAt: at("closed_at"),
    closedBy: uuid("closed_by"),
    closeReason: text("close_reason"),
  },
  (table) => [
    primaryKey({ name: "issue_logs_pkey", columns: [table.companyId, table.issueId] }),
    check(
      "issue_logs_type_check",
      sql`issue_type IN ('access','equipment_failure','asset_damage','scope_change','safety_hazard','materials_shortage','subcontractor_problem','client_communication','other')`,
    ),
    check("issue_logs_severity_check", sql`severity IN ('informational','operational','safety','critical')`),
    check("issue_logs_title_check", textRule(sql`title`, sql`100`)),
    check("issue_logs_description_check", textRule(sql`description`, sql`2000`, forbiddenInLines)),
    check("issue_logs_device_id_check", textRule(sql`device_id`, sql`100`)),
    check("issue_logs_status_check", sql`status IN ('open','acknowledged','in_progress','resolved','closed')`),
    // Each time with its person, and the pairs each status needs (§4.2). A close from `resolved`
    // keeps the resolution; one from `open` or `acknowledged` has none.
    check(
      "issue_logs_stamps_check",
      sql`(acknowledged_at IS NULL) = (acknowledged_by IS NULL) AND (in_progress_at IS NULL) = (in_progress_by IS NULL) AND (resolved_at IS NULL) = (resolved_by IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NOT NULL) = (status = 'closed') AND CASE status WHEN 'open' THEN acknowledged_at IS NULL AND in_progress_at IS NULL AND resolved_at IS NULL WHEN 'acknowledged' THEN acknowledged_at IS NOT NULL AND in_progress_at IS NULL AND resolved_at IS NULL WHEN 'in_progress' THEN acknowledged_at IS NOT NULL AND in_progress_at IS NOT NULL AND resolved_at IS NULL WHEN 'resolved' THEN acknowledged_at IS NOT NULL AND resolved_at IS NOT NULL WHEN 'closed' THEN CASE WHEN resolved_at IS NULL THEN in_progress_at IS NULL ELSE acknowledged_at IS NOT NULL END END`,
    ),
    check(
      "issue_logs_resolution_note_check",
      sql`(resolution_note IS NULL OR resolved_at IS NOT NULL) AND ${textRule(sql`resolution_note`, sql`2000`, forbiddenInLines)}`,
    ),
    check(
      "issue_logs_close_reason_check",
      sql`(close_reason IS NOT NULL) = (closed_at IS NOT NULL AND resolved_at IS NULL) AND ${textRule(sql`close_reason`, sql`1000`, forbiddenInLines)} AND length(close_reason) >= 10`,
    ),
    index("issue_logs_company_id_created_at_idx").on(table.companyId, table.createdAt, table.issueId),
    index("issue_logs_company_id_job_id_created_at_idx").on(
      table.companyId,
      table.jobId,
      table.createdAt,
      table.issueId,
    ),
    index("issue_logs_company_id_reported_by_created_at_idx").on(
      table.companyId,
      table.reportedBy,
      table.createdAt,
      table.issueId,
    ),
  ],
);

/** T4-8: a cost. Its receipt is a file; whether one arrived is read from there. */
export const expenseSubmissions = reviewSchema.table(
  "expense_submissions",
  {
    submissionId: uuid("submission_id").notNull(),
    companyId: companyId(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("GBP"),
    category: text("category").notNull(),
    dateIncurred: date("date_incurred", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    billableToClient: boolean("billable_to_client").notNull().default(false),
    sourceIssueId: uuid("source_issue_id"),
    assignmentRemovedAt: at("assignment_removed_at"),
    receiptOverrideReason: text("receipt_override_reason"),
    // Why the cost was added by hand: present exactly on a direct cost.
    directReason: text("direct_reason"),
  },
  (table) => [
    primaryKey({ name: "expense_submissions_pkey", columns: [table.companyId, table.submissionId] }),
    toHeader("expense_submissions_submission_id_fkey", table),
    foreignKey({
      name: "expense_submissions_source_issue_id_fkey",
      columns: [table.companyId, table.sourceIssueId],
      foreignColumns: [issueLogs.companyId, issueLogs.issueId],
    }).onDelete("restrict"),
    check("expense_submissions_amount_check", sql`amount >= 0.01 AND amount <> 'NaN'`),
    check("expense_submissions_currency_check", sql`currency ~ '^[A-Z]{3}$'`),
    check(
      "expense_submissions_category_check",
      sql`category IN ('travel','accommodation','materials','tools_equipment','subcontractor','meals_subsistence','communication','other')`,
    ),
    check("expense_submissions_description_check", textRule(sql`description`, sql`500`, forbiddenInLines)),
    check("expense_submissions_direct_reason_check", textRule(sql`direct_reason`, sql`1000`, forbiddenInLines)),
    check("expense_submissions_reason_check", textRule(sql`receipt_override_reason`, sql`1000`, forbiddenInLines)),
    index("expense_submissions_company_id_source_issue_id_idx").on(
      table.companyId,
      table.sourceIssueId,
      table.submissionId,
    ),
  ],
);

/** T4-11: a file, declared with its submission or issue; its bytes may follow, or never arrive. */
export const files = reviewSchema.table(
  "files",
  {
    fileId: uuid("file_id").notNull(),
    companyId: companyId(),
    submissionId: uuid("submission_id"),
    issueId: uuid("issue_id"),
    purpose: text("purpose").notNull(),
    observationNo: integer("observation_no"),
    position: integer("position").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    storageKey: text("storage_key"),
    copiedFromFileId: uuid("copied_from_file_id"),
    uploadedBy: uuid("uploaded_by").notNull(),
    createdAt: stamped("created_at"),
    uploadedAt: at("uploaded_at"),
    erasedAt: at("erased_at"),
  },
  (table) => [
    primaryKey({ name: "files_pkey", columns: [table.companyId, table.fileId] }),
    toHeader("files_submission_id_fkey", table),
    foreignKey({
      name: "files_issue_id_fkey",
      columns: [table.companyId, table.issueId],
      foreignColumns: [issueLogs.companyId, issueLogs.issueId],
    }).onDelete("restrict"),
    // A null number is not checked: only a QA photo has one.
    foreignKey({
      name: "files_observation_fkey",
      columns: [table.companyId, table.submissionId, table.observationNo],
      foreignColumns: [
        reportQaObservations.companyId,
        reportQaObservations.submissionId,
        reportQaObservations.observationNo,
      ],
    }).onDelete("restrict"),
    check("files_owner_check", sql`num_nonnulls(submission_id, issue_id) = 1`),
    check(
      "files_purpose_check",
      sql`purpose IN ('receipt','report_photo','qa_photo','issue_photo') AND (issue_id IS NOT NULL) = (purpose = 'issue_photo')`,
    ),
    check(
      "files_content_type_check",
      sql`content_type IN ('image/jpeg','image/png') OR (content_type = 'application/pdf' AND purpose = 'receipt')`,
    ),
    check("files_size_check", sql`byte_size BETWEEN 1 AND 10485760`),
    check("files_observation_check", sql`(observation_no IS NOT NULL) = (purpose = 'qa_photo')`),
    check("files_uploaded_check", sql`(storage_key IS NULL) = (uploaded_at IS NULL)`),
    // The company's own final key and nothing after it: never an incoming one, which a signed upload
    // URL could still write to.
    check(
      "files_storage_key_check",
      sql`storage_key ~ ('^' || company_id::text || '/files/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')`,
    ),
    check("files_position_check", sql`position >= 1`),
    index("files_company_id_submission_id_idx").on(table.companyId, table.submissionId, table.position, table.fileId),
    index("files_company_id_issue_id_idx").on(table.companyId, table.issueId, table.position, table.fileId),
    index("files_company_id_uploaded_by_created_at_idx").on(table.companyId, table.uploadedBy, table.createdAt),
  ],
);

/** T4-12: the first refusal at each limit, by account, job and day (§4.15). */
export const submissionLimitNotices = reviewSchema.table(
  "submission_limit_notices",
  {
    noticeId: uuid("notice_id").notNull(),
    companyId: companyId(),
    accountId: uuid("account_id").notNull(),
    jobId: uuid("job_id").notNull(),
    noticeDate: date("notice_date", { mode: "string" }).notNull(),
    limitCode: text("limit_code").notNull(),
    firstHitAt: stamped("first_hit_at"),
  },
  (table) => [
    primaryKey({ name: "submission_limit_notices_pkey", columns: [table.companyId, table.noticeId] }),
    unique("submission_limit_notices_key").on(
      table.companyId,
      table.accountId,
      table.jobId,
      table.noticeDate,
      table.limitCode,
    ),
    check(
      "submission_limit_notices_code_check",
      sql`limit_code IN ('items_day','items_week','job_items_day','job_items_week','files_day','files_week','bytes_day','bytes_week')`,
    ),
    index("submission_limit_notices_company_id_first_hit_at_idx").on(table.companyId, table.firstHitAt, table.noticeId),
  ],
);
