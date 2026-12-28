-- Review database rules of part 4.2 (Phase 4 specification section 3.11). Custom migration. As in part
-- 4.1: the net under the use cases, SQLSTATE 42501 with a fixed message and no row value. No rule here
-- reads a job's state or asks who the author is, and none changes review.submissions.
-- Content is written with its header, in one transaction: decided content cannot grow. The argument
-- is the type of submission the table belongs to.
CREATE FUNCTION review.enforce_content_insert() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id
         AND h.status = 'pending_review'
         AND h.submission_type = TG_ARGV[0]
         AND h.created_xact = pg_catalog.pg_current_xact_id()
    ) THEN
    RAISE EXCEPTION 'this content does not belong to a new submission of its type'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Which purpose fits which type of owner is the use case's to check (section 3.11). A file is the
-- sender's, and is born with a key only when it carries an arrived file of the submission that its
-- own corrects: no other way stores an object without an upload that the limits count.
CREATE FUNCTION review.enforce_file_insert() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.submission_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM review.submissions AS h
         WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id
           AND h.status = 'pending_review' AND h.created_xact = pg_catalog.pg_current_xact_id()
      ))
    OR (NEW.submission_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM review.issue_logs AS i
         WHERE i.company_id = NEW.company_id AND i.issue_id = NEW.issue_id
           AND i.status = 'open' AND i.created_xact = pg_catalog.pg_current_xact_id()
      )) THEN
    RAISE EXCEPTION 'a file is declared only with its new submission or issue'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id
         AND h.submitter_id = NEW.uploaded_by
    ) AND NOT EXISTS (
      SELECT 1 FROM review.issue_logs AS i
       WHERE i.company_id = NEW.company_id AND i.issue_id = NEW.issue_id
         AND i.reported_by = NEW.uploaded_by
    ) THEN
    RAISE EXCEPTION 'a file is uploaded by whoever sent its submission or issue'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.storage_key IS NULL) <> (NEW.copied_from_file_id IS NULL) THEN
    RAISE EXCEPTION 'a file is born with a key exactly when it is carried'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- An issue has no predecessor, so no row matches for its file. A source with no key matches none.
  IF NEW.copied_from_file_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
        JOIN review.files AS f
          ON f.company_id = h.company_id AND f.submission_id = h.rejected_submission_ref
       WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id
         AND f.file_id = NEW.copied_from_file_id
         AND f.storage_key = NEW.storage_key
         AND f.content_type = NEW.content_type
         AND f.byte_size = NEW.byte_size
    ) THEN
    RAISE EXCEPTION 'a carried file is an arrived file of the submission being corrected'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION review.enforce_file_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{storage_key,uploaded_at}';
BEGIN
  IF OLD.storage_key IS NOT NULL
    OR pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'a file is only marked as arrived, and once'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = OLD.company_id AND h.submission_id = OLD.submission_id AND h.status <> 'pending_review'
    ) OR EXISTS (
      SELECT 1 FROM review.issue_logs AS i
       WHERE i.company_id = OLD.company_id AND i.issue_id = OLD.issue_id AND i.status = 'closed'
    ) THEN
    RAISE EXCEPTION 'no file arrives for a decided submission or a closed issue'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION review.enforce_issue_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable text[];
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'a closed issue cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- The changes of section 4.2, each with the columns it may write.
  mutable := CASE
    WHEN OLD.status = 'open' AND NEW.status = 'acknowledged' THEN '{status,acknowledged_at,acknowledged_by}'
    WHEN OLD.status = 'acknowledged' AND NEW.status = 'in_progress' THEN '{status,in_progress_at,in_progress_by}'
    WHEN OLD.status IN ('acknowledged', 'in_progress') AND NEW.status = 'resolved'
      THEN '{status,resolved_at,resolved_by,resolution_note}'
    WHEN OLD.status = 'resolved' AND NEW.status = 'closed' THEN '{status,closed_at,closed_by}'
    WHEN OLD.status IN ('open', 'acknowledged') AND NEW.status = 'closed'
      THEN '{status,closed_at,closed_by,close_reason}'
  END::text[];
  IF mutable IS NULL THEN
    RAISE EXCEPTION 'an issue cannot change its status like this'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'the content and earlier stamps of an issue cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The one change of an expense: the reason for approving without a receipt.
CREATE FUNCTION review.enforce_expense_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{receipt_override_reason}';
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = OLD.company_id AND h.submission_id = OLD.submission_id AND h.status = 'pending_review'
    ) THEN
    RAISE EXCEPTION 'a decided or withdrawn expense cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable
    OR OLD.receipt_override_reason IS NOT NULL OR NEW.receipt_override_reason IS NULL THEN
    RAISE EXCEPTION 'an expense only gains its receipt override reason, and once'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Asked at commit, as for a lowered price.
