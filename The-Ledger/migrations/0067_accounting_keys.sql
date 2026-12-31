-- Phase 6 specification section 3.2. Custom migration: the keys out of the schema, and from a row to its
-- attempts and requests. Every company_id names a company that exists, and every record, job, correction and
-- person named is that company's.
ALTER TABLE accounting.settings ADD CONSTRAINT settings_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.providers ADD CONSTRAINT providers_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_attempts ADD CONSTRAINT sync_attempts_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.send_requests ADD CONSTRAINT send_requests_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sweep_state ADD CONSTRAINT sweep_state_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_record_id_fkey
  FOREIGN KEY (company_id, record_id) REFERENCES financial.records(company_id, record_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_attempts ADD CONSTRAINT sync_attempts_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.settings ADD CONSTRAINT settings_updated_by_fkey
  FOREIGN KEY (company_id, updated_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.providers ADD CONSTRAINT providers_changed_by_fkey
  FOREIGN KEY (company_id, changed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_confirmed_by_fkey
  FOREIGN KEY (company_id, confirmed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_excluded_by_fkey
  FOREIGN KEY (company_id, excluded_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_attempts ADD CONSTRAINT sync_attempts_requested_by_fkey
  FOREIGN KEY (company_id, requested_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_attempts ADD CONSTRAINT sync_attempts_settled_by_fkey
  FOREIGN KEY (company_id, settled_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.send_requests ADD CONSTRAINT send_requests_requested_by_fkey
  FOREIGN KEY (company_id, requested_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_current_correction_id_fkey
  FOREIGN KEY (company_id, current_correction_id) REFERENCES financial.correction_records(company_id, correction_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_correction_required_for_fkey
  FOREIGN KEY (company_id, correction_required_for) REFERENCES financial.correction_records(company_id, correction_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_attempts ADD CONSTRAINT sync_attempts_correction_id_fkey
  FOREIGN KEY (company_id, correction_id) REFERENCES financial.correction_records(company_id, correction_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_attempt_id_fkey
  FOREIGN KEY (company_id, sync_id, attempt_id) REFERENCES accounting.sync_attempts(company_id, sync_id, attempt_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_held_attempt_id_fkey
  FOREIGN KEY (company_id, sync_id, held_attempt_id) REFERENCES accounting.sync_attempts(company_id, sync_id, attempt_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_check_attempt_id_fkey
  FOREIGN KEY (company_id, sync_id, check_attempt_id) REFERENCES accounting.sync_attempts(company_id, sync_id, attempt_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_records ADD CONSTRAINT sync_records_send_request_id_fkey
  FOREIGN KEY (company_id, send_request_id) REFERENCES accounting.send_requests(company_id, request_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE accounting.sync_attempts ADD CONSTRAINT sync_attempts_request_id_fkey
  FOREIGN KEY (company_id, request_id) REFERENCES accounting.send_requests(company_id, request_id) ON DELETE RESTRICT;
