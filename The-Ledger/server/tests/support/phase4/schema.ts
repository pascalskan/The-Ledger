/**
 * Schema `review` as the specification pins it: PHASE-4-review-centre.md 3.2 to 3.12, 3.11a.
 * Part 4.1, job M2a and job M2a2 (3.11b). A later part EXTENDS these lists (G4-05 to 10): one entry per table, and nothing else to change.
 */

export interface Column {
  readonly type: string;
  readonly nullable?: true;
  /** The default as `pg_get_expr` prints it; absent: none. */
  readonly fallback?: string;
}

export interface Index {
  readonly columns: string;
  readonly unique?: true;
  /** Each must be found in the predicate; absent: an index of every row. */
  readonly where?: readonly RegExp[];
  readonly name?: string;
}

export interface Table {
  readonly columns: Readonly<Record<string, Column>>;
  /** Columns `ledger_app` may name in an INSERT; `ledger_app` also holds SELECT on the whole table. */
  readonly insert: readonly string[];
  readonly update: readonly string[];
  /** Primary and unique constraints: name to columns. */
  readonly uniques: Readonly<Record<string, string>>;
  /** Foreign keys: name to [columns, referenced table, referenced columns]. */
  readonly foreign: Readonly<Record<string, readonly [string, string, string]>>;
  readonly checks: readonly string[];
  readonly indexes: readonly Index[];
  readonly triggers: readonly string[];
}

const uuid = { type: 'uuid' } as const;
const text = { type: 'text' } as const;
const time = { type: 'timestamp with time zone' } as const;
const flag = { type: 'boolean' } as const;
const opt = <T extends Column>(c: T) => ({ ...c, nullable: true }) as const;
const words = (list: string): string[] => list.split(' ');

const company = { company_id: ['company_id', 'tenant.companies', 'company_id'] } as const;
const user = (column: string) => [`company_id, ${column}`, 'identity.users', 'company_id, user_id'] as const;
const header = ['company_id, submission_id', 'review.submissions', 'company_id, submission_id'] as const;
const guards = (table: string) => [`${table}_no_delete`, `${table}_no_truncate`];
const PENDING = [/status/, /pending_review/];

