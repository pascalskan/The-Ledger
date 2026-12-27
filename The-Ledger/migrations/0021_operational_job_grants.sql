-- Operational grants of part 3.2 (Phase 3 specification section 3.10). Custom migration. ledger_app
-- only, column by column; no role gets DELETE or TRUNCATE. The schema's own grants are in 0015.
REVOKE ALL ON operational.jobs, operational.job_assignments, operational.job_worker_rates,
  operational.rate_requests, operational.cancellation_requests FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON operational.jobs, operational.job_assignments, operational.job_worker_rates,
  operational.rate_requests, operational.cancellation_requests TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, job_id, client_id, site_id, title, description, assigned_pm_id, scheduled_date,
    scheduled_end_date, created_by)
  ON operational.jobs TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (title, description, status, assigned_pm_id, scheduled_date, scheduled_end_date, completed_at,
    closed_at, closed_by, closure_notes, cancelled_at, cancelled_by, cancellation_reason, updated_at)
  ON operational.jobs TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, assignment_id, job_id, worker_id, assigned_by)
  ON operational.job_assignments TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (removed_at, removed_by, updated_at)
  ON operational.job_assignments TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, job_rate_id, job_id, worker_id, rate, rate_currency, set_by)
  ON operational.job_worker_rates TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, request_id, kind, job_id, worker_id, amount, currency, note, requested_by)
  ON operational.rate_requests TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, decided_by, decided_at, decision_note, rate_id, job_rate_id, updated_at)
  ON operational.rate_requests TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, request_id, job_id, reason, requested_by)
  ON operational.cancellation_requests TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, decided_by, decided_at, decision_note, updated_at)
  ON operational.cancellation_requests TO ledger_app;
