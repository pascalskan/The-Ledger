import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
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
} from "drizzle-orm/pg-core";

// The review schema, part 4.1 (Phase 4 spec §3.2 to §3.4, §3.7, §3.11a, §3.12). Every constraint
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
    check("submissions_type_check", sql`submission_type IN ('timesheet','report','expense')`),
    check("submissions_status_check", sql`status IN ('pending_review','approved','rejected','withdrawn')`),
    check("submissions_shift_check", sql`(shift_id IS NOT NULL) = (submission_type <> 'expense')`),
    check("submissions_opened_check", sql`(opened_at IS NULL) = (opened_by IS NULL)`),
    check("submissions_self_open_check", sql`opened_by <> submitter_id`),
    check(
      "submissions_decided_check",
      sql`(decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NOT NULL) = (status IN ('approved','rejected')) AND (decided_xact IS NULL) = (decided_at IS NULL)`,
    ),
    check("submissions_self_decision_check", sql`decided_by <> submitter_id`),
    check("submissions_withdrawn_check", sql`(withdrawn_at IS NOT NULL) = (status = 'withdrawn')`),
    check("submissions_self_ref_check", sql`rejected_submission_ref <> submission_id`),
    check("submissions_device_id_check", textRule(sql`device_id`, sql`100`)),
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
    index("submissions_company_id_job_id_submitter_id_idx")
      .on(table.companyId, table.jobId, table.submitterId)
      .where(sql`submission_type = 'expense'`),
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
    index("timesheet_submissions_company_id_recorded_by_idx")
      .on(table.companyId, table.recordedBy, table.submissionId)
      .where(sql`recorded_by <> worker_id`),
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
    // The expression the insert and the approval compute the value with.
    check("timesheet_pricing_gross_check", sql`gross_value = round(rate * billable_seconds / 3600, 2)`),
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
