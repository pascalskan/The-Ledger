/**
 * Schema `review` as the specification pins it: PHASE-4-review-centre.md 3.2 to 3.4, 3.7, 3.10 to 3.12, 3.11a.
 * Part 4.1 only. A later part EXTENDS these lists (G4-05 to 10): one entry per table, and nothing else to change.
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

export const SCHEMA: Readonly<Record<string, Table>> = {
  submissions: {
    columns: {
      company_id: uuid, submission_id: uuid, submission_type: text, job_id: uuid, submitter_id: uuid, shift_id: opt(uuid),
      status: { ...text, fallback: "'pending_review'::text" }, requires_ceo: flag, rejected_submission_ref: opt(uuid), captured_at: opt(time),
      offline_queued: { ...flag, fallback: 'false' }, device_id: opt(text), submitted_at: { ...time, fallback: 'clock_timestamp()' },
      created_xact: { type: 'xid8', fallback: 'pg_current_xact_id()' }, opened_at: opt(time), opened_by: opt(uuid), decided_at: opt(time),
      decided_by: opt(uuid), decided_xact: opt({ type: 'xid8' }), withdrawn_at: opt(time),
    },
    insert: words('company_id submission_id submission_type job_id submitter_id shift_id requires_ceo rejected_submission_ref captured_at offline_queued device_id'),
    update: words('status opened_at opened_by decided_at decided_by withdrawn_at'),
    uniques: { submissions_pkey: 'company_id, submission_id' },
    foreign: {
      submissions_company_id_fkey: company.company_id,
      submissions_job_id_fkey: ['company_id, job_id', 'operational.jobs', 'company_id, job_id'],
      submissions_shift_id_fkey: ['company_id, shift_id, job_id, submitter_id', 'operational.shifts', 'company_id, shift_id, job_id, worker_id'],
      submissions_rejected_ref_fkey: ['company_id, rejected_submission_ref', 'review.submissions', 'company_id, submission_id'],
      submissions_submitter_id_fkey: user('submitter_id'),
      submissions_opened_by_fkey: user('opened_by'),
      submissions_decided_by_fkey: user('decided_by'),
    },
    checks: words('type status shift opened self_open decided self_decision withdrawn self_ref device_id').map((n) => `submissions_${n}_check`),
    indexes: [
      { name: 'submissions_live_shift_key', unique: true, columns: 'company_id, submission_type, shift_id', where: [/shift_id IS NOT NULL/, /pending_review/, /approved/] },
      { name: 'submissions_correction_key', unique: true, columns: 'company_id, rejected_submission_ref', where: [/status/, /withdrawn/] },
      { columns: 'company_id, submitted_at, submission_id', where: PENDING },
      { columns: 'company_id, job_id, submitted_at, submission_id', where: PENDING },
      { columns: 'company_id, job_id, submitted_at, submission_id' },
      { columns: 'company_id, submitted_at, submission_id' },
      { columns: 'company_id, submitter_id, submitted_at, submission_id' },
      { columns: 'company_id, shift_id, submission_type, submitted_at, submission_id' },
      { columns: 'company_id, decided_at', where: [/decided_at IS NOT NULL/] },
      { columns: 'company_id, job_id, submitter_id', where: [/submission_type/, /expense/] },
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

/** Left open by OQ4-33: neither its presence nor its absence is a finding. */
export const UNASSERTED_COLUMNS: readonly string[] = ['work_of'];

export const TABLE_NAMES: readonly string[] = Object.keys(SCHEMA);

/** The only table that may hold money about a timesheet (3.4). A later part adds its expense tables here. */
export const MONEY_TABLES: readonly string[] = ['timesheet_pricing'];
export const MONEY_COLUMN = /(^|_)(rate|amount|price|cost|revenue|margin|pay|wage|salary|value|total|gross|budget|estimate|fee)(_|$)/;
