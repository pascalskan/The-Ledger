-- Inventory database rules of part 4a.1 (Phase 4a specification sections 3.8 and 3.10). Custom migration.
-- The use cases check every rule first; these triggers are the net under them, for direct SQL by any
-- role. Every refusal is SQLSTATE 42501 with the trigger's name, a fixed message and no row value. No function asks
-- anyone's role (D-43).
CREATE FUNCTION inventory.refuse_delete() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'rows of %.% are never deleted', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.refuse_update() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'rows of %.% never change', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
END $$;
--> statement-breakpoint
-- The one writer of a level (section 3.8). It is fired AFTER the insert: a BEFORE trigger also fires for
-- a row that ON CONFLICT DO NOTHING then skips, and a redelivered event would count twice.
CREATE FUNCTION inventory.apply_movement() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO inventory.stock_levels AS l (company_id, stock_item_id, location_id, quantity_available, updated_at)
    VALUES (NEW.company_id, NEW.stock_item_id, NEW.location_id, NEW.quantity, pg_catalog.clock_timestamp())
    ON CONFLICT (company_id, stock_item_id, location_id) DO UPDATE
      SET quantity_available = l.quantity_available + EXCLUDED.quantity_available,
          updated_at = pg_catalog.clock_timestamp();
  RETURN NULL;
END $$;
--> statement-breakpoint
-- A runtime role holds the grant the trigger above needs; this stops it being used directly, by any
-- role, the owner included.
CREATE FUNCTION inventory.levels_from_movements_only() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF pg_catalog.pg_trigger_depth() <= 1 THEN
    RAISE EXCEPTION 'a stock level changes only through a movement'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_item_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{name,sku,category,description,reorder_threshold,status,discontinued_at,discontinued_by,updated_at}';
BEGIN
  -- Every other column, the unit included: it is what every past quantity means.
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'this part of a stock item cannot change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'active' AND NEW.status = 'discontinued') THEN
    RAISE EXCEPTION 'a stock item is discontinued once'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_location_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{name,holder_worker_id,is_default,status,updated_at}';
BEGIN
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'the type and the site of a location cannot change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Asked at commit: a company that has a depot has one default. The unique index keeps it to one.
CREATE FUNCTION inventory.enforce_default_kept() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (
      SELECT 1 FROM inventory.stock_locations AS l
       WHERE l.company_id = NEW.company_id AND l.location_type = 'depot'
    ) AND NOT EXISTS (
      SELECT 1 FROM inventory.stock_locations AS l
       WHERE l.company_id = NEW.company_id AND l.is_default
    ) THEN
    RAISE EXCEPTION 'a company with a depot has a default depot'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_transfer_pair() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM inventory.stock_movements AS m
       WHERE m.company_id = NEW.company_id AND m.transfer_id = NEW.transfer_id
      HAVING pg_catalog.count(*) = 2
         AND pg_catalog.count(*) FILTER (WHERE m.kind = 'transfer_out') = 1
         AND pg_catalog.count(*) FILTER (WHERE m.kind = 'transfer_in') = 1
         AND pg_catalog.count(DISTINCT m.stock_item_id) = 1
         AND pg_catalog.count(DISTINCT m.location_id) = 2
         AND pg_catalog.sum(m.quantity) = 0
    ) THEN
    RAISE EXCEPTION 'a transfer is one movement out and one in, of one item, between two places'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- A cost is written only with its new receipt or write-off.
CREATE FUNCTION inventory.enforce_movement_cost_insert() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM inventory.stock_movements AS m
       WHERE m.company_id = NEW.company_id AND m.movement_id = NEW.movement_id
         AND m.kind IN ('replenishment', 'writeoff')
         AND m.created_xact = pg_catalog.pg_current_xact_id()
    ) THEN
    RAISE EXCEPTION 'a cost belongs to a new receipt or write-off'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_movement_cost_present() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM inventory.stock_movement_costs AS c
       WHERE c.company_id = NEW.company_id AND c.movement_id = NEW.movement_id
    ) THEN
    RAISE EXCEPTION 'a receipt or write-off needs its cost'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_item_cost_present() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM inventory.stock_item_costs AS c
       WHERE c.company_id = NEW.company_id AND c.stock_item_id = NEW.stock_item_id
    ) THEN
    RAISE EXCEPTION 'a stock item needs its unit cost'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_write_off_request_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{status,decided_by,decided_at,decision_note}';
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'a decided request cannot change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'what was asked cannot change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- An approved request and its write-off go together, recorded by whoever decided: both halves are asked
-- at commit.
CREATE FUNCTION inventory.enforce_request_has_movement() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM inventory.stock_movements AS m
       WHERE m.company_id = NEW.company_id AND m.write_off_request_id = NEW.request_id
         AND m.kind = 'writeoff' AND m.stock_item_id = NEW.stock_item_id
         AND m.location_id = NEW.location_id AND m.quantity = -NEW.quantity
         AND m.requested_by = NEW.requested_by
         AND m.recorded_by = NEW.decided_by
    ) THEN
    RAISE EXCEPTION 'an approved request has its write-off'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION inventory.enforce_movement_of_approved_request() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM inventory.write_off_requests AS r
       WHERE r.company_id = NEW.company_id AND r.request_id = NEW.write_off_request_id
         AND r.status = 'approved' AND r.stock_item_id = NEW.stock_item_id
         AND r.location_id = NEW.location_id AND r.quantity = -NEW.quantity
         AND r.requested_by = NEW.requested_by
         AND r.decided_by = NEW.recorded_by
    ) THEN
    RAISE EXCEPTION 'a write-off names an approved request of the same goods'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.refuse_delete() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.refuse_update() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.apply_movement() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.levels_from_movements_only() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_item_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_location_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_default_kept() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_transfer_pair() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_movement_cost_insert() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_movement_cost_present() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_item_cost_present() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_write_off_request_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_request_has_movement() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION inventory.enforce_movement_of_approved_request() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER stock_movements_apply AFTER INSERT ON inventory.stock_movements
  FOR EACH ROW EXECUTE FUNCTION inventory.apply_movement();
