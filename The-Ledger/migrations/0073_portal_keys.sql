-- Phase 6a specification section 3. Custom migration: the keys out of the schema. Every company_id names a
-- company that exists, and every client, site, job and person named is that company's.
ALTER TABLE portal.accounts ADD CONSTRAINT accounts_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.account_sites ADD CONSTRAINT account_sites_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.credentials ADD CONSTRAINT credentials_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.password_tokens ADD CONSTRAINT password_tokens_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.sessions ADD CONSTRAINT sessions_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.refresh_tokens ADD CONSTRAINT refresh_tokens_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.job_summaries ADD CONSTRAINT job_summaries_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.staff_client_names ADD CONSTRAINT staff_client_names_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.accounts ADD CONSTRAINT accounts_client_id_fkey
  FOREIGN KEY (company_id, client_id) REFERENCES operational.clients(company_id, client_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.account_sites ADD CONSTRAINT account_sites_site_id_fkey
  FOREIGN KEY (company_id, site_id) REFERENCES operational.sites(company_id, site_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.job_summaries ADD CONSTRAINT job_summaries_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.accounts ADD CONSTRAINT accounts_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.accounts ADD CONSTRAINT accounts_deactivated_by_fkey
  FOREIGN KEY (company_id, deactivated_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.account_sites ADD CONSTRAINT account_sites_added_by_fkey
  FOREIGN KEY (company_id, added_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.account_sites ADD CONSTRAINT account_sites_removed_by_fkey
  FOREIGN KEY (company_id, removed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.job_summaries ADD CONSTRAINT job_summaries_written_by_fkey
  FOREIGN KEY (company_id, written_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.staff_client_names ADD CONSTRAINT staff_client_names_user_id_fkey
  FOREIGN KEY (company_id, user_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.staff_client_names ADD CONSTRAINT staff_client_names_set_by_fkey
  FOREIGN KEY (company_id, set_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
