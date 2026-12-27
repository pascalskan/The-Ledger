-- Phase 3 specification sections 3.1 and 3.12. Custom migration: the operational module cannot declare a
-- reference to the tables of the tenant or identity modules. Every company_id names a company that exists,
-- and every person is a user of the same company.
ALTER TABLE operational.clients ADD CONSTRAINT clients_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.sites ADD CONSTRAINT sites_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.site_contacts ADD CONSTRAINT site_contacts_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.worker_profiles ADD CONSTRAINT worker_profiles_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.pm_profiles ADD CONSTRAINT pm_profiles_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.worker_rates ADD CONSTRAINT worker_rates_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.clients ADD CONSTRAINT clients_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.sites ADD CONSTRAINT sites_assigned_pm_id_fkey
  FOREIGN KEY (company_id, assigned_pm_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.sites ADD CONSTRAINT sites_archived_by_fkey
  FOREIGN KEY (company_id, archived_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.sites ADD CONSTRAINT sites_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.site_contacts ADD CONSTRAINT site_contacts_removed_by_fkey
  FOREIGN KEY (company_id, removed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.site_contacts ADD CONSTRAINT site_contacts_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.worker_profiles ADD CONSTRAINT worker_profiles_user_id_fkey
  FOREIGN KEY (company_id, user_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.worker_profiles ADD CONSTRAINT worker_profiles_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.pm_profiles ADD CONSTRAINT pm_profiles_user_id_fkey
  FOREIGN KEY (company_id, user_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.pm_profiles ADD CONSTRAINT pm_profiles_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.worker_rates ADD CONSTRAINT worker_rates_set_by_fkey
  FOREIGN KEY (company_id, set_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
