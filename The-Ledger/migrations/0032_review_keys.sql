-- Phase 4 specification sections 3.1 and 3.11a, part 4.1. Custom migration: the keys out of the schema.
-- Every company_id names a company that exists, every person is a user of the same company, a
-- submission is of a job, and a timesheet's or report's shift is the sender's own shift on that job.
ALTER TABLE review.submissions ADD CONSTRAINT submissions_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.timesheet_submissions ADD CONSTRAINT timesheet_submissions_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.timesheet_pricing ADD CONSTRAINT timesheet_pricing_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.rejections ADD CONSTRAINT rejections_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.submissions ADD CONSTRAINT submissions_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
-- An expense has no shift, and a key with a null column is not checked.
ALTER TABLE review.submissions ADD CONSTRAINT submissions_shift_id_fkey
  FOREIGN KEY (company_id, shift_id, job_id, submitter_id)
  REFERENCES operational.shifts(company_id, shift_id, job_id, worker_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.submissions ADD CONSTRAINT submissions_submitter_id_fkey
  FOREIGN KEY (company_id, submitter_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.submissions ADD CONSTRAINT submissions_opened_by_fkey
  FOREIGN KEY (company_id, opened_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.submissions ADD CONSTRAINT submissions_decided_by_fkey
  FOREIGN KEY (company_id, decided_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.timesheet_submissions ADD CONSTRAINT timesheet_submissions_worker_id_fkey
  FOREIGN KEY (company_id, worker_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.timesheet_submissions ADD CONSTRAINT timesheet_submissions_pm_closed_by_fkey
  FOREIGN KEY (company_id, pm_closed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.timesheet_submissions ADD CONSTRAINT timesheet_submissions_recorded_by_fkey
  FOREIGN KEY (company_id, recorded_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.timesheet_pricing ADD CONSTRAINT timesheet_pricing_rate_set_by_fkey
  FOREIGN KEY (company_id, rate_set_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
