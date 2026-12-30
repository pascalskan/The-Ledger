-- Phase 4a specification sections 3.1 and 3.10, part 4a.2. Custom migration: the keys of the asset
-- tables out of the schema. submission_id has no key, and equipment_record_id none yet (3.10).
ALTER TABLE inventory.assets ADD CONSTRAINT assets_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_rates ADD CONSTRAINT asset_rates_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_purchase_costs ADD CONSTRAINT asset_purchase_costs_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_assignments ADD CONSTRAINT asset_assignments_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_maintenance ADD CONSTRAINT asset_maintenance_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_usage ADD CONSTRAINT asset_usage_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_requests ADD CONSTRAINT asset_requests_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.assets ADD CONSTRAINT assets_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.assets ADD CONSTRAINT assets_retired_by_fkey
  FOREIGN KEY (company_id, retired_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_rates ADD CONSTRAINT asset_rates_set_by_fkey
  FOREIGN KEY (company_id, set_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_purchase_costs ADD CONSTRAINT asset_purchase_costs_set_by_fkey
  FOREIGN KEY (company_id, set_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_assignments ADD CONSTRAINT asset_assignments_worker_id_fkey
  FOREIGN KEY (company_id, worker_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_assignments ADD CONSTRAINT asset_assignments_assigned_by_fkey
  FOREIGN KEY (company_id, assigned_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_assignments ADD CONSTRAINT asset_assignments_ended_by_fkey
  FOREIGN KEY (company_id, ended_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_maintenance ADD CONSTRAINT asset_maintenance_started_by_fkey
  FOREIGN KEY (company_id, started_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_maintenance ADD CONSTRAINT asset_maintenance_completed_by_fkey
  FOREIGN KEY (company_id, completed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_usage ADD CONSTRAINT asset_usage_worker_id_fkey
  FOREIGN KEY (company_id, worker_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_requests ADD CONSTRAINT asset_requests_requested_by_fkey
  FOREIGN KEY (company_id, requested_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_requests ADD CONSTRAINT asset_requests_decided_by_fkey
  FOREIGN KEY (company_id, decided_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_assignments ADD CONSTRAINT asset_assignments_site_id_fkey
  FOREIGN KEY (company_id, site_id) REFERENCES operational.sites(company_id, site_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_assignments ADD CONSTRAINT asset_assignments_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_usage ADD CONSTRAINT asset_usage_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
