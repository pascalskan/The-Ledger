-- Financial grants of part 5.1 (Phase 5 specification section 3.8). Custom migration. Column by column.
-- ledger_worker and ledger_runtime get nothing: this phase has no subscriber. No role gets DELETE or
-- TRUNCATE. The roles were checked by 0004_tenant_grants.
REVOKE ALL ON SCHEMA financial FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA financial FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA financial TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON financial.records,
  financial.timesheet_entries,
  financial.expense_entries,
  financial.inventory_mutations,
  financial.equipment_usage_records,
  financial.invoice_line_items,
  financial.correction_requests,
  financial.correction_records,
  financial.payroll_exports,
  financial.payroll_records,
  financial.payroll_record_entries
  TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id, amount, currency,
    approved_by, approved_at)
  ON financial.records TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, record_id, shift_id, started_at, ended_at, work_date, break_minutes, worked_seconds,
    billable_seconds, rate, rate_source, classification, pm_closed, billable_adjustment_reason)
  ON financial.timesheet_entries TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, record_id, category, date_incurred, description, billable_to_client, receipt_file_id,
    receipt_override_reason, direct_reason)
  ON financial.expense_entries TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, record_id, stock_item_id, quantity, unit, location_id, unit_cost)
  ON financial.inventory_mutations TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, record_id, asset_id, duration_minutes, cost_model, cost_rate)
  ON financial.equipment_usage_records TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, record_id, source_record_id, description)
  ON financial.invoice_line_items TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, request_id, record_id, kind, reason, new_quantity, new_worked_seconds, new_unit_value,
    new_amount, new_category, new_date_incurred, new_description, base_sequence, requested_by)
  ON financial.correction_requests TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, correction_id, request_id, record_id, sequence, kind, job_id, currency, previous_amount,
    corrected_amount, corrected_quantity, corrected_unit_value, corrected_worked_seconds, corrected_category,
    corrected_date_incurred, corrected_description, approved_by, approved_at)
  ON financial.correction_records TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, export_id, period_start, period_end, created_by)
  ON financial.payroll_exports TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, payroll_record_id, export_id, worker_id, classification, worked_seconds, billable_seconds,
    gross_value, entry_count)
  ON financial.payroll_records TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, record_id, payroll_record_id, worked_seconds, billable_seconds, gross_value,
    correction_sequence)
  ON financial.payroll_record_entries TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status) ON financial.records TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, decided_by, decided_at, decision_note) ON financial.correction_requests TO ledger_app;
