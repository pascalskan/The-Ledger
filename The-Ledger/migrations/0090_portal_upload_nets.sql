-- Phase 6a specification section 4.5. Custom migration. One kept file has one owner: a share that is not
-- of a file never names an upload's, and an upload is never completed with one a share or a report's
-- file holds. The size asked for is added once and never changes (0088 freezes it).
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
  IF NEW.kind <> 'file' AND EXISTS (
    SELECT 1 FROM portal.uploads AS u WHERE u.company_id = NEW.company_id AND u.storage_key = NEW.storage_key
  ) THEN
    RAISE EXCEPTION 'only a share of a file names an upload''s file'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_shares_copy_only';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION portal.guard_upload() RETURNS trigger LANGUAGE plpgsql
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
  IF OLD.storage_key IS NULL AND NEW.storage_key IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM portal.document_shares AS s WHERE s.company_id = NEW.company_id AND s.storage_key = NEW.storage_key
    ) OR EXISTS (
      SELECT 1 FROM review.files AS f WHERE f.company_id = NEW.company_id AND f.storage_key = NEW.storage_key
    )
  ) THEN
    RAISE EXCEPTION 'an upload is completed with a file of its own'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'uploads_own_copy';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION portal.guard_new_upload() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.declared_size_bytes <> NEW.size_bytes THEN
    RAISE EXCEPTION 'an upload starts at the size asked for'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'uploads_starts_declared';
  END IF;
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
GRANT INSERT (declared_size_bytes) ON portal.uploads TO ledger_app;
--> statement-breakpoint
-- The key every table with a company has (gate G1-76): 0081 left it off the share lines.
ALTER TABLE portal.share_observations ADD CONSTRAINT share_observations_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