const PART_41: Readonly<Record<string, Table>> = {
  submissions: {
    columns: {
      company_id: uuid, submission_id: uuid, submission_type: text, job_id: uuid, submitter_id: uuid, shift_id: opt(uuid),
      status: { ...text, fallback: "'pending_review'::text" }, requires_ceo: flag, rejected_submission_ref: opt(uuid), captured_at: opt(time),
      offline_queued: { ...flag, fallback: 'false' }, device_id: opt(text), submitted_at: { ...time, fallback: 'clock_timestamp()' },
      created_xact: { type: 'xid8', fallback: 'pg_current_xact_id()' }, opened_at: opt(time), opened_by: opt(uuid), decided_at: opt(time),
      decided_by: opt(uuid), decided_xact: opt({ type: 'xid8' }), withdrawn_at: opt(time), arrived_late: { ...flag, fallback: 'false' },
      work_of: opt(uuid), author_id: { ...uuid, fallback: 'COALESCE(work_of, submitter_id)' },
    },
    insert: words('company_id submission_id submission_type job_id submitter_id shift_id requires_ceo rejected_submission_ref captured_at offline_queued device_id arrived_late work_of'),
    update: words('status opened_at opened_by decided_at decided_by withdrawn_at'),
    uniques: { submissions_pkey: 'company_id, submission_id' },
    foreign: {
      submissions_company_id_fkey: company.company_id,
      submissions_job_id_fkey: ['company_id, job_id', 'operational.jobs', 'company_id, job_id'],
      submissions_shift_id_fkey: ['company_id, shift_id, job_id, author_id', 'operational.shifts', 'company_id, shift_id, job_id, worker_id'],
      submissions_rejected_ref_fkey: ['company_id, rejected_submission_ref', 'review.submissions', 'company_id, submission_id'],
      submissions_submitter_id_fkey: user('submitter_id'),
      submissions_opened_by_fkey: user('opened_by'),
      submissions_decided_by_fkey: user('decided_by'),
      submissions_work_of_fkey: user('work_of'),
    },
    checks: words('type status shift opened self_open decided self_decision withdrawn self_ref device_id arrived_late work_of').map((n) => `submissions_${n}_check`),
    indexes: [
      { name: 'submissions_live_shift_key', unique: true, columns: 'company_id, submission_type, shift_id', where: [/shift_id IS NOT NULL/, /pending_review/, /approved/] },
      { name: 'submissions_correction_key', unique: true, columns: 'company_id, rejected_submission_ref', where: [/status/, /withdrawn/] },
      { columns: 'company_id, submitted_at, submission_id', where: PENDING },
      { columns: 'company_id, job_id, submitted_at, submission_id', where: PENDING },
      { columns: 'company_id, job_id, submitted_at, submission_id' },
      { columns: 'company_id, submitted_at, submission_id' },
      { columns: 'company_id, submitter_id, submitted_at, submission_id' },
      { columns: 'company_id, shift_id, submission_type, submitted_at, submission_id' },
      // Job M3a, migration 0045: a chain towards its corrections, withdrawn ones included.
      { columns: 'company_id, rejected_submission_ref' },
      { columns: 'company_id, decided_at', where: [/decided_at IS NOT NULL/] },
      { name: 'submissions_company_id_job_id_author_id_idx', columns: 'company_id, job_id, author_id', where: [/submission_type/, /expense/] },
      { name: 'submissions_company_id_work_of_submitted_at_idx', columns: 'company_id, work_of, submitted_at, submission_id', where: [/work_of IS NOT NULL/] },
      { name: 'submissions_company_id_job_id_late_pending_idx', columns: 'company_id, job_id', where: [/pending_review/, /arrived_late/] },
    ],
    triggers: [...guards('submissions'), 'submissions_enforce_rules', 'submissions_rejection_pair', 'submissions_insert_rule', 'submissions_content_pair'],
  },
  timesheet_submissions: {
    columns: {
      company_id: uuid, submission_id: uuid, worker_id: uuid, assignment_id: uuid, started_at: time, ended_at: time,
      break_minutes: { type: 'integer' }, worked_seconds: { type: 'bigint' }, notes: opt(text), pm_closed: flag, pm_closed_by: opt(uuid),
      pm_close_reason: opt(text), recorded_by: uuid, start_received_at: time, end_received_at: opt(time), removed_at: opt(time),
      held_shift_id: opt(uuid), starts_before_assignment: flag, ends_after_removal: flag, ends_after_completion: flag,
    },
    insert: words(
      'company_id submission_id worker_id assignment_id started_at ended_at break_minutes worked_seconds notes pm_closed pm_closed_by pm_close_reason recorded_by start_received_at end_received_at removed_at held_shift_id starts_before_assignment ends_after_removal ends_after_completion',
    ),
    update: [],
    uniques: {
      timesheet_submissions_pkey: 'company_id, submission_id',
      timesheet_submissions_worked_key: 'company_id, submission_id, worked_seconds',
      timesheet_submissions_held_shift_key: 'company_id, held_shift_id',
    },
    foreign: {
      timesheet_submissions_company_id_fkey: company.company_id,
      timesheet_submissions_submission_id_fkey: header,
      timesheet_submissions_worker_id_fkey: user('worker_id'),
      timesheet_submissions_pm_closed_by_fkey: user('pm_closed_by'),
      timesheet_submissions_recorded_by_fkey: user('recorded_by'),
    },
    checks: words('interval break worked notes pm_closed').map((n) => `timesheet_submissions_${n}_check`),
    indexes: [
      { columns: 'company_id, worker_id, ended_at, started_at, submission_id' },
      { columns: 'company_id, recorded_by, submission_id', where: [/recorded_by <> worker_id/] },
    ],
    triggers: [...guards('timesheet_submissions'), 'timesheet_submissions_no_update', 'timesheet_submissions_insert_rule'],
  },
  timesheet_pricing: {
    columns: {
      company_id: uuid, submission_id: uuid, worked_seconds: { type: 'bigint' }, rate: { type: 'numeric(10,2)' }, rate_currency: text,
      rate_source: text, rate_set_by: uuid, billable_seconds: { type: 'bigint' }, gross_value: { type: 'numeric(20,2)' },
      billable_adjustment_reason: opt(text),
    },
    insert: words('company_id submission_id worked_seconds rate rate_currency rate_source rate_set_by billable_seconds gross_value'),
    update: words('billable_seconds gross_value billable_adjustment_reason'),
    uniques: { timesheet_pricing_pkey: 'company_id, submission_id' },
    foreign: {
      timesheet_pricing_company_id_fkey: company.company_id,
      timesheet_pricing_submission_id_fkey: [
        'company_id, submission_id, worked_seconds', 'review.timesheet_submissions', 'company_id, submission_id, worked_seconds',
      ],
      timesheet_pricing_rate_set_by_fkey: user('rate_set_by'),
    },
    checks: words('rate currency source billable gross reason').map((n) => `timesheet_pricing_${n}_check`),
    indexes: [],
    triggers: [...guards('timesheet_pricing'), 'timesheet_pricing_enforce_rules', 'timesheet_pricing_insert_rule', 'timesheet_pricing_approval_pair'],
  },
  rejections: {
    columns: { company_id: uuid, submission_id: uuid, reason: text, created_at: { ...time, fallback: 'clock_timestamp()' } },
    insert: words('company_id submission_id reason'),
    update: [],
    uniques: { rejections_pkey: 'company_id, submission_id' },
    foreign: { rejections_company_id_fkey: company.company_id, rejections_submission_id_fkey: header },
    checks: ['rejections_reason_check'],
    indexes: [],
    triggers: [...guards('rejections'), 'rejections_no_update', 'rejections_pair'],
  },
};

