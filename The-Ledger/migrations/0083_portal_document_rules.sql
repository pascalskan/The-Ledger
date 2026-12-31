-- Phase 6a specification section 3.5. Custom migration. The use cases check every rule first; these
-- triggers are the net under them, for direct SQL by any role, the owner included.
CREATE FUNCTION portal.guard_new_share() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'active' OR NEW.created_xact <> pg_catalog.pg_current_xact_id() THEN
    RAISE EXCEPTION 'a share starts active, made by this transaction'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_shares_starts_active';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- A share is a copy: nothing changes but active to revoked, once; text may only become exactly
-- '[erased]' (section 3.6). The whole row is compared, so a column added later is frozen too.
CREATE FUNCTION portal.guard_share() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  free constant text[] := ARRAY['status', 'revoked_by', 'revoked_at', 'title', 'work_summary'];
  old_row constant jsonb := pg_catalog.to_jsonb(OLD);
  new_row constant jsonb := pg_catalog.to_jsonb(NEW);
  name text;
BEGIN
  IF new_row - free IS DISTINCT FROM old_row - free THEN
    RAISE EXCEPTION 'a share cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_frozen';
  END IF;
  FOREACH name IN ARRAY ARRAY['title', 'work_summary'] LOOP
    IF new_row -> name IS DISTINCT FROM old_row -> name
        AND (pg_catalog.jsonb_typeof(old_row -> name) = 'null' OR new_row ->> name IS DISTINCT FROM '[erased]') THEN
      RAISE EXCEPTION 'text % of a share cannot change', name
        USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_frozen';
    END IF;
  END LOOP;
  IF OLD.status = 'revoked' AND (NEW.status <> OLD.status OR NEW.revoked_by IS DISTINCT FROM OLD.revoked_by
      OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'a revoked share stays revoked'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_shares_revoked_final';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Lines are written with their share, in one transaction: a copy cannot grow.
CREATE FUNCTION portal.guard_new_share_line() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM portal.document_shares AS s
     WHERE s.company_id = NEW.company_id AND s.share_id = NEW.share_id AND s.kind = 'report_summary'
       AND s.created_xact = pg_catalog.pg_current_xact_id()
  ) THEN
    RAISE EXCEPTION 'a line belongs to a new summary share'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'share_observations_new_share';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION portal.guard_share_line() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF pg_catalog.to_jsonb(NEW) - 'description' IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'description'
      OR (NEW.description <> OLD.description AND NEW.description <> '[erased]') THEN
    RAISE EXCEPTION 'a shared line cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_frozen';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_new_share() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_share() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_new_share_line() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_share_line() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER document_shares_b_new BEFORE INSERT ON portal.document_shares
  FOR EACH ROW EXECUTE FUNCTION portal.guard_new_share();
--> statement-breakpoint
CREATE TRIGGER document_shares_b_columns BEFORE UPDATE ON portal.document_shares
  FOR EACH ROW EXECUTE FUNCTION portal.guard_share();
--> statement-breakpoint
CREATE TRIGGER share_observations_b_new BEFORE INSERT ON portal.share_observations
  FOR EACH ROW EXECUTE FUNCTION portal.guard_new_share_line();
--> statement-breakpoint
CREATE TRIGGER share_observations_b_columns BEFORE UPDATE ON portal.share_observations
  FOR EACH ROW EXECUTE FUNCTION portal.guard_share_line();
--> statement-breakpoint
CREATE TRIGGER document_shares_no_delete BEFORE DELETE ON portal.document_shares
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER document_shares_no_truncate BEFORE TRUNCATE ON portal.document_shares
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER share_observations_no_delete BEFORE DELETE ON portal.share_observations
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER share_observations_no_truncate BEFORE TRUNCATE ON portal.share_observations
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
