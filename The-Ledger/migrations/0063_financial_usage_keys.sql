-- Phase 5 specification section 3.7, part 5.2. Custom migration: the two keys from Inventory.
-- A movement of usage and a row of an asset's history name an approved record of the same company.
-- Both are written by the event of that record, so no row can be without one.
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_source_mutation_id_fkey
  FOREIGN KEY (company_id, source_mutation_id) REFERENCES financial.inventory_mutations(company_id, record_id)
  ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.asset_usage ADD CONSTRAINT asset_usage_equipment_record_id_fkey
  FOREIGN KEY (company_id, equipment_record_id) REFERENCES financial.equipment_usage_records(company_id, record_id)
  ON DELETE RESTRICT;
