-- Operational database rules (Phase 3 specification section 3.12). Custom migration.
--
-- The use cases check every rule first; these triggers are the net under them, for direct SQL by any role,
-- the owner included. Every refusal is SQLSTATE 42501 with a fixed message and no row value.
CREATE FUNCTION operational.refuse_delete() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'operational rows are never removed: % refused on %.%', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
CREATE FUNCTION operational.refuse_update() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'rows of %.% are only ever added', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
-- The first argument names the columns that never change, the second those that are set only once. An
-- archived site is final (invariant 31): none of its columns changes again.
CREATE FUNCTION operational.enforce_columns() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  old_row constant jsonb := pg_catalog.to_jsonb(OLD);
  new_row constant jsonb := pg_catalog.to_jsonb(NEW);
  name text;
BEGIN
  IF TG_TABLE_NAME = 'sites' AND old_row ->> 'status' = 'archived' THEN
    RAISE EXCEPTION 'an archived site cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOREACH name IN ARRAY TG_ARGV[0]::text[] LOOP
    IF new_row -> name IS DISTINCT FROM old_row -> name THEN
      RAISE EXCEPTION 'column % of %.% cannot change', name, TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  FOREACH name IN ARRAY TG_ARGV[1]::text[] LOOP
    IF pg_catalog.jsonb_typeof(old_row -> name) <> 'null' AND new_row -> name IS DISTINCT FROM old_row -> name THEN
      RAISE EXCEPTION 'column % of %.% is set only once', name, TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION operational.refuse_delete() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION operational.refuse_update() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION operational.enforce_columns() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER clients_enforce_rules BEFORE UPDATE ON operational.clients
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,client_id,created_by,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER sites_enforce_rules BEFORE UPDATE ON operational.sites
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,site_id,client_id,created_by,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER site_contacts_enforce_rules BEFORE UPDATE ON operational.site_contacts
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,contact_id,site_id,created_by,created_at}', '{removed_at,removed_by}');
--> statement-breakpoint
CREATE TRIGGER worker_profiles_enforce_rules BEFORE UPDATE ON operational.worker_profiles
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,user_id,created_by,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER pm_profiles_enforce_rules BEFORE UPDATE ON operational.pm_profiles
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,user_id,created_by,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER worker_rates_no_update BEFORE UPDATE ON operational.worker_rates
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_update();
--> statement-breakpoint
CREATE TRIGGER clients_no_delete BEFORE DELETE ON operational.clients
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER clients_no_truncate BEFORE TRUNCATE ON operational.clients
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sites_no_delete BEFORE DELETE ON operational.sites
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sites_no_truncate BEFORE TRUNCATE ON operational.sites
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER site_contacts_no_delete BEFORE DELETE ON operational.site_contacts
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER site_contacts_no_truncate BEFORE TRUNCATE ON operational.site_contacts
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER worker_profiles_no_delete BEFORE DELETE ON operational.worker_profiles
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER worker_profiles_no_truncate BEFORE TRUNCATE ON operational.worker_profiles
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER pm_profiles_no_delete BEFORE DELETE ON operational.pm_profiles
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER pm_profiles_no_truncate BEFORE TRUNCATE ON operational.pm_profiles
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER worker_rates_no_delete BEFORE DELETE ON operational.worker_rates
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER worker_rates_no_truncate BEFORE TRUNCATE ON operational.worker_rates
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