--> statement-breakpoint
CREATE TRIGGER stock_levels_from_movements_only BEFORE INSERT OR UPDATE ON inventory.stock_levels
  FOR EACH ROW EXECUTE FUNCTION inventory.levels_from_movements_only();
--> statement-breakpoint
CREATE TRIGGER stock_items_enforce_rules BEFORE UPDATE ON inventory.stock_items
  FOR EACH ROW EXECUTE FUNCTION inventory.enforce_item_rules();
--> statement-breakpoint
CREATE TRIGGER stock_locations_enforce_rules BEFORE UPDATE ON inventory.stock_locations
  FOR EACH ROW EXECUTE FUNCTION inventory.enforce_location_rules();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_locations_default_kept AFTER INSERT OR UPDATE ON inventory.stock_locations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory.enforce_default_kept();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_movements_transfer_pair AFTER INSERT ON inventory.stock_movements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.transfer_id IS NOT NULL)
  EXECUTE FUNCTION inventory.enforce_transfer_pair();
--> statement-breakpoint
CREATE TRIGGER stock_movement_costs_insert_rule BEFORE INSERT ON inventory.stock_movement_costs
  FOR EACH ROW EXECUTE FUNCTION inventory.enforce_movement_cost_insert();
--> statement-breakpoint
-- The WHEN matters: ledger_worker writes usage and cannot read the cost table.
CREATE CONSTRAINT TRIGGER stock_movements_cost_present AFTER INSERT ON inventory.stock_movements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('replenishment', 'writeoff'))
  EXECUTE FUNCTION inventory.enforce_movement_cost_present();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_items_cost_present AFTER INSERT ON inventory.stock_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory.enforce_item_cost_present();
--> statement-breakpoint
CREATE TRIGGER write_off_requests_enforce_rules BEFORE UPDATE ON inventory.write_off_requests
  FOR EACH ROW EXECUTE FUNCTION inventory.enforce_write_off_request_rules();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER write_off_movement_paired AFTER INSERT OR UPDATE ON inventory.write_off_requests
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'approved')
  EXECUTE FUNCTION inventory.enforce_request_has_movement();
--> statement-breakpoint
-- The WHEN matters here too: ledger_worker cannot read the request table.
CREATE CONSTRAINT TRIGGER write_off_movement_paired AFTER INSERT ON inventory.stock_movements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.write_off_request_id IS NOT NULL)
  EXECUTE FUNCTION inventory.enforce_movement_of_approved_request();
--> statement-breakpoint
CREATE TRIGGER stock_item_costs_no_update BEFORE UPDATE ON inventory.stock_item_costs
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_update();
--> statement-breakpoint
CREATE TRIGGER stock_movements_no_update BEFORE UPDATE ON inventory.stock_movements
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_update();
--> statement-breakpoint
CREATE TRIGGER stock_movement_costs_no_update BEFORE UPDATE ON inventory.stock_movement_costs
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_update();
--> statement-breakpoint
CREATE TRIGGER stock_items_no_delete BEFORE DELETE ON inventory.stock_items
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_items_no_truncate BEFORE TRUNCATE ON inventory.stock_items
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_item_costs_no_delete BEFORE DELETE ON inventory.stock_item_costs
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_item_costs_no_truncate BEFORE TRUNCATE ON inventory.stock_item_costs
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_locations_no_delete BEFORE DELETE ON inventory.stock_locations
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_locations_no_truncate BEFORE TRUNCATE ON inventory.stock_locations
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_levels_no_delete BEFORE DELETE ON inventory.stock_levels
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_levels_no_truncate BEFORE TRUNCATE ON inventory.stock_levels
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_movements_no_delete BEFORE DELETE ON inventory.stock_movements
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_movements_no_truncate BEFORE TRUNCATE ON inventory.stock_movements
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_movement_costs_no_delete BEFORE DELETE ON inventory.stock_movement_costs
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER stock_movement_costs_no_truncate BEFORE TRUNCATE ON inventory.stock_movement_costs
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER write_off_requests_no_delete BEFORE DELETE ON inventory.write_off_requests
  FOR EACH ROW EXECUTE FUNCTION inventory.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER write_off_requests_no_truncate BEFORE TRUNCATE ON inventory.write_off_requests
  FOR EACH STATEMENT EXECUTE FUNCTION inventory.refuse_delete();
