-- Phase 6a specification sections 3.5 and 5.3. Custom migration. The use cases check every rule first; these
-- triggers are the net under them, for direct SQL by any role, the owner included.
-- A request starts open with no stamp, from an account of its client.
CREATE FUNCTION portal.guard_new_request() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'open' OR NEW.acknowledged_by IS NOT NULL OR NEW.started_by IS NOT NULL
      OR NEW.resulting_job_id IS NOT NULL THEN
    RAISE EXCEPTION 'a request starts open and untouched'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_requests_starts_open';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM portal.accounts AS a
     WHERE a.company_id = NEW.company_id AND a.account_id = NEW.account_id AND a.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'a request is made by an account of its client'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_requests_account_client';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The content never changes and no set stamp changes; text may only become exactly '[erased]' (section 3.6).
CREATE FUNCTION portal.guard_request() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  old_row constant jsonb := pg_catalog.to_jsonb(OLD);
  new_row constant jsonb := pg_catalog.to_jsonb(NEW);
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['company_id', 'request_id', 'request_key', 'client_id', 'account_id', 'type',
      'site_id', 'job_id', 'submitted_at'] LOOP
    IF new_row -> name IS DISTINCT FROM old_row -> name THEN
      RAISE EXCEPTION 'column % of a request cannot change', name
        USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_frozen';
    END IF;
  END LOOP;
  FOREACH name IN ARRAY ARRAY['subject', 'details', 'resolution_note', 'decline_reason'] LOOP
    IF pg_catalog.jsonb_typeof(old_row -> name) <> 'null' AND new_row -> name IS DISTINCT FROM old_row -> name
        AND new_row ->> name IS DISTINCT FROM '[erased]' THEN
      RAISE EXCEPTION 'text % of a request cannot change', name
        USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_frozen';
    END IF;
  END LOOP;
  FOREACH name IN ARRAY ARRAY['acknowledged_by', 'acknowledged_at', 'started_by', 'started_at', 'resolved_by',
      'resolved_at', 'declined_by', 'declined_at', 'closed_by', 'closed_at', 'resulting_job_id', 'linked_by',
      'linked_at'] LOOP
    IF pg_catalog.jsonb_typeof(old_row -> name) <> 'null' AND new_row -> name IS DISTINCT FROM old_row -> name THEN
      RAISE EXCEPTION 'column % of a request is set only once', name
        USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_once';
    END IF;
  END LOOP;
  IF NEW.status <> OLD.status AND NOT (
    (OLD.status = 'open' AND NEW.status IN ('acknowledged', 'declined'))
    OR (OLD.status = 'acknowledged' AND NEW.status IN ('in_progress', 'resolved', 'declined'))
    OR (OLD.status = 'in_progress' AND NEW.status IN ('resolved', 'declined'))
    OR (OLD.status = 'resolved' AND NEW.status = 'closed')
  ) THEN
    RAISE EXCEPTION 'a request cannot move from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_requests_status_transition';
  END IF;
  IF NEW.resulting_job_id IS NOT NULL AND OLD.resulting_job_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM operational.jobs AS j
     WHERE j.company_id = NEW.company_id AND j.job_id = NEW.resulting_job_id AND j.client_id = NEW.client_id
       AND (NEW.site_id IS NULL OR j.site_id = NEW.site_id)
  ) THEN
    RAISE EXCEPTION 'the linked job is of the request''s client and site'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_requests_linked_job';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_new_request() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_request() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER client_requests_b_new BEFORE INSERT ON portal.client_requests
  FOR EACH ROW EXECUTE FUNCTION portal.guard_new_request();
--> statement-breakpoint
CREATE TRIGGER client_requests_b_columns BEFORE UPDATE ON portal.client_requests
  FOR EACH ROW EXECUTE FUNCTION portal.guard_request();
--> statement-breakpoint
CREATE TRIGGER client_requests_no_delete BEFORE DELETE ON portal.client_requests
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER client_requests_no_truncate BEFORE TRUNCATE ON portal.client_requests
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
