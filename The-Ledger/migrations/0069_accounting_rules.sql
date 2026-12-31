-- Phase 6 specification section 3.3. Custom migration. The use cases check every rule first; these triggers
-- are the net under them, for direct SQL by any role. Every refusal is SQLSTATE 42501 with the trigger's
-- name, a fixed message and no row value. They ask the database role only, never a person's (D-43). Within
-- one unit the write order is: the attempt's outcome, late_outcome or settled_as; then held_*, with status
-- and needs_check in the same statement; then provider, in a statement of its own.
CREATE FUNCTION accounting.is_test_database(name text) RETURNS boolean LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog
  AS $$ SELECT pg_catalog.right(name, 5) = '_test' $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION accounting.is_test_database(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION accounting.is_test_database(text) TO ledger_app, ledger_worker;
--> statement-breakpoint
CREATE FUNCTION accounting.refuse_simulated() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.provider = 'simulated' AND NOT accounting.is_test_database(pg_catalog.current_database()::text) THEN
    RAISE EXCEPTION 'the simulated provider exists on test databases only'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION accounting.enforce_attempt_frozen() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.attempt_id, NEW.company_id, NEW.sync_id, NEW.attempt_no, NEW.provider, NEW.reference, NEW.operation,
      NEW.send_key, NEW.amount, NEW.currency, NEW.entry_date, NEW.category, NEW.job_id, NEW.sequence,
      NEW.correction_id, NEW.follows_correction, NEW.simulated, NEW.request_id, NEW.requested_by,
      NEW.created_at, NEW.prior)
    IS DISTINCT FROM
     (OLD.attempt_id, OLD.company_id, OLD.sync_id, OLD.attempt_no, OLD.provider, OLD.reference, OLD.operation,
      OLD.send_key, OLD.amount, OLD.currency, OLD.entry_date, OLD.category, OLD.job_id, OLD.sequence,
      OLD.correction_id, OLD.follows_correction, OLD.simulated, OLD.request_id, OLD.requested_by,
      OLD.created_at, OLD.prior)
    OR ((OLD.called_at IS NOT NULL OR OLD.outcome IS NOT NULL) AND NEW.called_at IS DISTINCT FROM OLD.called_at)
    OR (OLD.outcome IS NOT NULL AND (NEW.outcome, NEW.error_code, NEW.external_id, NEW.finished_at)
      IS DISTINCT FROM (OLD.outcome, OLD.error_code, OLD.external_id, OLD.finished_at))
    OR (OLD.late_outcome IS NOT NULL AND (NEW.late_outcome, NEW.late_external_id, NEW.late_at)
      IS DISTINCT FROM (OLD.late_outcome, OLD.late_external_id, OLD.late_at))
    OR (OLD.settled_as IS NOT NULL AND (NEW.settled_as, NEW.settled_by, NEW.settled_at)
      IS DISTINCT FROM (OLD.settled_as, OLD.settled_by, OLD.settled_at)) THEN
    RAISE EXCEPTION 'what an attempt sent and was answered is written once'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION accounting.enforce_record_fixed() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.record_id IS DISTINCT FROM OLD.record_id OR NEW.reference IS DISTINCT FROM OLD.reference THEN
    RAISE EXCEPTION 'a row keeps its record and reference'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  -- A late answer's flag is a person's to clear.
  IF current_user = 'ledger_worker' AND OLD.needs_check AND NOT NEW.needs_check THEN
    RAISE EXCEPTION 'only a person clears the flag of a late answer'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF NEW.provider IS DISTINCT FROM OLD.provider AND (
    -- Any unsettled send of the row, or one called and not yet answered, whichever attempt the row names.
    EXISTS (
      SELECT 1 FROM accounting.sync_attempts AS a
       WHERE a.company_id = OLD.company_id AND a.sync_id = OLD.sync_id
         AND ((a.outcome = 'unknown' AND a.settled_as IS NULL AND a.late_outcome IS NULL)
           OR (a.called_at IS NOT NULL AND a.outcome IS NULL)))
    OR NOT (
      -- The row as it was and as it will be: clearing a flag in the same statement frees nothing.
      (OLD.held_state = 'nothing' AND NEW.held_state = 'nothing'
        AND OLD.status <> 'syncing' AND NEW.status <> 'syncing'
        AND NOT OLD.needs_check AND NOT NEW.needs_check)
      -- A person's answer `attempt` or `unchanged` puts the row back on that attempt's provider, which is
      -- that of a send that arrived or may have.
      OR (current_user <> 'ledger_worker' AND OLD.status <> 'syncing' AND NEW.status <> 'syncing'
        AND EXISTS (
          SELECT 1 FROM accounting.sync_attempts AS a
           WHERE a.company_id = NEW.company_id AND a.sync_id = NEW.sync_id AND a.provider = NEW.provider
             AND (a.outcome IN ('accepted','unknown') OR a.late_outcome = 'accepted')))
    )
  ) THEN
    RAISE EXCEPTION 'a row the other books hold, or may hold, stays with its provider'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION accounting.enforce_held_evidence() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.held_state <> 'nothing' OR NEW.external_id IS NOT NULL OR NEW.confirmed_how IS NOT NULL
      OR NEW.confirmed_by IS NOT NULL OR NEW.confirmed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new row holds nothing'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.held_state, NEW.held_amount, NEW.held_entry_date, NEW.held_category, NEW.held_sequence,
      NEW.held_attempt_id, NEW.external_id, NEW.confirmed_how, NEW.confirmed_by, NEW.confirmed_at)
    IS NOT DISTINCT FROM
     (OLD.held_state, OLD.held_amount, OLD.held_entry_date, OLD.held_category, OLD.held_sequence,
      OLD.held_attempt_id, OLD.external_id, OLD.confirmed_how, OLD.confirmed_by, OLD.confirmed_at) THEN
    RETURN NEW;
  END IF;
  -- (a) The accepted attempt the row has in hand, which no person has settled, with its values. An accepted update
  -- or void without an id keeps the row's; a create without one leaves none.
  -- A new time of confirmation alone proves nothing new.
  IF NEW.confirmed_how = 'provider'
    AND (NEW.held_state, NEW.held_amount, NEW.held_entry_date, NEW.held_category, NEW.held_sequence,
         NEW.held_attempt_id, NEW.external_id, NEW.confirmed_how)
      IS DISTINCT FROM
        (OLD.held_state, OLD.held_amount, OLD.held_entry_date, OLD.held_category, OLD.held_sequence,
         OLD.held_attempt_id, OLD.external_id, OLD.confirmed_how)
    AND OLD.status IN ('syncing','needs_attention') AND NEW.held_attempt_id = OLD.attempt_id
    AND EXISTS (
      SELECT 1 FROM accounting.sync_attempts AS a
       WHERE a.company_id = NEW.company_id AND a.sync_id = NEW.sync_id AND a.attempt_id = NEW.held_attempt_id
         AND a.settled_as IS NULL AND (a.outcome = 'accepted' OR a.late_outcome = 'accepted')
         -- Nothing has changed what is held since the claim: status and attempt_id alone prove no such thing.
         AND OLD.held_state = a.prior ->> 'held_state'
         AND OLD.held_amount IS NOT DISTINCT FROM (a.prior ->> 'held_amount')::numeric
         AND OLD.held_entry_date IS NOT DISTINCT FROM (a.prior ->> 'held_entry_date')::date
         AND OLD.held_category IS NOT DISTINCT FROM a.prior ->> 'held_category'
         AND OLD.held_sequence IS NOT DISTINCT FROM (a.prior ->> 'held_sequence')::integer
         AND OLD.held_attempt_id IS NOT DISTINCT FROM (a.prior ->> 'held_attempt_id')::uuid
         AND OLD.external_id IS NOT DISTINCT FROM a.prior ->> 'external_id'
         AND OLD.confirmed_how IS NOT DISTINCT FROM a.prior ->> 'confirmed_how'
         AND OLD.confirmed_by IS NOT DISTINCT FROM (a.prior ->> 'confirmed_by')::uuid
         AND OLD.confirmed_at IS NOT DISTINCT FROM (a.prior ->> 'confirmed_at')::timestamptz
         AND NEW.held_state = CASE a.operation WHEN 'void' THEN 'removed' ELSE 'present' END
         AND NEW.held_amount = CASE a.operation WHEN 'void' THEN 0 ELSE a.amount END
         AND NEW.held_entry_date = a.entry_date AND NEW.held_category = a.category
         AND NEW.held_sequence = a.sequence
         AND NEW.external_id IS NOT DISTINCT FROM coalesce(
           CASE WHEN a.outcome = 'accepted' THEN a.external_id ELSE a.late_external_id END,
           CASE WHEN a.operation <> 'create' THEN OLD.external_id END)
    ) THEN
    RETURN NEW;
  END IF;
  -- (b) A person's answer: by hand, nothing, or exactly what a send of this row found before it.
  IF current_user <> 'ledger_worker' AND (
      NEW.confirmed_how IS NOT DISTINCT FROM 'by_hand'
      OR NEW.held_state = 'nothing'
      OR EXISTS (
        SELECT 1 FROM accounting.sync_attempts AS a
         WHERE a.company_id = NEW.company_id AND a.sync_id = NEW.sync_id
           AND NEW.held_state = a.prior ->> 'held_state'
           AND NEW.held_amount IS NOT DISTINCT FROM (a.prior ->> 'held_amount')::numeric
           AND NEW.held_entry_date IS NOT DISTINCT FROM (a.prior ->> 'held_entry_date')::date
           AND NEW.held_category IS NOT DISTINCT FROM a.prior ->> 'held_category'
           AND NEW.held_sequence IS NOT DISTINCT FROM (a.prior ->> 'held_sequence')::integer
           AND NEW.held_attempt_id IS NOT DISTINCT FROM (a.prior ->> 'held_attempt_id')::uuid
           AND NEW.external_id IS NOT DISTINCT FROM a.prior ->> 'external_id'
           AND NEW.confirmed_how IS NOT DISTINCT FROM a.prior ->> 'confirmed_how'
           AND NEW.confirmed_by IS NOT DISTINCT FROM (a.prior ->> 'confirmed_by')::uuid
           AND NEW.confirmed_at IS NOT DISTINCT FROM (a.prior ->> 'confirmed_at')::timestamptz)
    ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'what the other books hold changes only with evidence of it'
    USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION accounting.refuse_simulated() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION accounting.enforce_attempt_frozen() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION accounting.enforce_record_fixed() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION accounting.enforce_held_evidence() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER providers_simulated_test_only BEFORE INSERT OR UPDATE ON accounting.providers
  FOR EACH ROW EXECUTE FUNCTION accounting.refuse_simulated();
--> statement-breakpoint
CREATE TRIGGER sync_attempts_simulated_test_only BEFORE INSERT OR UPDATE ON accounting.sync_attempts
  FOR EACH ROW EXECUTE FUNCTION accounting.refuse_simulated();
--> statement-breakpoint
CREATE TRIGGER sync_attempts_frozen BEFORE UPDATE ON accounting.sync_attempts
  FOR EACH ROW EXECUTE FUNCTION accounting.enforce_attempt_frozen();
--> statement-breakpoint
CREATE TRIGGER sync_records_fixed BEFORE UPDATE ON accounting.sync_records
  FOR EACH ROW EXECUTE FUNCTION accounting.enforce_record_fixed();
--> statement-breakpoint
CREATE TRIGGER sync_records_held_needs_evidence BEFORE INSERT OR UPDATE ON accounting.sync_records
  FOR EACH ROW EXECUTE FUNCTION accounting.enforce_held_evidence();
