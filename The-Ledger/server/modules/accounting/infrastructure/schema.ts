import { sql, type SQL } from "drizzle-orm";
import {
  boolean,
  check,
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
  uuid,
} from "drizzle-orm/pg-core";

// The accounting schema (Phase 6 spec §3.2 to §3.5): T6-1 to 6. Every constraint is named, and every key
// holds company_id. The keys into other schemas, the keys from a row to its attempts and requests, the
// triggers and the grants are in custom migrations. A CHECK passes on null, so each rule that could meet
// one says IS NULL or IS NOT DISTINCT FROM.
//
// Writes of one unit, in this order: the attempt's outcome, late_outcome or settled_as; then held_*, with
// status and needs_check in the same statement; then provider, in a statement of its own if held or flag columns changed.

export const accountingSchema = pgSchema("accounting");

const forbiddenCharacters = sql`'[\\u0001-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;
const forbiddenInLines = sql`'[\\u0001-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;

// `max` is a fragment such as sql`200`: module code may not use sql.raw.
const textRule = (column: SQL, min: SQL, max: SQL, forbidden: SQL = forbiddenCharacters): SQL =>
  sql`length(${column}) BETWEEN ${min} AND ${max} AND ${column} = btrim(${column}) AND ${column} !~ ${forbidden}`;
/** A provider's id or code, or one of the module's codes: one line of at most 100. */
const code = (column: SQL) => textRule(column, sql`1`, sql`100`);
/** A code a provider or the sending gives: never a sentence. */
const failureCode = (column: SQL) => sql`${column} ~ '^[A-Za-z0-9_.-]{1,64}$'`;
const note = (column: SQL, max: SQL) => textRule(column, sql`10`, max, forbiddenInLines);

// Text, not a Date: keyset cursors and `prior` hold times to the microsecond.
const at = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });
const stamped = (name: string) => at(name).notNull().default(sql`clock_timestamp()`);
const companyId = () => uuid("company_id").notNull();
const money = (name: string) => numeric(name, { precision: 30, scale: 2 });

const providerList = sql`('quickbooks','xero','freshbooks','zoho','simulated')`;

/** T6-1: one row per company, made at the first save. With no row the settings are the defaults. */
export const settings = accountingSchema.table(
  "settings",
  {
    companyId: companyId(),
    defaultProvider: text("default_provider"),
    syncMode: text("sync_mode").notNull().default("manual"),
    retryEnabled: boolean("retry_enabled").notNull().default(true),
    retryMinutes: integer("retry_minutes").notNull().default(60),
    sendFrom: date("send_from"),
    version: integer("version").notNull(),
    updatedBy: uuid("updated_by").notNull(),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "settings_pkey", columns: [table.companyId] }),
    check("settings_default_provider_check", sql`default_provider IN ${providerList}`),
    check("settings_sync_mode_check", sql`sync_mode IN ('manual','automatic')`),
    check("settings_retry_minutes_check", sql`retry_minutes IN (15,30,60,240,1440)`),
    check("settings_version_check", sql`version >= 1`),
  ],
);

/** T6-2. */
export const providers = accountingSchema.table(
  "providers",
  {
    companyId: companyId(),
    provider: text("provider").notNull(),
    enabled: boolean("enabled").notNull(),
    changedBy: uuid("changed_by").notNull(),
    changedAt: stamped("changed_at"),
  },
  (table) => [
    primaryKey({ name: "providers_pkey", columns: [table.companyId, table.provider] }),
    check("providers_provider_check", sql`provider IN ${providerList}`),
  ],
);

