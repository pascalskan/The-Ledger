-- Phase 3 specification sections 3.10, 3.12 and 3.14 (D-41): the keys, grants and rules of
-- operational.limit_lifts. Custom migration.
ALTER TABLE operational.limit_lifts ADD CONSTRAINT limit_lifts_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.limit_lifts ADD CONSTRAINT limit_lifts_user_id_fkey
  FOREIGN KEY (company_id, user_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.limit_lifts ADD CONSTRAINT limit_lifts_lifted_by_fkey
  FOREIGN KEY (company_id, lifted_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
REVOKE ALL ON operational.limit_lifts FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON operational.limit_lifts TO ledger_app;
--> statement-breakpoint
-- lifted_at is the column's default: nothing that writes a lift chooses its time.
GRANT INSERT (company_id, lift_id, user_id, lifted_by) ON operational.limit_lifts TO ledger_app;
--> statement-breakpoint
CREATE TRIGGER limit_lifts_no_update BEFORE UPDATE ON operational.limit_lifts
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_update();
--> statement-breakpoint
CREATE TRIGGER limit_lifts_no_delete BEFORE DELETE ON operational.limit_lifts
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER limit_lifts_no_truncate BEFORE TRUNCATE ON operational.limit_lifts
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
