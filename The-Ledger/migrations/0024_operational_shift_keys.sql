-- Phase 3 specification sections 3.1 and 3.12, part 3.3. Custom migration: every company_id names a
-- company that exists, and every person is a user of the same company. A shift's and a held record's
-- worker_id is covered by the key to the assignment, in 0023.
ALTER TABLE operational.shift_keys ADD CONSTRAINT shift_keys_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.shifts ADD CONSTRAINT shifts_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.held_shifts ADD CONSTRAINT held_shifts_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.shifts ADD CONSTRAINT shifts_recorded_by_fkey
  FOREIGN KEY (company_id, recorded_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.shifts ADD CONSTRAINT shifts_pm_closed_by_fkey
  FOREIGN KEY (company_id, pm_closed_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.held_shifts ADD CONSTRAINT held_shifts_recorded_by_fkey
  FOREIGN KEY (company_id, recorded_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.held_shifts ADD CONSTRAINT held_shifts_decided_by_fkey
  FOREIGN KEY (company_id, decided_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
