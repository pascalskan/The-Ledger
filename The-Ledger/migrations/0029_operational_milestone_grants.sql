-- Operational grants of part 3.4 (Phase 3 specification section 3.10). Custom migration. ledger_app
-- only, column by column; no role gets DELETE or TRUNCATE. The schema's own grants are in 0015.
REVOKE ALL ON operational.job_milestones, operational.job_deliverables FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON operational.job_milestones, operational.job_deliverables TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, milestone_id, job_id, title, description, status, target_date, completed_date,
    created_by)
  ON operational.job_milestones TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (title, description, status, target_date, completed_date, removed_at, removed_by, updated_at)
  ON operational.job_milestones TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, deliverable_id, job_id, title, description, status, issued_date, created_by)
  ON operational.job_deliverables TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (title, description, status, issued_date, removed_at, removed_by, updated_at)
  ON operational.job_deliverables TO ledger_app;
