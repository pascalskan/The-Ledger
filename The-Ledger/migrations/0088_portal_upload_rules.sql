-- Phase 6a specification section 3.5. Custom migration. The net under the upload use cases: an upload
-- starts without a file, of a job on its site; its copy is named once, and the size with it; a share of
-- it names that file.
CREATE FUNCTION portal.guard_new_upload() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.storage_key IS NOT NULL THEN
    RAISE EXCEPTION 'an upload starts without a file'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'uploads_starts_empty';
  END IF;
  IF NEW.job_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM operational.jobs AS j
     WHERE j.company_id = NEW.company_id AND j.job_id = NEW.job_id AND j.site_id = NEW.site_id
  ) THEN
    RAISE EXCEPTION 'the job is not of the site'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'uploads_job_site';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION portal.guard_upload() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  free constant text[] := ARRAY['storage_key', 'size_bytes'];
BEGIN
  IF pg_catalog.to_jsonb(NEW) - free IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - free THEN
    RAISE EXCEPTION 'an upload cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_frozen';
  END IF;
  IF (NEW.storage_key IS DISTINCT FROM OLD.storage_key OR NEW.size_bytes <> OLD.size_bytes)
      AND (OLD.storage_key IS NOT NULL OR NEW.storage_key IS NULL) THEN
    RAISE EXCEPTION 'the file of an upload is named once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_once';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION portal.guard_new_share() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'active' OR NEW.created_xact <> pg_catalog.pg_current_xact_id() THEN
    RAISE EXCEPTION 'a share starts active, made by this transaction'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_shares_starts_active';
  END IF;
  IF NEW.kind IN ('report_summary', 'report_photo') AND NOT EXISTS (
    SELECT 1 FROM review.submissions AS s
     WHERE s.company_id = NEW.company_id AND s.submission_id = NEW.report_submission_id
       AND s.submission_type = 'report' AND s.status = 'approved' AND s.job_id = NEW.job_id
  ) THEN
    RAISE EXCEPTION 'a share of a report is of an approved report of its job'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_shares_approved_report';
  END IF;
  IF NEW.storage_key IS NOT NULL AND (
    NOT pg_catalog.starts_with(NEW.storage_key, NEW.company_id::text || '/files/')
    OR EXISTS (
      SELECT 1 FROM review.files AS f WHERE f.company_id = NEW.company_id AND f.storage_key = NEW.storage_key
    )
  ) THEN
    RAISE EXCEPTION 'a share names a checked copy of its own, never an original'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_shares_copy_only';
  END IF;
  IF NEW.kind = 'file' AND NOT EXISTS (
    SELECT 1 FROM portal.uploads AS u
     WHERE u.company_id = NEW.company_id AND u.upload_id = NEW.upload_id AND u.storage_key = NEW.storage_key
       AND u.content_type = NEW.content_type AND u.size_bytes = NEW.size_bytes
       AND u.site_id = NEW.site_id AND u.job_id IS NOT DISTINCT FROM NEW.job_id
  ) THEN
    RAISE EXCEPTION 'a shared file is a completed upload, as it is, of its site and job'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_shares_completed_upload';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_new_upload() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_upload() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER uploads_b_new BEFORE INSERT ON portal.uploads
  FOR EACH ROW EXECUTE FUNCTION portal.guard_new_upload();
--> statement-breakpoint
CREATE TRIGGER uploads_b_columns BEFORE UPDATE ON portal.uploads
  FOR EACH ROW EXECUTE FUNCTION portal.guard_upload();
--> statement-breakpoint
CREATE TRIGGER uploads_no_delete BEFORE DELETE ON portal.uploads
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER uploads_no_truncate BEFORE TRUNCATE ON portal.uploads
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
