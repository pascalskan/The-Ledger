-- Phase 4a specification section 3.11, part 4a.3. Custom migration: the keys out of the schema.
-- A report's line names a stock item or a piece of equipment of the same company. No row can break
-- them: every line was refused until this part, which gives the catalogue its answers.
ALTER TABLE review.report_stock_lines ADD CONSTRAINT report_stock_lines_stock_item_id_fkey
  FOREIGN KEY (company_id, stock_item_id) REFERENCES inventory.stock_items(company_id, stock_item_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.report_equipment_lines ADD CONSTRAINT report_equipment_lines_asset_id_fkey
  FOREIGN KEY (company_id, asset_id) REFERENCES inventory.assets(company_id, asset_id) ON DELETE RESTRICT;
