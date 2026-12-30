-- Inventory grants of part 4a.2 (Phase 4a specification section 3.9). Custom migration. Column by column.
-- No role gets DELETE or TRUNCATE; ledger_runtime gets nothing; ledger_worker gets the usage history and
-- no other asset, cost or request table.
REVOKE ALL ON inventory.assets, inventory.asset_rates, inventory.asset_purchase_costs, inventory.asset_assignments, inventory.asset_maintenance, inventory.asset_usage, inventory.asset_requests FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON inventory.assets, inventory.asset_rates, inventory.asset_purchase_costs, inventory.asset_assignments, inventory.asset_maintenance, inventory.asset_usage, inventory.asset_requests
  TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, asset_id, name, asset_type, description, serial_number, purchase_date, location_id, created_by)
  ON inventory.assets TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (name, asset_type, description, serial_number, purchase_date, location_id, status, retired_at, retired_by,
    updated_at)
  ON inventory.assets TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, rate_id, asset_id, cost_model, cost_rate, currency, set_by)
  ON inventory.asset_rates TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, purchase_cost_id, asset_id, purchase_cost, currency, set_by)
  ON inventory.asset_purchase_costs TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, assignment_id, asset_id, target_type, job_id, worker_id, site_id, assigned_by)
  ON inventory.asset_assignments TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (ended_at, ended_by, end_reason)
  ON inventory.asset_assignments TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, maintenance_id, asset_id, started_by, ended_assignment_id, notes)
  ON inventory.asset_maintenance TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (completed_at, completed_by, completion_notes)
  ON inventory.asset_maintenance TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, request_id, kind, new_asset_id, asset_id, name, asset_type, description, serial_number,
    purchase_date, location_id, cost_model, cost_rate, purchase_cost, currency, against_rate_id,
    against_purchase_cost_id, requested_by)
  ON inventory.asset_requests TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, asset_id, rate_id, purchase_cost_id, decided_by, decided_at, decision_note)
  ON inventory.asset_requests TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON inventory.asset_usage TO ledger_worker;
--> statement-breakpoint
GRANT INSERT (company_id, equipment_record_id, asset_id, job_id, worker_id, submission_id, duration_minutes)
  ON inventory.asset_usage TO ledger_worker;
