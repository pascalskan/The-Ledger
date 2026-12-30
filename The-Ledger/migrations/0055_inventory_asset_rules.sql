-- Inventory database rules of part 4a.2 (Phase 4a specification section 3.10). Custom migration.
-- The use cases check every rule first; these triggers are the net under them. Every refusal is SQLSTATE
-- 42501 with the trigger's name, a fixed message and no row value. No function asks anyone's role (D-43).
-- inventory.refuse_delete and inventory.refuse_update are 0051's.
CREATE FUNCTION inventory.enforce_asset_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status = 'retired' THEN
    RAISE EXCEPTION 'a retired asset never changes'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_assignment_insert() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM inventory.assets AS a
       WHERE a.company_id = NEW.company_id AND a.asset_id = NEW.asset_id
         AND a.status IN ('available', 'assigned')
    ) THEN
    RAISE EXCEPTION 'only an available or assigned asset is assigned'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_assignment_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{ended_at,ended_by,end_reason}';
BEGIN
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'an assignment that has ended never changes'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'this part of an assignment that has ended cannot change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_maintenance_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{completed_at,completed_by,completion_notes}';
BEGIN
  IF OLD.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a completed maintenance record never changes'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'this part of a completed maintenance record cannot change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_status_pairing() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  -- The rows as they are at commit, not as the change that queued this check left them.
  IF EXISTS (
      SELECT 1 FROM inventory.assets AS a
       WHERE a.company_id = NEW.company_id AND a.asset_id = NEW.asset_id
         AND ((a.status = 'assigned') <> EXISTS (
                SELECT 1 FROM inventory.asset_assignments AS g
                 WHERE g.company_id = a.company_id AND g.asset_id = a.asset_id AND g.ended_at IS NULL)
           OR (a.status = 'maintenance') <> EXISTS (
                SELECT 1 FROM inventory.asset_maintenance AS m
                 WHERE m.company_id = a.company_id AND m.asset_id = a.asset_id AND m.completed_at IS NULL))
    ) THEN
    RAISE EXCEPTION 'the status of an asset matches its open rows'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_rate_present() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM inventory.asset_rates AS r
       WHERE r.company_id = NEW.company_id AND r.asset_id = NEW.asset_id
    ) THEN
    RAISE EXCEPTION 'an asset needs its rate'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_asset_request_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{status,decided_by,decided_at,decision_note,rate_id,purchase_cost_id,asset_id}';
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'a decided request cannot change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable
     OR (OLD.kind <> 'new_asset' AND NEW.asset_id IS DISTINCT FROM OLD.asset_id) THEN
    RAISE EXCEPTION 'what was asked cannot change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_asset_request_paired() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.rate_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM inventory.asset_rates AS r
       WHERE r.company_id = NEW.company_id AND r.rate_id = NEW.rate_id AND r.asset_id = NEW.asset_id
         AND r.cost_model = NEW.cost_model AND r.cost_rate = NEW.cost_rate AND r.set_by = NEW.decided_by
    ) THEN
    RAISE EXCEPTION 'an approved request has the rate it asked'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF NEW.purchase_cost_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM inventory.asset_purchase_costs AS c
       WHERE c.company_id = NEW.company_id AND c.purchase_cost_id = NEW.purchase_cost_id
         AND c.asset_id = NEW.asset_id AND c.purchase_cost = NEW.purchase_cost AND c.set_by = NEW.decided_by
    ) THEN
    RAISE EXCEPTION 'an approved request has the purchase cost it asked'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_asset_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_assignment_insert() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_assignment_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_maintenance_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_status_pairing() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_rate_present() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_asset_request_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_asset_request_paired() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER assets_enforce_rules BEFORE UPDATE ON inventory.assets
  FOR EACH ROW EXECUTE FUNCTION inventory.enforce_asset_rules();
--> statement-breakpoint
CREATE TRIGGER asset_assignments_insert_rule BEFORE INSERT ON inventory.asset_assignments
  FOR EACH ROW EXECUTE FUNCTION inventory.enforce_assignment_insert();
--> statement-breakpoint
CREATE TRIGGER asset_assignments_enforce_rules BEFORE UPDATE ON inventory.asset_assignments
  FOR EACH ROW EXECUTE FUNCTION inventory.enforce_assignment_rules();
--> statement-breakpoint
CREATE TRIGGER asset_maintenance_enforce_rules BEFORE UPDATE ON inventory.asset_maintenance
  FOR EACH ROW EXECUTE FUNCTION inventory.enforce_maintenance_rules();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER assets_status_pairing AFTER INSERT OR UPDATE ON inventory.assets
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION inventory.enforce_status_pairing();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER assets_status_pairing AFTER INSERT OR UPDATE ON inventory.asset_assignments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION inventory.enforce_status_pairing();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER assets_status_pairing AFTER INSERT OR UPDATE ON inventory.asset_maintenance
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION inventory.enforce_status_pairing();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER assets_rate_present AFTER INSERT ON inventory.assets
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION inventory.enforce_rate_present();
--> statement-breakpoint
CREATE TRIGGER asset_requests_enforce_rules BEFORE UPDATE ON inventory.asset_requests
  FOR EACH ROW EXECUTE FUNCTION inventory.enforce_asset_request_rules();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER asset_request_paired AFTER INSERT OR UPDATE ON inventory.asset_requests
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'approved')
  EXECUTE FUNCTION inventory.enforce_asset_request_paired();
--> statement-breakpoint
CREATE TRIGGER asset_rates_no_update BEFORE UPDATE ON inventory.asset_rates
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_update();
--> statement-breakpoint
CREATE TRIGGER asset_purchase_costs_no_update BEFORE UPDATE ON inventory.asset_purchase_costs
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_update();
--> statement-breakpoint
CREATE TRIGGER asset_usage_no_update BEFORE UPDATE ON inventory.asset_usage
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_update();
--> statement-breakpoint
CREATE TRIGGER assets_no_delete BEFORE DELETE ON inventory.assets
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER assets_no_truncate BEFORE TRUNCATE ON inventory.assets
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_rates_no_delete BEFORE DELETE ON inventory.asset_rates
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_rates_no_truncate BEFORE TRUNCATE ON inventory.asset_rates
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_purchase_costs_no_delete BEFORE DELETE ON inventory.asset_purchase_costs
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_purchase_costs_no_truncate BEFORE TRUNCATE ON inventory.asset_purchase_costs
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_assignments_no_delete BEFORE DELETE ON inventory.asset_assignments
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_assignments_no_truncate BEFORE TRUNCATE ON inventory.asset_assignments
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_maintenance_no_delete BEFORE DELETE ON inventory.asset_maintenance
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_maintenance_no_truncate BEFORE TRUNCATE ON inventory.asset_maintenance
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_usage_no_delete BEFORE DELETE ON inventory.asset_usage
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_usage_no_truncate BEFORE TRUNCATE ON inventory.asset_usage
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_requests_no_delete BEFORE DELETE ON inventory.asset_requests
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER asset_requests_no_truncate BEFORE TRUNCATE ON inventory.asset_requests
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
