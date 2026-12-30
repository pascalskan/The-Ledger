-- Phase 4a specification sections 3.1 and 3.10, part 4a.1. Custom migration: the keys out of the schema.
-- Every company_id names a company that exists, every person is a user of the same company, and a site
-- or job named is that company's. submission_id has no key, and source_mutation_id none yet (3.10).
ALTER TABLE inventory.stock_items ADD CONSTRAINT stock_items_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_item_costs ADD CONSTRAINT stock_item_costs_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_locations ADD CONSTRAINT stock_locations_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_levels ADD CONSTRAINT stock_levels_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_movement_costs ADD CONSTRAINT stock_movement_costs_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.write_off_requests ADD CONSTRAINT write_off_requests_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_items ADD CONSTRAINT stock_items_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_items ADD CONSTRAINT stock_items_discontinued_by_fkey
  FOREIGN KEY (company_id, discontinued_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_item_costs ADD CONSTRAINT stock_item_costs_set_by_fkey
  FOREIGN KEY (company_id, set_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_locations ADD CONSTRAINT stock_locations_holder_worker_id_fkey
  FOREIGN KEY (company_id, holder_worker_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_locations ADD CONSTRAINT stock_locations_created_by_fkey
  FOREIGN KEY (company_id, created_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_worker_id_fkey
  FOREIGN KEY (company_id, worker_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_recorded_by_fkey
  FOREIGN KEY (company_id, recorded_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_requested_by_fkey
  FOREIGN KEY (company_id, requested_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.write_off_requests ADD CONSTRAINT write_off_requests_requested_by_fkey
  FOREIGN KEY (company_id, requested_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.write_off_requests ADD CONSTRAINT write_off_requests_decided_by_fkey
  FOREIGN KEY (company_id, decided_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_locations ADD CONSTRAINT stock_locations_site_id_fkey
  FOREIGN KEY (company_id, site_id) REFERENCES operational.sites(company_id, site_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_job_id_fkey
  FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT;
