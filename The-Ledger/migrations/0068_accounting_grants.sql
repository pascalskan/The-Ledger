-- Phase 6 specification section 3.4. Custom migration. ledger_runtime gets nothing and no role gets DELETE
-- or TRUNCATE. The roles were checked by 0004_tenant_grants.
REVOKE ALL ON SCHEMA accounting FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA accounting FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA accounting TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT SELECT ON accounting.settings, accounting.providers, accounting.sync_records, accounting.sync_attempts,
  accounting.send_requests, accounting.sweep_state
  TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT INSERT, UPDATE ON accounting.settings, accounting.providers TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (provider, status, current_sequence, current_correction_id, current_amount, current_voided,
    current_entry_date, current_category, held_state, held_amount, held_entry_date, held_category,
    held_sequence, held_attempt_id, external_id, confirmed_how, confirmed_by, confirmed_at, queued_at,
    send_request_id, attempt_id, attempt_count, next_attempt_at, failure_code, needs_check, excluded_at,
    excluded_by, exclude_reason, correction_required_for, answer_note, check_attempt_id, updated_at)
  ON accounting.sync_records TO ledger_app;
--> statement-breakpoint
GRANT INSERT ON accounting.sync_records TO ledger_worker;
--> statement-breakpoint
-- Every column but record_id, reference, excluded_*, exclude_reason and answer_note.
GRANT UPDATE (company_id, sync_id, job_id, approved_on, provider, status, current_sequence, current_correction_id, current_amount, currency, current_voided, current_entry_date, current_category, held_state, held_amount, held_entry_date, held_category, held_sequence, held_attempt_id, external_id, confirmed_how, confirmed_by, confirmed_at, queued_at, send_request_id, attempt_id, leased_until, attempt_count, first_attempt_at, next_attempt_at, failure_code, needs_check, check_attempt_id, correction_required_for, created_at, updated_at)
  ON accounting.sync_records TO ledger_worker;
--> statement-breakpoint
GRANT UPDATE (settled_as, settled_by, settled_at) ON accounting.sync_attempts TO ledger_app;
--> statement-breakpoint
GRANT INSERT ON accounting.sync_attempts TO ledger_worker;
--> statement-breakpoint
GRANT UPDATE (called_at, outcome, error_code, external_id, finished_at, late_outcome, late_external_id, late_at)
  ON accounting.sync_attempts TO ledger_worker;
--> statement-breakpoint
GRANT INSERT ON accounting.send_requests TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (ended_at, ended_how) ON accounting.send_requests TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT UPDATE ON accounting.sweep_state TO ledger_app;
--> statement-breakpoint
GRANT INSERT, UPDATE ON accounting.sweep_state TO ledger_worker;