CREATE FUNCTION review.enforce_override_is_approved() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id
         AND h.status = 'approved' AND h.decided_xact = pg_catalog.pg_current_xact_id()
    ) THEN
    RAISE EXCEPTION 'a receipt override reason is written only inside its approval'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_content_insert() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_file_insert() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_file_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_issue_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_expense_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review.enforce_override_is_approved() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER report_submissions_insert_rule BEFORE INSERT ON review.report_submissions
  FOR EACH ROW EXECUTE FUNCTION review.enforce_content_insert('report');
--> statement-breakpoint
CREATE TRIGGER report_stock_lines_insert_rule BEFORE INSERT ON review.report_stock_lines
  FOR EACH ROW EXECUTE FUNCTION review.enforce_content_insert('report');
--> statement-breakpoint
CREATE TRIGGER report_equipment_lines_insert_rule BEFORE INSERT ON review.report_equipment_lines
  FOR EACH ROW EXECUTE FUNCTION review.enforce_content_insert('report');
--> statement-breakpoint
CREATE TRIGGER report_qa_observations_insert_rule BEFORE INSERT ON review.report_qa_observations
  FOR EACH ROW EXECUTE FUNCTION review.enforce_content_insert('report');
--> statement-breakpoint
CREATE TRIGGER expense_submissions_insert_rule BEFORE INSERT ON review.expense_submissions
  FOR EACH ROW EXECUTE FUNCTION review.enforce_content_insert('expense');
--> statement-breakpoint
CREATE TRIGGER files_insert_rule BEFORE INSERT ON review.files
  FOR EACH ROW EXECUTE FUNCTION review.enforce_file_insert();
--> statement-breakpoint
CREATE TRIGGER files_enforce_rules BEFORE UPDATE ON review.files
  FOR EACH ROW EXECUTE FUNCTION review.enforce_file_rules();
--> statement-breakpoint
CREATE TRIGGER issue_logs_enforce_rules BEFORE UPDATE ON review.issue_logs
  FOR EACH ROW EXECUTE FUNCTION review.enforce_issue_rules();
--> statement-breakpoint
CREATE TRIGGER expense_submissions_enforce_rules BEFORE UPDATE ON review.expense_submissions
  FOR EACH ROW EXECUTE FUNCTION review.enforce_expense_rules();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER expense_submissions_approval_pair AFTER UPDATE ON review.expense_submissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION review.enforce_override_is_approved();
--> statement-breakpoint
CREATE TRIGGER report_submissions_no_update BEFORE UPDATE ON review.report_submissions
  FOR EACH ROW EXECUTE FUNCTION review.refuse_update();
--> statement-breakpoint
CREATE TRIGGER report_stock_lines_no_update BEFORE UPDATE ON review.report_stock_lines
  FOR EACH ROW EXECUTE FUNCTION review.refuse_update();
--> statement-breakpoint
CREATE TRIGGER report_equipment_lines_no_update BEFORE UPDATE ON review.report_equipment_lines
  FOR EACH ROW EXECUTE FUNCTION review.refuse_update();
--> statement-breakpoint
CREATE TRIGGER report_qa_observations_no_update BEFORE UPDATE ON review.report_qa_observations
  FOR EACH ROW EXECUTE FUNCTION review.refuse_update();
--> statement-breakpoint
CREATE TRIGGER submission_limit_notices_no_update BEFORE UPDATE ON review.submission_limit_notices
  FOR EACH ROW EXECUTE FUNCTION review.refuse_update();
--> statement-breakpoint
CREATE TRIGGER report_submissions_no_delete BEFORE DELETE ON review.report_submissions
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER report_submissions_no_truncate BEFORE TRUNCATE ON review.report_submissions
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER report_stock_lines_no_delete BEFORE DELETE ON review.report_stock_lines
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER report_stock_lines_no_truncate BEFORE TRUNCATE ON review.report_stock_lines
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER report_equipment_lines_no_delete BEFORE DELETE ON review.report_equipment_lines
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER report_equipment_lines_no_truncate BEFORE TRUNCATE ON review.report_equipment_lines
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER report_qa_observations_no_delete BEFORE DELETE ON review.report_qa_observations
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER report_qa_observations_no_truncate BEFORE TRUNCATE ON review.report_qa_observations
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER expense_submissions_no_delete BEFORE DELETE ON review.expense_submissions
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER expense_submissions_no_truncate BEFORE TRUNCATE ON review.expense_submissions
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER issue_logs_no_delete BEFORE DELETE ON review.issue_logs
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER issue_logs_no_truncate BEFORE TRUNCATE ON review.issue_logs
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER files_no_delete BEFORE DELETE ON review.files
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER files_no_truncate BEFORE TRUNCATE ON review.files
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER submission_limit_notices_no_delete BEFORE DELETE ON review.submission_limit_notices
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER submission_limit_notices_no_truncate BEFORE TRUNCATE ON review.submission_limit_notices
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
