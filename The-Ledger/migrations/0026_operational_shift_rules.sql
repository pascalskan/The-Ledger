-- Operational database rules of part 3.3 (Phase 3 specification section 3.12). Custom migration. The use
-- cases check every rule first; these triggers are the net under them, for direct SQL by any role. Every
-- refusal is SQLSTATE 42501 with a fixed message and no row value.
-- The rules on a row's state join the function of 0022. CREATE OR REPLACE keeps its REVOKE.
CREATE OR REPLACE FUNCTION operational.enforce_columns() RETURNS trigger LANGUAGE plpgsql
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
  IF TG_TABLE_NAME = 'jobs' THEN
    IF old_row ->> 'status' IN ('closed', 'cancelled') THEN
      RAISE EXCEPTION 'a closed or cancelled job cannot change'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF new_row -> 'status' IS DISTINCT FROM old_row -> 'status'
      AND pg_catalog.concat(old_row ->> 'status', ' ', new_row ->> 'status') NOT IN (
        'draft scheduled', 'scheduled active', 'active pending_closure', 'pending_closure active',
        'pending_closure closed', 'draft cancelled', 'scheduled cancelled', 'active cancelled'
      ) THEN
      RAISE EXCEPTION 'this change of job status is not allowed'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF old_row ->> 'status' = 'active' AND new_row ->> 'status' = 'cancelled'
      AND new_row ->> 'cancellation_reason' IS NULL THEN
      RAISE EXCEPTION 'cancelling an active job needs a reason'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF TG_TABLE_NAME IN ('rate_requests', 'cancellation_requests') AND old_row ->> 'status' <> 'pending' THEN
    RAISE EXCEPTION 'a decided request cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_TABLE_NAME = 'shifts' AND old_row ->> 'status' = 'ended' THEN
    RAISE EXCEPTION 'an ended shift cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_TABLE_NAME = 'held_shifts' THEN
    IF old_row ->> 'status' <> 'held' THEN
      RAISE EXCEPTION 'decided hours cannot change'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- An accepted record is a shift, and a declined one is none.
    IF new_row ->> 'status' <> 'held' AND (new_row ->> 'status' = 'accepted') IS DISTINCT FROM EXISTS (
        SELECT 1 FROM operational.shifts AS s
         WHERE s.company_id = (old_row ->> 'company_id')::uuid AND s.shift_id = (old_row ->> 'shift_id')::uuid
      ) THEN
      RAISE EXCEPTION 'the decision does not agree with the shifts'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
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
-- A shift of a held record is that record, and takes its receipt time; without one, no shift is added
-- to a finished job.
CREATE FUNCTION operational.enforce_shift_insert() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  held_row operational.held_shifts%ROWTYPE;
BEGIN
  SELECT * INTO held_row FROM operational.held_shifts AS h
   WHERE h.company_id = NEW.company_id AND h.shift_id = NEW.shift_id;
  IF FOUND THEN
    IF held_row.status <> 'held'
      OR NEW.job_id IS DISTINCT FROM held_row.job_id
      OR NEW.worker_id IS DISTINCT FROM held_row.worker_id
      OR NEW.assignment_id IS DISTINCT FROM held_row.assignment_id
      OR NEW.started_at IS DISTINCT FROM held_row.started_at
      OR NEW.ended_at IS DISTINCT FROM held_row.ended_at
      OR NEW.break_minutes IS DISTINCT FROM held_row.break_minutes
      OR NEW.notes IS DISTINCT FROM held_row.notes
      OR NEW.recorded_by IS DISTINCT FROM held_row.recorded_by
      OR NEW.device_id IS DISTINCT FROM held_row.device_id
      OR NEW.offline_queued IS DISTINCT FROM held_row.offline_queued
      OR NEW.end_received_at IS DISTINCT FROM held_row.received_at
      -- Hours someone else typed are closed by them, for their reason; a worker's own by nobody.
      OR NEW.pm_closed_by IS DISTINCT FROM NULLIF(held_row.recorded_by, held_row.worker_id)
      OR NEW.pm_close_reason IS DISTINCT FROM held_row.entry_reason THEN
      RAISE EXCEPTION 'this shift does not agree with its held record'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    NEW.start_received_at := held_row.received_at;
  ELSIF EXISTS (
      SELECT 1 FROM operational.jobs AS j
       WHERE j.company_id = NEW.company_id AND j.job_id = NEW.job_id AND j.status IN ('closed', 'cancelled')
    ) THEN
    RAISE EXCEPTION 'no shift is added to a closed or cancelled job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The shift of held hours stays only if the same transaction accepts them: asked at commit.
CREATE FUNCTION operational.enforce_shift_accepted() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (
      SELECT 1 FROM operational.held_shifts AS h
       WHERE h.company_id = NEW.company_id AND h.shift_id = NEW.shift_id AND h.status <> 'accepted'
    ) THEN
    RAISE EXCEPTION 'these hours were not accepted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Hours are held for a finished job only, under an id that names no shift.
CREATE FUNCTION operational.enforce_held_insert() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM operational.jobs AS j
       WHERE j.company_id = NEW.company_id AND j.job_id = NEW.job_id AND j.status IN ('closed', 'cancelled')
    ) OR EXISTS (
      SELECT 1 FROM operational.shifts AS s WHERE s.company_id = NEW.company_id AND s.shift_id = NEW.shift_id
    ) THEN
    RAISE EXCEPTION 'these hours cannot be held'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION operational.enforce_shift_insert() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION operational.enforce_held_insert() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION operational.enforce_shift_accepted() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER shifts_enforce_insert BEFORE INSERT ON operational.shifts
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_shift_insert();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER shifts_enforce_accepted AFTER INSERT ON operational.shifts
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION operational.enforce_shift_accepted();
--> statement-breakpoint
CREATE TRIGGER held_shifts_enforce_insert BEFORE INSERT ON operational.held_shifts
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_held_insert();
--> statement-breakpoint
CREATE TRIGGER shifts_enforce_rules BEFORE UPDATE ON operational.shifts
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,shift_id,assignment_id,job_id,worker_id,started_at,start_received_at,recorded_by,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER held_shifts_enforce_rules BEFORE UPDATE ON operational.held_shifts
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,shift_id,assignment_id,job_id,worker_id,started_at,ended_at,break_minutes,notes,device_id,offline_queued,received_at,recorded_by,entry_reason,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER shift_keys_no_update BEFORE UPDATE ON operational.shift_keys
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_update();
--> statement-breakpoint
CREATE TRIGGER shift_keys_no_delete BEFORE DELETE ON operational.shift_keys
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER shift_keys_no_truncate BEFORE TRUNCATE ON operational.shift_keys
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER shifts_no_delete BEFORE DELETE ON operational.shifts
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER shifts_no_truncate BEFORE TRUNCATE ON operational.shifts
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER held_shifts_no_delete BEFORE DELETE ON operational.held_shifts
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER held_shifts_no_truncate BEFORE TRUNCATE ON operational.held_shifts
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
