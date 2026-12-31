/** `accounting` and the two views of `financial`, typed from PHASE-6-accounting-integration.md 3, never from the code. */
const words = (s: string) => s.split(/\s+/).filter(Boolean);

export const COLUMNS: Record<string, string[]> = {
  settings: words('company_id default_provider sync_mode retry_enabled retry_minutes send_from version updated_by updated_at'),
  providers: words('company_id provider enabled changed_by changed_at'),
  sync_records: words(`company_id sync_id record_id job_id approved_on reference provider status current_sequence current_correction_id
    current_amount currency current_voided current_entry_date current_category held_state held_amount held_entry_date held_category
    held_sequence held_attempt_id answer_note external_id confirmed_how confirmed_by confirmed_at queued_at send_request_id attempt_id
    leased_until attempt_count first_attempt_at next_attempt_at failure_code needs_check check_attempt_id excluded_at excluded_by
    exclude_reason correction_required_for created_at updated_at`),
  sync_attempts: words(`company_id attempt_id sync_id attempt_no provider reference operation send_key amount currency entry_date category
    job_id sequence correction_id follows_correction simulated request_id requested_by created_at prior called_at outcome error_code
    external_id finished_at late_outcome late_external_id late_at settled_as settled_by settled_at`),
  send_requests: words('company_id request_id provider requested_by scope cutoff record_ids record_count created_at ended_at ended_how'),
};
/** 3.2 names no column of `sweep_state` exactly ("for records and for corrections"): its columns are held to their names' sense. */
export const TABLES = [...Object.keys(COLUMNS), 'sweep_state'];

/** The types section 3 states (3.1, 3.2). A column not listed has no stated type and is not asked. */
export const TYPES: Array<[column: RegExp, type: string]> = [
  [/^company_id$/, 'uuid'], [/^send_key$/, 'uuid'], [/^record_ids$/, 'uuid[]'],
  [/^(current|held)_amount$|^amount$/, 'numeric(30,2)'],
  [/^(updated_at|changed_at|confirmed_at|queued_at|leased_until|first_attempt_at|next_attempt_at|excluded_at|created_at|called_at|finished_at|late_at|settled_at|cutoff|ended_at)$/, 'timestamp with time zone'],
  [/^(send_from|approved_on|current_entry_date|held_entry_date|entry_date)$/, 'date'],
];

const all = (t: string) => COLUMNS[t]!;
const but = (t: string, ...no: RegExp[]) => all(t).filter((c) => !no.some((r) => r.test(c)));
const only = (t: string, ...yes: RegExp[]) => all(t).filter((c) => yes.some((r) => r.test(c)));

export interface Held { select: boolean; insert: boolean; update: string[] | 'all' }
const none: string[] = [];
/** 3.4, both directions. `sweep_state` updates are whole-table. */
export const GRANTS: Record<string, { ledger_app: Held; ledger_worker: Held }> = {
  settings: { ledger_app: { select: true, insert: true, update: 'all' }, ledger_worker: { select: true, insert: false, update: none } },
  providers: { ledger_app: { select: true, insert: true, update: 'all' }, ledger_worker: { select: true, insert: false, update: none } },
  sync_records: {
    ledger_app: {
      select: true, insert: false,
      // `current_*` is not `currency`; `leased_until` and `first_attempt_at` are not listed for the app.
      update: only('sync_records', /^(provider|status|external_id|queued_at|send_request_id|attempt_id|attempt_count|next_attempt_at|failure_code|needs_check|exclude_reason|correction_required_for|answer_note|check_attempt_id|updated_at)$/,
        /^current_/, /^held_/, /^confirmed_/, /^excluded_/),
    },
    ledger_worker: { select: true, insert: true, update: but('sync_records', /^record_id$/, /^reference$/, /^excluded_/, /^exclude_reason$/, /^answer_note$/) },
  },
  sync_attempts: {
    ledger_app: { select: true, insert: false, update: only('sync_attempts', /^settled_/) },
    ledger_worker: { select: true, insert: true, update: only('sync_attempts', /^(called_at|outcome|error_code|external_id|finished_at)$/, /^late_/) },
  },
  send_requests: {
    ledger_app: { select: true, insert: true, update: only('send_requests', /^ended_/) },
    ledger_worker: { select: true, insert: false, update: only('send_requests', /^ended_/) },
  },
  sweep_state: {
    ledger_app: { select: true, insert: false, update: 'all' },
    ledger_worker: { select: true, insert: true, update: 'all' },
  },
};

export const VIEWS: Record<string, Array<[column: string, type: string]>> = {
  accounting_expenses: [['company_id', 'uuid'], ['record_id', 'uuid'], ['job_id', 'uuid'], ['currency', 'text'], ['amount', 'numeric(30,2)'],
    ['voided', 'boolean'], ['sequence', 'integer'], ['correction_id', 'uuid'], ['entry_date', 'date'], ['category', 'text'],
    ['approved_at', 'timestamp with time zone']],
  accounting_expense_changes: [['company_id', 'uuid'], ['record_id', 'uuid'], ['correction_id', 'uuid'], ['approved_at', 'timestamp with time zone']],
};
