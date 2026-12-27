-- Phase 3 specification sections 3.1 and 3.12, part 3.2. Custom migration: every company_id names a
-- company that exists, and every person is a user of the same company. worker_id names a worker profile,
-- in 0019.
ALTER TABLE operational.jobs ADD CONSTRAINT jobs_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_assignments ADD CONSTRAINT job_assignments_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_worker_rates ADD CONSTRAINT job_worker_rates_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.rate_requests ADD CONSTRAINT rate_requests_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.cancellation_requests ADD CONSTRAINT cancellation_requests_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.jobs ADD CONSTRAINT jobs_assigned_pm_id_fkey
  FOREIGN KEY (company_id, assigned_pm_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.jobs ADD CONSTRAINT jobs_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.jobs ADD CONSTRAINT jobs_closed_by_fkey
  FOREIGN KEY (company_id, closed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.jobs ADD CONSTRAINT jobs_cancelled_by_fkey
  FOREIGN KEY (company_id, cancelled_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_assignments ADD CONSTRAINT job_assignments_assigned_by_fkey
  FOREIGN KEY (company_id, assigned_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_assignments ADD CONSTRAINT job_assignments_removed_by_fkey
  FOREIGN KEY (company_id, removed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_worker_rates ADD CONSTRAINT job_worker_rates_set_by_fkey
  FOREIGN KEY (company_id, set_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.rate_requests ADD CONSTRAINT rate_requests_requested_by_fkey
  FOREIGN KEY (company_id, requested_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.rate_requests ADD CONSTRAINT rate_requests_decided_by_fkey
  FOREIGN KEY (company_id, decided_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.cancellation_requests ADD CONSTRAINT cancellation_requests_requested_by_fkey
  FOREIGN KEY (company_id, requested_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.cancellation_requests ADD CONSTRAINT cancellation_requests_decided_by_fkey
  FOREIGN KEY (company_id, decided_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
