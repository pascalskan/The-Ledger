-- Phase 6a specification section 3.3. Custom migration: the keys out of the schema. An upload's company,
-- site, job and staff are that company's. That the job is the site's is the trigger's (0088).
ALTER TABLE portal.uploads ADD CONSTRAINT uploads_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.uploads ADD CONSTRAINT uploads_site_id_fkey
  FOREIGN KEY (company_id, site_id) REFERENCES operational.sites(company_id, site_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.uploads ADD CONSTRAINT uploads_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.uploads ADD CONSTRAINT uploads_uploaded_by_fkey
  FOREIGN KEY (company_id, uploaded_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
