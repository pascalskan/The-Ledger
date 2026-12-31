-- Phase 6a specification sections 3.4 and 3.5. Custom migration: the keys out of the schema. A request's
-- company, client, site, job and staff are that company's, and its site and job are that client's.
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_client_id_fkey
  FOREIGN KEY (company_id, client_id) REFERENCES operational.clients(company_id, client_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_site_id_fkey
  FOREIGN KEY (company_id, site_id, client_id) REFERENCES operational.sites(company_id, site_id, client_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_job_id_fkey
  FOREIGN KEY (company_id, job_id, site_id, client_id)
  REFERENCES operational.jobs(company_id, job_id, site_id, client_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_resulting_job_id_fkey
  FOREIGN KEY (company_id, resulting_job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_acknowledged_by_fkey
  FOREIGN KEY (company_id, acknowledged_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_started_by_fkey
  FOREIGN KEY (company_id, started_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_resolved_by_fkey
  FOREIGN KEY (company_id, resolved_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_declined_by_fkey
  FOREIGN KEY (company_id, declined_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_closed_by_fkey
  FOREIGN KEY (company_id, closed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.client_requests ADD CONSTRAINT client_requests_linked_by_fkey
  FOREIGN KEY (company_id, linked_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
