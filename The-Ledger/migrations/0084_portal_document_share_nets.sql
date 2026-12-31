-- Phase 6a section 4.5. Custom migration. A net under the use case, as 0083's triggers are: a share
-- of a report names an approved report of the same job, and no share names an object that is
-- somebody's original: a report's photo is shared as a copy without its metadata.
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
  RETURN NEW;
END $$;
