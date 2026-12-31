-- Phase 6a specification sections 3.3 and 3.5. Custom migration: the keys out of the schema. A share's
-- company, client, site, job, source and staff are that company's, and its site and job are that client's.
ALTER TABLE portal.document_shares ADD CONSTRAINT document_shares_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.document_shares ADD CONSTRAINT document_shares_client_id_fkey
  FOREIGN KEY (company_id, client_id) REFERENCES operational.clients(company_id, client_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.document_shares ADD CONSTRAINT document_shares_site_id_fkey
  FOREIGN KEY (company_id, site_id, client_id) REFERENCES operational.sites(company_id, site_id, client_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.document_shares ADD CONSTRAINT document_shares_job_id_fkey
  FOREIGN KEY (company_id, job_id, site_id, client_id)
  REFERENCES operational.jobs(company_id, job_id, site_id, client_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.document_shares ADD CONSTRAINT document_shares_report_submission_id_fkey
  FOREIGN KEY (company_id, report_submission_id) REFERENCES review.submissions(company_id, submission_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.document_shares ADD CONSTRAINT document_shares_source_file_id_fkey
  FOREIGN KEY (company_id, source_file_id) REFERENCES review.files(company_id, file_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.document_shares ADD CONSTRAINT document_shares_shared_by_fkey
  FOREIGN KEY (company_id, shared_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE portal.document_shares ADD CONSTRAINT document_shares_revoked_by_fkey
  FOREIGN KEY (company_id, revoked_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
