-- Phase 6a specification section 3.5. Custom migration. ledger_app reads and adds uploads and names the
-- checked copy once. ledger_worker has nothing here, and no role gets DELETE or TRUNCATE.
REVOKE ALL ON portal.uploads FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON portal.uploads TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, upload_id, site_id, job_id, content_type, size_bytes, uploaded_by)
  ON portal.uploads TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (storage_key, size_bytes) ON portal.uploads TO ledger_app;
--> statement-breakpoint
GRANT INSERT (upload_id) ON portal.document_shares TO ledger_app;
