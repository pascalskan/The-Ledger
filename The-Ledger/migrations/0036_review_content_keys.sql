-- Phase 4 specification sections 3.1 and 3.11, part 4.2. Custom migration: the keys out of the schema.
-- Every company_id names a company that exists, every person is a user of the same company, and an
-- issue and a limit notice are of a job.
ALTER TABLE review.report_submissions ADD CONSTRAINT report_submissions_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.report_stock_lines ADD CONSTRAINT report_stock_lines_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.report_equipment_lines ADD CONSTRAINT report_equipment_lines_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.report_qa_observations ADD CONSTRAINT report_qa_observations_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.expense_submissions ADD CONSTRAINT expense_submissions_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.issue_logs ADD CONSTRAINT issue_logs_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.files ADD CONSTRAINT files_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.submission_limit_notices ADD CONSTRAINT submission_limit_notices_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.issue_logs ADD CONSTRAINT issue_logs_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.issue_logs ADD CONSTRAINT issue_logs_site_id_fkey
  FOREIGN KEY (company_id, site_id) REFERENCES operational.sites(company_id, site_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.submission_limit_notices ADD CONSTRAINT submission_limit_notices_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.issue_logs ADD CONSTRAINT issue_logs_reported_by_fkey
  FOREIGN KEY (company_id, reported_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.issue_logs ADD CONSTRAINT issue_logs_acknowledged_by_fkey
  FOREIGN KEY (company_id, acknowledged_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.issue_logs ADD CONSTRAINT issue_logs_in_progress_by_fkey
  FOREIGN KEY (company_id, in_progress_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.issue_logs ADD CONSTRAINT issue_logs_resolved_by_fkey
  FOREIGN KEY (company_id, resolved_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.issue_logs ADD CONSTRAINT issue_logs_closed_by_fkey
  FOREIGN KEY (company_id, closed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.files ADD CONSTRAINT files_uploaded_by_fkey
  FOREIGN KEY (company_id, uploaded_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.submission_limit_notices ADD CONSTRAINT submission_limit_notices_account_id_fkey
  FOREIGN KEY (company_id, account_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
