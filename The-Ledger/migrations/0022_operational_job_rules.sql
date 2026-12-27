-- Operational database rules of part 3.2 (Phase 3 specification section 3.12). Custom migration. The use
-- cases check every rule first; these triggers are the net under them, for direct SQL by any role. Every
-- refusal is SQLSTATE 42501 with a fixed message and no row value.
-- One function serves every <table>_enforce_rules trigger, so the rules on a row's state join the one of
-- 0016, beside its rule for an archived site. CREATE OR REPLACE keeps its REVOKE.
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
CREATE TRIGGER jobs_enforce_rules BEFORE UPDATE ON operational.jobs
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,job_id,client_id,site_id,created_by,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER job_assignments_enforce_rules BEFORE UPDATE ON operational.job_assignments
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,assignment_id,job_id,worker_id,assigned_by,assigned_at}', '{removed_at,removed_by}');
--> statement-breakpoint
CREATE TRIGGER job_worker_rates_no_update BEFORE UPDATE ON operational.job_worker_rates
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_update();
--> statement-breakpoint
CREATE TRIGGER rate_requests_enforce_rules BEFORE UPDATE ON operational.rate_requests
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,request_id,kind,job_id,worker_id,amount,currency,note,requested_by,requested_at,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER cancellation_requests_enforce_rules BEFORE UPDATE ON operational.cancellation_requests
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,request_id,job_id,reason,requested_by,requested_at,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER jobs_no_delete BEFORE DELETE ON operational.jobs
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER jobs_no_truncate BEFORE TRUNCATE ON operational.jobs
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER job_assignments_no_delete BEFORE DELETE ON operational.job_assignments
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER job_assignments_no_truncate BEFORE TRUNCATE ON operational.job_assignments
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER job_worker_rates_no_delete BEFORE DELETE ON operational.job_worker_rates
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER job_worker_rates_no_truncate BEFORE TRUNCATE ON operational.job_worker_rates
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER rate_requests_no_delete BEFORE DELETE ON operational.rate_requests
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER rate_requests_no_truncate BEFORE TRUNCATE ON operational.rate_requests
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER cancellation_requests_no_delete BEFORE DELETE ON operational.cancellation_requests
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER cancellation_requests_no_truncate BEFORE TRUNCATE ON operational.cancellation_requests
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