// ---------------------------------------------------------------------------
// Job M2a: T4-4 to T4-8 and T4-10 to T4-12 (3.5, 3.6, 3.8 to 3.12)
// ---------------------------------------------------------------------------

const integer = { type: 'integer' } as const;
const no = { ...flag, fallback: 'false' } as const;
const now = { ...time, fallback: 'clock_timestamp()' } as const;
const companyKey = (table: string) => ({ [`${table}_company_id_fkey`]: company.company_id });
const insertOf = (columns: Readonly<Record<string, Column>>, ...withheld: string[]) => Object.keys(columns).filter((c) => !withheld.includes(c));
const checksOf = (table: string, list: string) => words(list).map((n) => `${table}_${n}_check`);

/** A child of a report: written once, with its submission, and keyed by a number within it. */
function reportChild(table: string, columns: Record<string, Column>, number: string | null, checks: string): Table {
  const all = { company_id: uuid, submission_id: uuid, ...columns };
  return {
    columns: all,
    insert: insertOf(all),
    update: [],
    uniques: { [`${table}_pkey`]: ['company_id, submission_id', ...(number === null ? [] : [number])].join(', ') },
    foreign: { ...companyKey(table), [`${table}_submission_id_fkey`]: header },
    checks: checksOf(table, checks),
    indexes: [],
    triggers: [...guards(table), `${table}_no_update`, `${table}_insert_rule`],
  };
}

