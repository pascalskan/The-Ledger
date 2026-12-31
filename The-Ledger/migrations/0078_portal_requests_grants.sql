-- Phase 6a specification section 3.5. Custom migration. ledger_app reads and adds requests and changes only the
-- status, its stamps, the job link and the text erasure overwrites. ledger_worker has nothing here, and no
-- role gets DELETE or TRUNCATE.
REVOKE ALL ON portal.client_requests FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON portal.client_requests TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, request_key, client_id, account_id, type, subject, details, site_id, job_id)
  ON portal.client_requests TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, subject, details, acknowledged_by, acknowledged_at, started_by, started_at, resolved_by,
    resolved_at, resolution_note, declined_by, declined_at, decline_reason, closed_by, closed_at,
    resulting_job_id, linked_by, linked_at)
  ON portal.client_requests TO ledger_app;