/** T6-3: one row per expense entry. It owns the status, and its waiting rows are the queue. */
export const syncRecords = accountingSchema.table(
  "sync_records",
  {
    syncId: uuid("sync_id").notNull(),
    companyId: companyId(),
    recordId: uuid("record_id").notNull(),
    jobId: uuid("job_id").notNull(),
    approvedOn: date("approved_on").notNull(),
    reference: text("reference").notNull(),
    provider: text("provider").notNull(),
    status: text("status").notNull().default("pending"),
    currentSequence: integer("current_sequence").notNull(),
    currentCorrectionId: uuid("current_correction_id"),
    currentAmount: money("current_amount").notNull(),
    currency: text("currency").notNull(),
    currentVoided: boolean("current_voided").notNull(),
    currentEntryDate: date("current_entry_date").notNull(),
    currentCategory: text("current_category").notNull(),
    heldState: text("held_state").notNull().default("nothing"),
    heldAmount: money("held_amount"),
    heldEntryDate: date("held_entry_date"),
    heldCategory: text("held_category"),
    heldSequence: integer("held_sequence"),
    heldAttemptId: uuid("held_attempt_id"),
    answerNote: text("answer_note"),
    externalId: text("external_id"),
    confirmedHow: text("confirmed_how"),
    confirmedBy: uuid("confirmed_by"),
    confirmedAt: at("confirmed_at"),
    queuedAt: stamped("queued_at"),
    sendRequestId: uuid("send_request_id"),
    attemptId: uuid("attempt_id"),
    leasedUntil: at("leased_until"),
    attemptCount: integer("attempt_count").notNull().default(0),
    firstAttemptAt: at("first_attempt_at"),
    nextAttemptAt: at("next_attempt_at"),
    failureCode: text("failure_code"),
    needsCheck: boolean("needs_check").notNull().default(false),
    checkAttemptId: uuid("check_attempt_id"),
    excludedAt: at("excluded_at"),
    excludedBy: uuid("excluded_by"),
    excludeReason: text("exclude_reason"),
    correctionRequiredFor: uuid("correction_required_for"),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "sync_records_pkey", columns: [table.companyId, table.syncId] }),
    unique("sync_records_record_key").on(table.companyId, table.recordId),
    check("sync_records_reference_check", sql`reference = 'ledger:' || record_id::text`),
    check("sync_records_provider_check", sql`provider IN ${providerList}`),
    check(
      "sync_records_status_value_check",
      sql`status IN ('pending','syncing','synced','failed','needs_attention','not_needed')`,
    ),
    check(
      "sync_records_status_check",
      sql`(status <> 'synced' OR held_state <> 'nothing') AND (status <> 'syncing' OR (attempt_id IS NOT NULL AND leased_until IS NOT NULL)) AND (NOT needs_check OR status IN ('syncing','needs_attention'))`,
    ),
    check(
      "sync_records_current_check",
      sql`current_sequence >= 0 AND current_amount >= 0 AND current_amount <> 'NaN' AND currency ~ '^[A-Z]{3}$'`,
    ),
    check(
      "sync_records_held_check",
      sql`held_state IN ('nothing','present','removed') AND (held_amount IS NULL) = (held_state = 'nothing') AND (held_entry_date IS NULL) = (held_state = 'nothing') AND (held_category IS NULL) = (held_state = 'nothing') AND (held_sequence IS NULL) = (held_state = 'nothing') AND (held_amount IS NULL OR (held_amount >= 0 AND held_amount <> 'NaN')) AND (held_state <> 'removed' OR held_amount = 0) AND (held_state <> 'nothing' OR (held_attempt_id IS NULL AND external_id IS NULL))`,
    ),
    check(
      "sync_records_confirmed_check",
      sql`confirmed_how IN ('provider','by_hand') AND (confirmed_by IS NOT NULL) = (confirmed_how IS NOT DISTINCT FROM 'by_hand') AND (confirmed_at IS NOT NULL) = (confirmed_how IS NOT NULL) AND (held_state = 'nothing' OR confirmed_how IS NOT NULL)`,
    ),
    check("sync_records_external_id_check", code(sql`external_id`)),
    check("sync_records_failure_code_check", failureCode(sql`failure_code`)),
    check("sync_records_attempt_count_check", sql`attempt_count >= 0`),
    check(
      "sync_records_excluded_check",
      sql`(excluded_at IS NULL) = (excluded_by IS NULL) AND (excluded_at IS NULL) = (exclude_reason IS NULL)`,
    ),
    check("sync_records_exclude_reason_check", note(sql`exclude_reason`, sql`1000`)),
    check("sync_records_answer_note_check", note(sql`answer_note`, sql`500`)),
    index("sync_records_queue_idx").on(table.companyId, table.provider, table.status, table.queuedAt, table.syncId),
    index("sync_records_send_request_idx")
      .on(table.companyId, table.sendRequestId)
      .where(sql`send_request_id IS NOT NULL AND status IN ('pending','syncing','failed','needs_attention')`),
    // The rows the sending may claim, oldest first.
    index("sync_records_eligible_idx")
      .on(table.companyId, table.queuedAt, table.syncId)
      .where(sql`status IN ('pending','failed') AND excluded_at IS NULL AND NOT needs_check`),
    index("sync_records_leased_idx")
      .on(table.companyId, table.leasedUntil)
      .where(sql`status = 'syncing'`),
    index("sync_records_company_id_created_at_idx").on(table.companyId, table.createdAt, table.syncId),
    index("sync_records_company_id_job_id_created_at_idx").on(
      table.companyId,
      table.jobId,
      table.createdAt,
      table.syncId,
    ),
  ],
);

