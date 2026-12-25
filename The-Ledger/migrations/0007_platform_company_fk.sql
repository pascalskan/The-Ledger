-- PA-04 (Phase 1 specification section 3.7): every company_id on the platform tables names a
-- company that exists. Custom, because platform code cannot declare a reference to a module's table.
ALTER TABLE audit.audit_entries     ADD CONSTRAINT audit_entries_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE intelligence.event_outbox ADD CONSTRAINT event_outbox_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE intelligence.event_log  ADD CONSTRAINT event_log_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
