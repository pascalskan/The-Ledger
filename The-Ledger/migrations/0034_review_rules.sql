-- Review database rules of part 4.1 (Phase 4 specification sections 3.11 and 3.11a). Custom migration.
-- The use cases check every rule first; these triggers are the net under them, for direct SQL by any
-- role. Every refusal is SQLSTATE 42501 with a fixed message and no row value. A missing row never
-- passes: each condition is asked with NOT EXISTS or with IS DISTINCT FROM.
CREATE FUNCTION review.refuse_delete() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'rows of %.% are never deleted', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
CREATE FUNCTION review.refuse_update() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'rows of %.% never change', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
CREATE FUNCTION review.enforce_submission_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{status,opened_at,opened_by,decided_at,decided_by,decided_xact,withdrawn_at}';
BEGIN
  IF OLD.status <> 'pending_review' THEN
    RAISE EXCEPTION 'a decided or withdrawn submission cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Every other column, one added later included.
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'the content of a submission cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (OLD.opened_at IS NOT NULL AND NEW.opened_at IS DISTINCT FROM OLD.opened_at)
    OR (OLD.opened_by IS NOT NULL AND NEW.opened_by IS DISTINCT FROM OLD.opened_by) THEN
    RAISE EXCEPTION 'a submission is opened once'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Opening and withdrawing in one update is refused too.
  IF NEW.status = 'withdrawn' AND (OLD.opened_at IS NOT NULL OR NEW.opened_at IS NOT NULL) THEN
    RAISE EXCEPTION 'an opened submission cannot be withdrawn'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Approval follows an opening; the one exception is late hours, accepted unopened (section 4.7).
  IF NEW.status = 'approved' AND OLD.opened_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM review.timesheet_submissions AS t
       WHERE t.company_id = OLD.company_id AND t.submission_id = OLD.submission_id AND t.held_shift_id IS NOT NULL
    ) THEN
    RAISE EXCEPTION 'an unopened submission cannot be approved'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IN ('approved', 'rejected') THEN
    NEW.decided_xact := pg_catalog.pg_current_xact_id();
  ELSIF NEW.decided_xact IS DISTINCT FROM OLD.decided_xact THEN
    RAISE EXCEPTION 'only a decision names its transaction'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The one change of a price: the billable time lowered, once, while the submission is pending.
CREATE FUNCTION review.enforce_pricing_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{billable_seconds,gross_value,billable_adjustment_reason}';
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = OLD.company_id AND h.submission_id = OLD.submission_id AND h.status = 'pending_review'
    ) THEN
    RAISE EXCEPTION 'the price of a decided or withdrawn submission cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'the frozen price cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.billable_seconds <> OLD.worked_seconds OR (NEW.billable_seconds < OLD.billable_seconds) IS NOT TRUE THEN
    RAISE EXCEPTION 'billable time is only lowered, and once'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Content is written with its header, in one transaction: decided content cannot grow.
CREATE FUNCTION review.enforce_timesheet_insert() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id
         AND h.status = 'pending_review'
         AND h.submission_type = 'timesheet'
         AND h.created_xact = pg_catalog.pg_current_xact_id()
         AND h.submitter_id = NEW.worker_id
         AND (NEW.held_shift_id IS NULL OR NEW.held_shift_id = h.shift_id)
    ) THEN
    RAISE EXCEPTION 'these hours do not belong to a new timesheet submission'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION review.enforce_pricing_insert() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id
         AND h.status = 'pending_review'
         AND h.created_xact = pg_catalog.pg_current_xact_id()
    ) THEN
    RAISE EXCEPTION 'a price is written only with its new submission'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- A rejection and its reason go together: both halves are asked at commit.
CREATE FUNCTION review.enforce_rejected_has_reason() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'rejected' AND NOT EXISTS (
      SELECT 1 FROM review.rejections AS r
       WHERE r.company_id = NEW.company_id AND r.submission_id = NEW.submission_id
    ) THEN
    RAISE EXCEPTION 'a rejected submission needs its reason'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION review.enforce_reason_is_rejected() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id AND h.status = 'rejected'
    ) THEN
    RAISE EXCEPTION 'only a rejected submission has a reason'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- A correction continues the rejected row of the same work. The job is not compared: an expense may
