ALTER TABLE "operational"."clients" ADD COLUMN "switch_offs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "operational"."jobs" ADD CONSTRAINT "jobs_job_id_site_id_client_id_key" UNIQUE("company_id","job_id","site_id","client_id");--> statement-breakpoint
ALTER TABLE "operational"."clients" ADD CONSTRAINT "clients_switch_offs_check" CHECK (switch_offs >= 0);
--> statement-breakpoint
-- Phase 6a section 4.3: clients.switch_offs is raised here, in the statement that makes a client inactive, and
-- by nothing else, so it cannot be skipped, lowered or set, by any role. The function of 0026 gains the branch
-- for clients; the rest of it is as it was. CREATE OR REPLACE keeps its REVOKE.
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
  IF TG_TABLE_NAME = 'clients' THEN
    IF NEW.switch_offs IS DISTINCT FROM OLD.switch_offs THEN
      RAISE EXCEPTION 'only the database raises switch_offs'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.status = 'active' AND NEW.status = 'inactive' THEN
      NEW.switch_offs := OLD.switch_offs + 1;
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
