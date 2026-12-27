-- Phase 3 specification sections 3.3, 3.10 and 3.12: the keys, grants and rules of
-- operational.previous_addresses. Custom migration.
ALTER TABLE operational.previous_addresses ADD CONSTRAINT previous_addresses_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE operational.previous_addresses ADD CONSTRAINT previous_addresses_replaced_by_fkey
  FOREIGN KEY (company_id, replaced_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
REVOKE ALL ON operational.previous_addresses FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON operational.previous_addresses TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, address_id, client_id, site_id, billing_address, address_street, address_city,
    address_postcode, address_country, replaced_by)
  ON operational.previous_addresses TO ledger_app;
--> statement-breakpoint
CREATE TRIGGER previous_addresses_no_update BEFORE UPDATE ON operational.previous_addresses
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_update();
--> statement-breakpoint
CREATE TRIGGER previous_addresses_no_delete BEFORE DELETE ON operational.previous_addresses
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER previous_addresses_no_truncate BEFORE TRUNCATE ON operational.previous_addresses
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
