-- Review grants of part 4.1 (Phase 4 specification section 3.10). Custom migration.
--
-- ledger_app only, column by column. ledger_worker and ledger_runtime get nothing in this schema: the
-- phase has no subscriber. No role gets DELETE or TRUNCATE. The roles were checked by 0004_tenant_grants.
REVOKE ALL ON SCHEMA review FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA review FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA review TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON review.submissions, review.timesheet_submissions, review.timesheet_pricing, review.rejections
  TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo,
    rejected_submission_ref, captured_at, offline_queued, device_id)
  ON review.submissions TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, opened_at, opened_by, decided_at, decided_by, withdrawn_at)
  ON review.submissions TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, submission_id, worker_id, assignment_id, started_at, ended_at, break_minutes,
    worked_seconds, notes, pm_closed, pm_closed_by, pm_close_reason, recorded_by, start_received_at,
    end_received_at, removed_at, held_shift_id, starts_before_assignment, ends_after_removal,
    ends_after_completion)
  ON review.timesheet_submissions TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, submission_id, worked_seconds, rate, rate_currency, rate_source, rate_set_by,
    billable_seconds, gross_value)
  ON review.timesheet_pricing TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (billable_seconds, gross_value, billable_adjustment_reason)
  ON review.timesheet_pricing TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, submission_id, reason)
  ON review.rejections TO ledger_app;
