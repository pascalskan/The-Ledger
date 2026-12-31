-- Phase 6a specification section 3.5. Custom migration. ledger_app reads and adds shares and their lines, and
-- changes only the revocation and the text erasure overwrites. ledger_worker has nothing here, and no role
-- gets DELETE or TRUNCATE.
REVOKE ALL ON portal.document_shares, portal.share_observations FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON portal.document_shares, portal.share_observations TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, client_id, site_id, job_id, kind, category, title, report_submission_id,
    source_file_id, correction_no, work_summary, storage_key, content_type, size_bytes, shared_by)
  ON portal.document_shares TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, revoked_by, revoked_at, title, work_summary) ON portal.document_shares TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, share_id, line_no, type, description) ON portal.share_observations TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (description) ON portal.share_observations TO ledger_app;
