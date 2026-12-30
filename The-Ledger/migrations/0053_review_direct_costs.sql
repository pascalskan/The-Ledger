-- Direct costs (D-48; Phase 4 specification section 3.11c). The columns and checks are generated; the
-- grants and the replaced trigger functions are by hand.
ALTER TABLE "review"."submissions" DROP CONSTRAINT "submissions_self_open_check";--> statement-breakpoint
ALTER TABLE "review"."submissions" DROP CONSTRAINT "submissions_self_decision_check";--> statement-breakpoint
ALTER TABLE "review"."expense_submissions" ADD COLUMN "direct_reason" text;--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD COLUMN "is_direct" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "review"."expense_submissions" ADD CONSTRAINT "expense_submissions_direct_reason_check" CHECK (length(direct_reason) BETWEEN 1 AND 1000 AND direct_reason = btrim(direct_reason) AND direct_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]');--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD CONSTRAINT "submissions_direct_check" CHECK (NOT is_direct OR (submission_type = 'expense' AND work_of IS NULL AND rejected_submission_ref IS NULL AND NOT offline_queued AND device_id IS NULL));--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD CONSTRAINT "submissions_self_open_check" CHECK (opened_by IS NULL OR (opened_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR is_direct OR opened_by <> submitter_id)));--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD CONSTRAINT "submissions_self_decision_check" CHECK (decided_by IS NULL OR (decided_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR (is_direct AND status = 'approved') OR decided_by <> submitter_id)));
--> statement-breakpoint
-- No UPDATE grant: both are written once.
GRANT INSERT (is_direct) ON review.submissions TO ledger_app;
--> statement-breakpoint
GRANT INSERT (direct_reason) ON review.expense_submissions TO ledger_app;
--> statement-breakpoint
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
  -- Opening and withdrawing in one update is refused too. The one exception: the sender of a direct cost
  -- opened it first (section 4.2).
  IF NEW.status = 'withdrawn' AND (OLD.opened_at IS NOT NULL OR NEW.opened_at IS NOT NULL)
    AND NOT (OLD.is_direct AND OLD.opened_by IS NOT DISTINCT FROM OLD.submitter_id) THEN
    RAISE EXCEPTION 'an opened submission cannot be withdrawn'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Approval follows an opening. The exceptions: late hours, accepted unopened (section 4.7), and a
  -- direct cost approved by its sender in the unit that added it (section 4.5a).
  IF NEW.status = 'approved' AND OLD.opened_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM review.timesheet_submissions AS t
       WHERE t.company_id = OLD.company_id AND t.submission_id = OLD.submission_id AND t.held_shift_id IS NOT NULL
    ) AND NOT (OLD.is_direct AND NEW.decided_by IS NOT DISTINCT FROM OLD.submitter_id
      AND OLD.created_xact = pg_catalog.pg_current_xact_id()) THEN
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
CREATE OR REPLACE FUNCTION review.enforce_correction_lineage() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.rejected_submission_ref IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM review.submissions AS p
       WHERE p.company_id = NEW.company_id AND p.submission_id = NEW.rejected_submission_ref
         AND p.status = 'rejected'
         AND NOT p.is_direct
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
CREATE OR REPLACE FUNCTION review.enforce_content_written() RETURNS trigger LANGUAGE plpgsql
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
         -- A reason exactly on a direct cost, which names no issue and no removal: it has no worker.
         AND (c.direct_reason IS NOT NULL) = NEW.is_direct
         AND (NOT NEW.is_direct OR (c.source_issue_id IS NULL AND c.assignment_removed_at IS NULL))
    ) THEN
    RAISE EXCEPTION 'an expense needs its content' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
