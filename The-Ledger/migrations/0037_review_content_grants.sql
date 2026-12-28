-- Review grants of part 4.2 (Phase 4 specification section 3.10). Custom migration.
--
-- ledger_app only, column by column, as in part 4.1. No role gets DELETE or TRUNCATE.
REVOKE ALL ON ALL TABLES IN SCHEMA review FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON review.report_submissions, review.report_stock_lines, review.report_equipment_lines, review.report_qa_observations,
    review.expense_submissions, review.issue_logs, review.files, review.submission_limit_notices
  TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, submission_id, work_summary)
  ON review.report_submissions TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, submission_id, line_no, stock_item_id, quantity, unit, notes)
  ON review.report_stock_lines TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, submission_id, line_no, asset_id, duration_minutes, notes)
  ON review.report_equipment_lines TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, submission_id, observation_no, observation_type, description)
  ON review.report_qa_observations TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, submission_id, amount, currency, category, date_incurred, description,
    billable_to_client, source_issue_id, assignment_removed_at)
  ON review.expense_submissions TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (receipt_override_reason)
  ON review.expense_submissions TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title,
    description, cost_request, captured_at, offline_queued, device_id, assignment_removed_at)
  ON review.issue_logs TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, acknowledged_at, acknowledged_by, in_progress_at, in_progress_by, resolved_at, resolved_by,
    resolution_note, closed_at, closed_by, close_reason)
  ON review.issue_logs TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, file_id, submission_id, issue_id, purpose, observation_no, position, content_type,
    byte_size, storage_key, copied_from_file_id, uploaded_by, uploaded_at)
  ON review.files TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (storage_key, uploaded_at)
  ON review.files TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, notice_id, account_id, job_id, notice_date, limit_code)
  ON review.submission_limit_notices TO ledger_app;
