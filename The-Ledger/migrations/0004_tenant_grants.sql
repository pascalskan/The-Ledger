-- Tenant grants (Phase 1 specification section 3.5). Custom migration.
--
-- Fails with a clear message when the owner action has not been done, as the Phase 0 grant
-- migration does. Then it removes PUBLIC's access and grants each runtime role exactly what
-- it needs, column by column. ledger_app is a member of ledger_runtime, so it also holds what
-- ledger_runtime is granted; ledger_worker holds that and nothing else.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ledger_runtime') THEN
    RAISE EXCEPTION 'Role ledger_runtime does not exist: run the owner action in the Phase 0 specification, section 3.5, first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ledger_app') THEN
    RAISE EXCEPTION 'Role ledger_app does not exist: run the owner action in the Phase 0 specification, section 3.5, first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ledger_worker') THEN
    RAISE EXCEPTION 'Role ledger_worker does not exist: run the owner action in the Phase 0 specification, section 3.5, first';
  END IF;
  IF NOT pg_has_role('ledger_app', 'ledger_runtime', 'MEMBER') THEN
    RAISE EXCEPTION 'Role ledger_app must be a member of ledger_runtime (Phase 0 specification, section 3.5)';
  END IF;
  IF NOT pg_has_role('ledger_worker', 'ledger_runtime', 'MEMBER') THEN
    RAISE EXCEPTION 'Role ledger_worker must be a member of ledger_runtime (Phase 0 specification, section 3.5)';
  END IF;
  IF pg_has_role('ledger_app', 'ledger_worker', 'MEMBER') OR pg_has_role('ledger_worker', 'ledger_app', 'MEMBER') THEN
    RAISE EXCEPTION 'Roles ledger_app and ledger_worker must not be members of each other (Phase 0 specification, section 3.5)';
  END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON SCHEMA tenant FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA tenant FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA tenant FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA tenant TO ledger_runtime;
--> statement-breakpoint
GRANT SELECT ON tenant.plans, tenant.companies, tenant.subscriptions TO ledger_runtime;
--> statement-breakpoint
-- the worker side sees only what getTenantContext returns; contact details and address are the API's
GRANT SELECT (company_id, legal_name, default_currency) ON tenant.configurations TO ledger_runtime;
--> statement-breakpoint
GRANT SELECT ON tenant.configurations TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, name, is_demo) ON tenant.companies TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, lifecycle_version, status_changed_at, terminated_at) ON tenant.companies TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, plan_id) ON tenant.subscriptions TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (plan_id, updated_at) ON tenant.subscriptions TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, legal_name, address, contact_email, contact_phone, website, default_currency)
  ON tenant.configurations TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (legal_name, address, contact_email, contact_phone, website, updated_by, updated_at)
  ON tenant.configurations TO ledger_app;
