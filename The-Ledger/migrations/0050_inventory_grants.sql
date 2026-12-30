-- Inventory grants of part 4a.1 (Phase 4a specification section 3.9). Custom migration. Column by column.
-- No role gets DELETE or TRUNCATE; ledger_runtime gets nothing; ledger_worker (the usage subscriber,
-- section 4.7) gets no cost and no request table. The roles were checked by 0004_tenant_grants.
REVOKE ALL ON SCHEMA inventory FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA inventory FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA inventory TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT SELECT ON inventory.stock_items, inventory.stock_item_costs, inventory.stock_locations,
  inventory.stock_levels, inventory.stock_movements, inventory.stock_movement_costs,
  inventory.write_off_requests
  TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, stock_item_id, name, sku, category, description, unit, reorder_threshold, created_by)
  ON inventory.stock_items TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (name, sku, category, description, reorder_threshold, status, discontinued_at, discontinued_by,
    updated_at)
  ON inventory.stock_items TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, cost_id, stock_item_id, unit_cost, currency, set_by)
  ON inventory.stock_item_costs TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, location_id, location_type, name, site_id, holder_worker_id, is_default, created_by)
  ON inventory.stock_locations TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (name, holder_worker_id, is_default, status, updated_at)
  ON inventory.stock_locations TO ledger_app;
--> statement-breakpoint
-- Through the trigger of stock_movements only: stock_levels_from_movements_only refuses the rest.
GRANT INSERT (company_id, stock_item_id, location_id, quantity_available, updated_at)
  ON inventory.stock_levels TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT UPDATE (quantity_available, updated_at)
  ON inventory.stock_levels TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT INSERT (company_id, movement_id, kind, stock_item_id, location_id, quantity, transfer_id, note,
    recorded_by, write_off_request_id, requested_by)
  ON inventory.stock_movements TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, movement_id, unit_cost, currency)
  ON inventory.stock_movement_costs TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, request_id, stock_item_id, location_id, quantity, reason, requested_by)
  ON inventory.write_off_requests TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, decided_by, decided_at, decision_note)
  ON inventory.write_off_requests TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON inventory.stock_items, inventory.stock_levels, inventory.stock_movements TO ledger_worker;
--> statement-breakpoint
GRANT INSERT (company_id, movement_id, kind, stock_item_id, location_id, quantity, job_id, worker_id,
    submission_id, source_mutation_id)
  ON inventory.stock_movements TO ledger_worker;
