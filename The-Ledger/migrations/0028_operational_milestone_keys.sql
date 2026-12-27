-- Phase 3 specification sections 3.1 and 3.12, part 3.4. Custom migration: every company_id names a
-- company that exists, and every person is a user of the same company.
ALTER TABLE operational.job_milestones ADD CONSTRAINT job_milestones_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_milestones ADD CONSTRAINT job_milestones_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_milestones ADD CONSTRAINT job_milestones_removed_by_fkey
  FOREIGN KEY (company_id, removed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_deliverables ADD CONSTRAINT job_deliverables_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_deliverables ADD CONSTRAINT job_deliverables_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.job_deliverables ADD CONSTRAINT job_deliverables_removed_by_fkey
  FOREIGN KEY (company_id, removed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
