-- Late mark, re-entry and content pairs (Phase 4 specification section 3.11b). Custom migration: the
-- keys to other schemas, the grant and the rules that change with the new columns.
-- Whose work it is, is a user of the same company.
ALTER TABLE review.submissions ADD CONSTRAINT submissions_work_of_fkey
  FOREIGN KEY (company_id, work_of) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
-- The shift is the author's, not the sender's.
ALTER TABLE review.submissions DROP CONSTRAINT submissions_shift_id_fkey;
--> statement-breakpoint
ALTER TABLE review.submissions ADD CONSTRAINT submissions_shift_id_fkey
  FOREIGN KEY (company_id, shift_id, job_id, author_id)
  REFERENCES operational.shifts(company_id, shift_id, job_id, worker_id) ON DELETE RESTRICT;
--> statement-breakpoint
GRANT INSERT (arrived_late, work_of) ON review.submissions TO ledger_app;
--> statement-breakpoint
-- author_id is in the list because a BEFORE trigger does not see a generated column's new value.
-- The trigger reads Identity's roles: it writes nothing there and runs as the caller.
CREATE OR REPLACE FUNCTION review.enforce_submission_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{status,opened_at,opened_by,decided_at,decided_by,decided_xact,withdrawn_at,author_id}';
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
  -- On a re-entry the sender may open or decide it only as a CEO (D-36). Only a value being set is
  -- asked, so a demotion after the opening stops nobody else. The role, not the status, and not
  -- whether another CEO is active: those are the domain's.
  IF OLD.work_of IS NOT NULL
    AND ((NEW.opened_by IS DISTINCT FROM OLD.opened_by AND NEW.opened_by = OLD.submitter_id)
      OR (NEW.decided_by IS DISTINCT FROM OLD.decided_by AND NEW.decided_by = OLD.submitter_id))
    AND NOT EXISTS (
      SELECT 1 FROM identity.user_roles AS r
       WHERE r.company_id = OLD.company_id AND r.user_id = OLD.submitter_id AND r.role = 'ceo'
    ) THEN
    RAISE EXCEPTION 'only a CEO opens or decides a re-entry they sent'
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
-- The predecessor's author is the new row's. Never NEW.author_id: it is not computed yet.
CREATE OR REPLACE FUNCTION review.enforce_correction_lineage() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.rejected_submission_ref IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM review.submissions AS p
       WHERE p.company_id = NEW.company_id AND p.submission_id = NEW.rejected_submission_ref
         AND p.status = 'rejected'
         AND p.submission_type = NEW.submission_type
         AND p.author_id = coalesce(NEW.work_of, NEW.submitter_id)
         AND p.shift_id IS NOT DISTINCT FROM NEW.shift_id
    ) THEN
    RAISE EXCEPTION 'a correction names a rejected submission of the same work'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Every header is written with its own row, the three types alike.
DROP TRIGGER submissions_content_pair ON review.submissions;
--> statement-breakpoint
DROP FUNCTION review.enforce_timesheet_is_priced();
--> statement-breakpoint
CREATE FUNCTION review.enforce_content_written() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.submission_type = 'timesheet' AND NOT EXISTS (
      SELECT 1 FROM review.timesheet_pricing AS c
       WHERE c.company_id = NEW.company_id AND c.submission_id = NEW.submission_id
    ) THEN
    RAISE EXCEPTION 'a timesheet needs its hours and price' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.submission_type = 'report' AND NOT EXISTS (
      SELECT 1 FROM review.report_submissions AS c
       WHERE c.company_id = NEW.company_id AND c.submission_id = NEW.submission_id
    ) THEN
    RAISE EXCEPTION 'a report needs its content' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.submission_type = 'expense' AND NOT EXISTS (
      SELECT 1 FROM review.expense_submissions AS c
       WHERE c.company_id = NEW.company_id AND c.submission_id = NEW.submission_id
    ) THEN
    RAISE EXCEPTION 'an expense needs its content' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_content_written() FROM PUBLIC;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER submissions_content_pair AFTER INSERT ON review.submissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION review.enforce_content_written();
