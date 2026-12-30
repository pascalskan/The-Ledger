-- Phase 5 specification sections 3.1 to 3.10, part 5.1. Custom migration: the keys out of the schema.
-- Every company_id names a company that exists, and every person, job, submission, item and place named is
-- that company's. shift_id and receipt_file_id have no key: the source triggers compare them.
ALTER TABLE financial.records ADD CONSTRAINT records_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.timesheet_entries ADD CONSTRAINT timesheet_entries_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.expense_entries ADD CONSTRAINT expense_entries_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.inventory_mutations ADD CONSTRAINT inventory_mutations_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.equipment_usage_records ADD CONSTRAINT equipment_usage_records_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.invoice_line_items ADD CONSTRAINT invoice_line_items_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.correction_requests ADD CONSTRAINT correction_requests_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.correction_records ADD CONSTRAINT correction_records_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.payroll_exports ADD CONSTRAINT payroll_exports_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.payroll_records ADD CONSTRAINT payroll_records_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.payroll_record_entries ADD CONSTRAINT payroll_record_entries_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.records ADD CONSTRAINT records_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.records ADD CONSTRAINT records_submission_id_fkey
  FOREIGN KEY (company_id, submission_id) REFERENCES review.submissions(company_id, submission_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.records ADD CONSTRAINT records_worker_id_fkey
  FOREIGN KEY (company_id, worker_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.records ADD CONSTRAINT records_submitted_by_fkey
  FOREIGN KEY (company_id, submitted_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.records ADD CONSTRAINT records_approved_by_fkey
  FOREIGN KEY (company_id, approved_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.correction_requests ADD CONSTRAINT correction_requests_requested_by_fkey
  FOREIGN KEY (company_id, requested_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.correction_requests ADD CONSTRAINT correction_requests_decided_by_fkey
  FOREIGN KEY (company_id, decided_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.correction_records ADD CONSTRAINT correction_records_approved_by_fkey
  FOREIGN KEY (company_id, approved_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.payroll_exports ADD CONSTRAINT payroll_exports_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.payroll_records ADD CONSTRAINT payroll_records_worker_id_fkey
  FOREIGN KEY (company_id, worker_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.correction_records ADD CONSTRAINT correction_records_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.inventory_mutations ADD CONSTRAINT inventory_mutations_stock_item_id_fkey
  FOREIGN KEY (company_id, stock_item_id) REFERENCES inventory.stock_items(company_id, stock_item_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.inventory_mutations ADD CONSTRAINT inventory_mutations_location_id_fkey
  FOREIGN KEY (company_id, location_id) REFERENCES inventory.stock_locations(company_id, location_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE financial.equipment_usage_records ADD CONSTRAINT equipment_usage_records_asset_id_fkey
  FOREIGN KEY (company_id, asset_id) REFERENCES inventory.assets(company_id, asset_id) ON DELETE RESTRICT;