const expense = {
  company_id: uuid, submission_id: uuid, amount: { type: 'numeric(12,2)' }, currency: { ...text, fallback: "'GBP'::text" }, category: text,
  date_incurred: { type: 'date' }, description: text, billable_to_client: no, source_issue_id: opt(uuid), assignment_removed_at: opt(time),
  receipt_override_reason: opt(text),
};
const issue = {
  company_id: uuid, issue_id: uuid, job_id: uuid, site_id: uuid, reported_by: uuid, issue_type: text, severity: text, title: text,
  description: text, cost_request: no, captured_at: opt(time), offline_queued: no, device_id: opt(text), assignment_removed_at: opt(time),
  created_at: now, created_xact: { type: 'xid8', fallback: 'pg_current_xact_id()' }, status: { ...text, fallback: "'open'::text" },
  acknowledged_at: opt(time), acknowledged_by: opt(uuid), in_progress_at: opt(time), in_progress_by: opt(uuid), resolved_at: opt(time),
  resolved_by: opt(uuid), resolution_note: opt(text), closed_at: opt(time), closed_by: opt(uuid), close_reason: opt(text),
};
const issueStamps = words(
  'status acknowledged_at acknowledged_by in_progress_at in_progress_by resolved_at resolved_by resolution_note closed_at closed_by close_reason',
);
const file = {
  company_id: uuid, file_id: uuid, submission_id: opt(uuid), issue_id: opt(uuid), purpose: text, observation_no: opt(integer), position: integer,
  content_type: text, byte_size: integer, storage_key: opt(text), copied_from_file_id: opt(uuid), uploaded_by: uuid, created_at: now,
  uploaded_at: opt(time), erased_at: opt(time),
};
const notice = {
  company_id: uuid, notice_id: uuid, account_id: uuid, job_id: uuid, notice_date: { type: 'date' }, limit_code: text, first_hit_at: now,
};
const jobKey = ['company_id, job_id', 'operational.jobs', 'company_id, job_id'] as const;
const issueKey = ['company_id, issue_id', 'review.issue_logs', 'company_id, issue_id'] as const;

const CONTENT: Readonly<Record<string, Table>> = {
  report_submissions: reportChild('report_submissions', { work_summary: text }, null, 'summary'),
  report_stock_lines: reportChild(
    'report_stock_lines',
    { line_no: integer, stock_item_id: uuid, quantity: { type: 'numeric(12,3)' }, unit: text, notes: opt(text) },
    'line_no',
    'line_no quantity unit notes',
  ),
  report_equipment_lines: reportChild(
    'report_equipment_lines',
    { line_no: integer, asset_id: uuid, duration_minutes: integer, notes: opt(text) },
    'line_no',
    'line_no duration notes',
  ),
  report_qa_observations: reportChild(
    'report_qa_observations',
    { observation_no: integer, observation_type: text, description: text },
    'observation_no',
    'line_no type description',
  ),
  expense_submissions: {
    columns: expense,
    insert: insertOf(expense, 'receipt_override_reason'),
    update: ['receipt_override_reason'],
    uniques: { expense_submissions_pkey: 'company_id, submission_id' },
    foreign: {
      ...companyKey('expense_submissions'),
      expense_submissions_submission_id_fkey: header,
      expense_submissions_source_issue_id_fkey: ['company_id, source_issue_id', 'review.issue_logs', 'company_id, issue_id'],
    },
    checks: checksOf('expense_submissions', 'amount currency category description reason'),
    indexes: [{ columns: 'company_id, source_issue_id, submission_id' }],
    triggers: [...guards('expense_submissions'), 'expense_submissions_enforce_rules', 'expense_submissions_insert_rule', 'expense_submissions_approval_pair'],
  },
  issue_logs: {
    columns: issue,
    insert: insertOf(issue, 'created_at', 'created_xact', ...issueStamps),
    update: issueStamps,
    uniques: { issue_logs_pkey: 'company_id, issue_id' },
    foreign: {
      ...companyKey('issue_logs'),
      issue_logs_job_id_fkey: jobKey,
      issue_logs_site_id_fkey: ['company_id, site_id', 'operational.sites', 'company_id, site_id'],
      ...Object.fromEntries(words('reported_by acknowledged_by in_progress_by resolved_by closed_by').map((c) => [`issue_logs_${c}_fkey`, user(c)])),
    },
    checks: checksOf('issue_logs', 'type severity title description status stamps resolution_note close_reason device_id'),
    indexes: [
      { columns: 'company_id, created_at, issue_id' },
      { columns: 'company_id, job_id, created_at, issue_id' },
      { columns: 'company_id, reported_by, created_at, issue_id' },
    ],
    triggers: [...guards('issue_logs'), 'issue_logs_enforce_rules'],
  },
  files: {
    columns: file,
    insert: insertOf(file, 'created_at', 'erased_at'),
    update: ['storage_key', 'uploaded_at'],
    uniques: { files_pkey: 'company_id, file_id' },
    foreign: {
      ...companyKey('files'),
      files_submission_id_fkey: header,
      files_issue_id_fkey: issueKey,
      files_observation_fkey: [
        'company_id, submission_id, observation_no', 'review.report_qa_observations', 'company_id, submission_id, observation_no',
      ],
      files_uploaded_by_fkey: user('uploaded_by'),
    },
    checks: checksOf('files', 'owner purpose content_type size observation uploaded storage_key position'),
    indexes: [
      { columns: 'company_id, submission_id, position, file_id' },
      { columns: 'company_id, issue_id, position, file_id' },
      { columns: 'company_id, uploaded_by, created_at' },
    ],
    triggers: [...guards('files'), 'files_enforce_rules', 'files_insert_rule'],
  },
  submission_limit_notices: {
    columns: notice,
    insert: insertOf(notice, 'first_hit_at'),
    update: [],
    uniques: {
      submission_limit_notices_pkey: 'company_id, notice_id',
      submission_limit_notices_key: 'company_id, account_id, job_id, notice_date, limit_code',
    },
    foreign: {
      ...companyKey('submission_limit_notices'),
      submission_limit_notices_job_id_fkey: jobKey,
      submission_limit_notices_account_id_fkey: user('account_id'),
    },
    checks: ['submission_limit_notices_code_check'],
    indexes: [{ columns: 'company_id, first_hit_at, notice_id' }],
    triggers: [...guards('submission_limit_notices'), 'submission_limit_notices_no_update'],
  },
};