/** T6-4: history. The payload is frozen; each outcome and answer is written once. */
export const syncAttempts = accountingSchema.table(
  "sync_attempts",
  {
    attemptId: uuid("attempt_id").notNull(),
    companyId: companyId(),
    syncId: uuid("sync_id").notNull(),
    attemptNo: integer("attempt_no").notNull(),
    provider: text("provider").notNull(),
    reference: text("reference").notNull(),
    operation: text("operation").notNull(),
    sendKey: uuid("send_key").notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull(),
    entryDate: date("entry_date").notNull(),
    category: text("category").notNull(),
    jobId: uuid("job_id").notNull(),
    sequence: integer("sequence").notNull(),
    correctionId: uuid("correction_id"),
    followsCorrection: boolean("follows_correction").notNull(),
    simulated: boolean("simulated").notNull(),
    requestId: uuid("request_id"),
    requestedBy: uuid("requested_by"),
    createdAt: stamped("created_at"),
    // What the row held before this send, keyed by the row's column names.
    prior: jsonb("prior").notNull(),
    calledAt: at("called_at"),
    outcome: text("outcome"),
    errorCode: text("error_code"),
    externalId: text("external_id"),
    finishedAt: at("finished_at"),
    lateOutcome: text("late_outcome"),
    lateExternalId: text("late_external_id"),
    lateAt: at("late_at"),
    settledAs: text("settled_as"),
    settledBy: uuid("settled_by"),
    settledAt: at("settled_at"),
  },
  (table) => [
    primaryKey({ name: "sync_attempts_pkey", columns: [table.companyId, table.attemptId] }),
    unique("sync_attempts_number_key").on(table.companyId, table.syncId, table.attemptNo),
    // For the keys from a row to its own attempts.
    unique("sync_attempts_row_key").on(table.companyId, table.syncId, table.attemptId),
    foreignKey({
      name: "sync_attempts_sync_id_fkey",
      columns: [table.companyId, table.syncId],
      foreignColumns: [syncRecords.companyId, syncRecords.syncId],
    }).onDelete("restrict"),
    check("sync_attempts_number_check", sql`attempt_no >= 1 AND sequence >= 0`),
    check("sync_attempts_provider_check", sql`provider IN ${providerList}`),
    check("sync_attempts_operation_check", sql`operation IN ('create','update','void')`),
    check("sync_attempts_amount_check", sql`amount >= 0 AND amount <> 'NaN' AND currency ~ '^[A-Z]{3}$'`),
    check("sync_attempts_request_check", sql`(request_id IS NULL) = (requested_by IS NULL)`),
    check("sync_attempts_prior_check", sql`jsonb_typeof(prior) = 'object'`),
    check("sync_attempts_outcome_check", sql`outcome IN ('accepted','refused','not_reached','unknown','not_made')`),
    check("sync_attempts_late_outcome_check", sql`late_outcome IN ('accepted','refused','not_reached')`),
    check(
      "sync_attempts_settled_check",
      sql`settled_as IN ('attempt','unchanged','current','nothing','another') AND (settled_as IS NULL) = (settled_by IS NULL) AND (settled_as IS NULL) = (settled_at IS NULL)`,
    ),
    // Without a call there is `not_made` and nothing else; only a call can answer late or be settled.
    check("sync_attempts_called_check", sql`outcome IS NULL OR (outcome = 'not_made') = (called_at IS NULL)`),
    check(
      "sync_attempts_late_after_call_check",
      sql`late_outcome IS NULL OR (outcome IS NOT NULL AND outcome <> 'not_made')`,
    ),
    check("sync_attempts_settled_unknown_check", sql`settled_as IS NULL OR outcome IS NOT DISTINCT FROM 'unknown'`),
    check("sync_attempts_simulated_check", sql`simulated = (provider = 'simulated')`),
    check("sync_attempts_error_code_check", failureCode(sql`error_code`)),
    check("sync_attempts_external_id_check", code(sql`external_id`)),
    check("sync_attempts_late_external_id_check", code(sql`late_external_id`)),
  ],
);