-- be corrected onto another job (section 4.5), and the shift's key fixes the job of the other types.
-- OQ4-33 would later replace this rule.
CREATE FUNCTION review.enforce_correction_lineage() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.rejected_submission_ref IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM review.submissions AS p
       WHERE p.company_id = NEW.company_id AND p.submission_id = NEW.rejected_submission_ref
         AND p.status = 'rejected'
         AND p.submission_type = NEW.submission_type
         AND p.submitter_id = NEW.submitter_id
         AND p.shift_id IS NOT DISTINCT FROM NEW.shift_id
    ) THEN
    RAISE EXCEPTION 'a correction names a rejected submission of the same work'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- A timesheet header never commits without its hours and price (the price's key holds the hours).
CREATE FUNCTION review.enforce_timesheet_is_priced() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.submission_type = 'timesheet' AND NOT EXISTS (
      SELECT 1 FROM review.timesheet_pricing AS p
       WHERE p.company_id = NEW.company_id AND p.submission_id = NEW.submission_id
    ) THEN
    RAISE EXCEPTION 'a timesheet needs its hours and price'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- A price is lowered only inside its approval. Asked at commit, so that an approval by another
-- session, committed or not, does not serve.
CREATE FUNCTION review.enforce_pricing_is_approved() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id
         AND h.status = 'approved' AND h.decided_xact = pg_catalog.pg_current_xact_id()
    ) THEN
    RAISE EXCEPTION 'a price is lowered only inside its approval'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.refuse_delete() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.refuse_update() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_submission_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_pricing_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_timesheet_insert() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_pricing_insert() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_rejected_has_reason() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_reason_is_rejected() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_correction_lineage() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_timesheet_is_priced() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_pricing_is_approved() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER submissions_enforce_rules BEFORE UPDATE ON review.submissions
  FOR EACH ROW EXECUTE FUNCTION review.enforce_submission_rules();
--> statement-breakpoint
CREATE TRIGGER submissions_insert_rule BEFORE INSERT ON review.submissions
  FOR EACH ROW EXECUTE FUNCTION review.enforce_correction_lineage();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER submissions_content_pair AFTER INSERT ON review.submissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION review.enforce_timesheet_is_priced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER timesheet_pricing_approval_pair AFTER UPDATE ON review.timesheet_pricing
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION review.enforce_pricing_is_approved();
--> statement-breakpoint
CREATE TRIGGER timesheet_submissions_insert_rule BEFORE INSERT ON review.timesheet_submissions
  FOR EACH ROW EXECUTE FUNCTION review.enforce_timesheet_insert();
--> statement-breakpoint
CREATE TRIGGER timesheet_submissions_no_update BEFORE UPDATE ON review.timesheet_submissions
  FOR EACH ROW EXECUTE FUNCTION review.refuse_update();
--> statement-breakpoint
CREATE TRIGGER timesheet_pricing_insert_rule BEFORE INSERT ON review.timesheet_pricing
  FOR EACH ROW EXECUTE FUNCTION review.enforce_pricing_insert();
--> statement-breakpoint
CREATE TRIGGER timesheet_pricing_enforce_rules BEFORE UPDATE ON review.timesheet_pricing
  FOR EACH ROW EXECUTE FUNCTION review.enforce_pricing_rules();
--> statement-breakpoint
CREATE TRIGGER rejections_no_update BEFORE UPDATE ON review.rejections
  FOR EACH ROW EXECUTE FUNCTION review.refuse_update();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER submissions_rejection_pair AFTER INSERT OR UPDATE ON review.submissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION review.enforce_rejected_has_reason();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER rejections_pair AFTER INSERT ON review.rejections
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION review.enforce_reason_is_rejected();
--> statement-breakpoint
CREATE TRIGGER submissions_no_delete BEFORE DELETE ON review.submissions
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER submissions_no_truncate BEFORE TRUNCATE ON review.submissions
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER timesheet_submissions_no_delete BEFORE DELETE ON review.timesheet_submissions
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER timesheet_submissions_no_truncate BEFORE TRUNCATE ON review.timesheet_submissions
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER timesheet_pricing_no_delete BEFORE DELETE ON review.timesheet_pricing
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER timesheet_pricing_no_truncate BEFORE TRUNCATE ON review.timesheet_pricing
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER rejections_no_delete BEFORE DELETE ON review.rejections
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER rejections_no_truncate BEFORE TRUNCATE ON review.rejections
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