// ---------------------------------------------------------------------------
// Job M3e: T4-13 (3.7a)
// ---------------------------------------------------------------------------

const correction = {
  company_id: uuid, correction_id: uuid, submission_id: uuid, correction_no: integer, corrected_by: uuid, reason: text,
  changes: { type: 'jsonb' }, corrected_at: now,
};

const CORRECTIONS: Readonly<Record<string, Table>> = {
  item_corrections: {
    columns: correction,
    insert: insertOf(correction, 'corrected_at'),
    update: [],
    uniques: { item_corrections_pkey: 'company_id, correction_id', item_corrections_sequence_key: 'company_id, submission_id, correction_no' },
    foreign: { ...companyKey('item_corrections'), item_corrections_submission_id_fkey: header, item_corrections_corrected_by_fkey: user('corrected_by') },
    checks: checksOf('item_corrections', 'no reason changes'),
    indexes: [],
    triggers: [...guards('item_corrections'), 'item_corrections_no_update', 'item_corrections_insert_rule'],
  },
};

/** Columns whose presence and absence are both no finding. None since job M2a2 (3.11b). */
export const UNASSERTED_COLUMNS: readonly string[] = [];

export const SCHEMA: Readonly<Record<string, Table>> = { ...PART_41, ...CONTENT, ...CORRECTIONS };

export const TABLE_NAMES: readonly string[] = Object.keys(SCHEMA);

/** The only tables that may hold money: a timesheet's price (3.4) and an expense's amount (3.6). */
export const MONEY_TABLES: readonly string[] = ['timesheet_pricing', 'expense_submissions'];
/** Columns that the money pattern or a numeric type catches and that are not money (3.5, 3.8). */
export const NOT_MONEY: readonly string[] = ['report_stock_lines.quantity', 'issue_logs.cost_request'];
export const MONEY_COLUMN = /(^|_)(rate|amount|price|cost|revenue|margin|pay|wage|salary|value|total|gross|budget|estimate|fee)(_|$)/;
