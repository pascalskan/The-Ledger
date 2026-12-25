-- Tenant database rules (Phase 1 specification section 3.6). Custom migration.
--
-- The use cases check every rule first and return the proper error; these triggers are the net
-- under them, for direct SQL by any role, the owner included. Every refusal is SQLSTATE 42501
-- with a fixed message and no row value. Where two triggers fire on one update, each only
-- refuses or passes the row on unchanged, so their order does not matter.

-- A company row changes only by a lifecycle transition. The list of allowed transitions is
-- also what refuses an unchanged status and any change to a terminated company.
CREATE FUNCTION tenant.enforce_company_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.name IS DISTINCT FROM OLD.name
     OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a company identifier, name, demo flag and creation time cannot be changed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (OLD.status = 'active' AND NEW.status IN ('suspended', 'terminated')
      OR OLD.status = 'suspended' AND NEW.status IN ('active', 'terminated')) IS NOT TRUE THEN
    RAISE EXCEPTION 'this company status change is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.lifecycle_version IS DISTINCT FROM OLD.lifecycle_version + 1 THEN
    RAISE EXCEPTION 'a status change must advance the lifecycle version by exactly one'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status_changed_at IS NULL OR NEW.status_changed_at IS NOT DISTINCT FROM OLD.status_changed_at THEN
    RAISE EXCEPTION 'a status change must record its time'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> 'terminated' AND NEW.terminated_at IS NOT NULL THEN
    RAISE EXCEPTION 'only a terminated company has a termination time'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The arguments name the columns that may change; every other column is compared.
CREATE FUNCTION tenant.refuse_immutable_change() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF (pg_catalog.to_jsonb(NEW) - TG_ARGV::text[]) IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - TG_ARGV::text[]) THEN
    RAISE EXCEPTION 'a column of %.% that cannot change was changed', TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Retention: a terminated company's subscription and a non-active company's configuration are
-- frozen. A suspended company's plan may still change. The read takes no lock: the use cases
-- lock the company row before they write, which is what orders them against a status change.
CREATE FUNCTION tenant.require_company_state() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  company_status text;
BEGIN
  SELECT c.status INTO company_status FROM tenant.companies AS c WHERE c.company_id = OLD.company_id;
  IF TG_TABLE_NAME = 'subscriptions' THEN
    IF company_status IS NULL OR company_status = 'terminated' THEN
      RAISE EXCEPTION 'the subscription of a terminated company cannot change'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF company_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'the configuration of a company that is not active cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION tenant.refuse_delete() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'tenant rows are never removed: % refused on %.%', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION tenant.enforce_company_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION tenant.refuse_immutable_change() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION tenant.require_company_state() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION tenant.refuse_delete() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER companies_enforce_rules BEFORE UPDATE ON tenant.companies
  FOR EACH ROW EXECUTE FUNCTION tenant.enforce_company_rules();
--> statement-breakpoint
CREATE TRIGGER subscriptions_immutable_columns BEFORE UPDATE ON tenant.subscriptions
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_immutable_change('plan_id', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER configurations_immutable_columns BEFORE UPDATE ON tenant.configurations
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_immutable_change(
    'legal_name', 'address', 'contact_email', 'contact_phone', 'website', 'updated_by', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER configurations_require_active_company BEFORE UPDATE ON tenant.configurations
  FOR EACH ROW EXECUTE FUNCTION tenant.require_company_state();
--> statement-breakpoint
CREATE TRIGGER subscriptions_require_live_company BEFORE UPDATE ON tenant.subscriptions
  FOR EACH ROW EXECUTE FUNCTION tenant.require_company_state();
--> statement-breakpoint
CREATE TRIGGER plans_no_delete BEFORE DELETE ON tenant.plans
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER plans_no_truncate BEFORE TRUNCATE ON tenant.plans
  FOR EACH STATEMENT EXECUTE FUNCTION tenant.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER companies_no_delete BEFORE DELETE ON tenant.companies
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER companies_no_truncate BEFORE TRUNCATE ON tenant.companies
  FOR EACH STATEMENT EXECUTE FUNCTION tenant.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER subscriptions_no_delete BEFORE DELETE ON tenant.subscriptions
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER subscriptions_no_truncate BEFORE TRUNCATE ON tenant.subscriptions
  FOR EACH STATEMENT EXECUTE FUNCTION tenant.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER configurations_no_delete BEFORE DELETE ON tenant.configurations
  FOR EACH ROW EXECUTE FUNCTION tenant.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER configurations_no_truncate BEFORE TRUNCATE ON tenant.configurations
  FOR EACH STATEMENT EXECUTE FUNCTION tenant.refuse_delete();
