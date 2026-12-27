-- Operational grants (Phase 3 specification section 3.10). Custom migration.
--
-- ledger_app only, column by column. ledger_worker and ledger_runtime get nothing in this schema: the phase
-- has no subscriber. No role gets DELETE or TRUNCATE. The roles were checked by 0004_tenant_grants.
REVOKE ALL ON SCHEMA operational FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA operational FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA operational TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON operational.clients, operational.sites, operational.site_contacts, operational.worker_profiles,
  operational.pm_profiles, operational.worker_rates TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, client_id, name, email, phone, billing_address, payment_terms_days, created_by)
  ON operational.clients TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (name, status, email, phone, billing_address, payment_terms_days, updated_at)
  ON operational.clients TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, site_id, client_id, name, address_street, address_city, address_postcode, address_country,
    site_type, assigned_pm_id, access_notes, latitude, longitude, created_by)
  ON operational.sites TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (name, address_street, address_city, address_postcode, address_country, site_type, status, assigned_pm_id,
    access_notes, latitude, longitude, archived_at, archived_by, updated_at)
  ON operational.sites TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, contact_id, site_id, kind, name, role, phone, email, created_by)
  ON operational.site_contacts TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (kind, name, role, phone, email, removed_at, removed_by, updated_at)
  ON operational.site_contacts TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, user_id, classification, profile_label, created_by)
  ON operational.worker_profiles TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (classification, profile_label, updated_at)
  ON operational.worker_profiles TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, user_id, profile_label, created_by)
  ON operational.pm_profiles TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (profile_label, updated_at)
  ON operational.pm_profiles TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, rate_id, worker_id, rate, rate_currency, set_by)
  ON operational.worker_rates TO ledger_app;