/** T6-5: a person's request to send. */
export const sendRequests = accountingSchema.table(
  "send_requests",
  {
    requestId: uuid("request_id").notNull(),
    companyId: companyId(),
    provider: text("provider").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    scope: text("scope").notNull(),
    cutoff: stamped("cutoff"),
    recordCount: integer("record_count").notNull(),
    // The records named, each once (the use case sees to that); null for `all`. Never updated: no grant.
    recordIds: uuid("record_ids").array(),
    createdAt: stamped("created_at"),
    endedAt: at("ended_at"),
    endedHow: text("ended_how"),
  },
  (table) => [
    primaryKey({ name: "send_requests_pkey", columns: [table.companyId, table.requestId] }),
    check("send_requests_provider_check", sql`provider IN ${providerList}`),
    check("send_requests_scope_check", sql`scope IN ('all','records')`),
    check("send_requests_record_count_check", sql`record_count >= 0`),
    check(
      "send_requests_record_ids_check",
      sql`(scope = 'all') = (record_ids IS NULL) AND (record_ids IS NULL OR (cardinality(record_ids) BETWEEN 1 AND 200 AND array_position(record_ids, NULL) IS NULL AND record_count = cardinality(record_ids)))`,
    ),
    check(
      "send_requests_ended_check",
      sql`ended_how IN ('done','lapsed','withdrawn','provider_off') AND (ended_at IS NULL) = (ended_how IS NULL)`,
    ),
  ],
);

const cursorAt = (name: string) => at(`${name}_cursor_at`);
const cursorId = (name: string) => uuid(`${name}_cursor_id`);

/**
 * T6-6: where the sweep is, for records and for corrections. A cursor is the sort key of the last row
 * taken; both parts are null when a pass has ended.
 */
export const sweepState = accountingSchema.table(
  "sweep_state",
  {
    companyId: companyId(),
    recordsRecentWatermark: at("records_recent_watermark").notNull(),
    recordsRecentCursorAt: cursorAt("records_recent"),
    recordsRecentCursorId: cursorId("records_recent"),
    recordsFullCursorAt: cursorAt("records_full"),
    recordsFullCursorId: cursorId("records_full"),
    correctionsRecentWatermark: at("corrections_recent_watermark").notNull(),
    correctionsRecentCursorAt: cursorAt("corrections_recent"),
    correctionsRecentCursorId: cursorId("corrections_recent"),
  },
  (table) => [
    primaryKey({ name: "sweep_state_pkey", columns: [table.companyId] }),
    check(
      "sweep_state_cursor_check",
      sql`(records_recent_cursor_at IS NULL) = (records_recent_cursor_id IS NULL) AND (records_full_cursor_at IS NULL) = (records_full_cursor_id IS NULL) AND (corrections_recent_cursor_at IS NULL) = (corrections_recent_cursor_id IS NULL)`,
    ),
  ],
);
