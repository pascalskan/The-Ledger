-- Phase 6a specification section 3.5. Custom migration. PUBLIC and ledger_runtime get nothing, and no role
-- gets DELETE or TRUNCATE. ledger_worker reads accounts, links and sessions, writes a link and ends a
-- suspended company's sessions: nothing else, and never a token's hash. The roles were checked by
-- 0004_tenant_grants.
REVOKE ALL ON SCHEMA portal FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA portal FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA portal TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT SELECT ON portal.accounts, portal.account_sites, portal.credentials, portal.password_tokens,
  portal.sessions, portal.refresh_tokens, portal.job_summaries, portal.staff_client_names
  TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON portal.accounts, portal.sessions TO ledger_worker;
--> statement-breakpoint
-- every column but token_hash
GRANT SELECT (token_id, company_id, account_id, purpose, address_hash, created_at, expires_at, used_at, superseded_at)
  ON portal.password_tokens TO ledger_worker;
--> statement-breakpoint
GRANT INSERT (company_id, client_id, email, contact_name, all_sites, created_by) ON portal.accounts TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (email, contact_name, status, all_sites, last_login_at, deactivated_at, deactivated_by, updated_at)
  ON portal.accounts TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, account_id, site_id, added_by) ON portal.account_sites TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (removed_at, removed_by) ON portal.account_sites TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, account_id, password_hash) ON portal.credentials TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (password_hash, changed_at) ON portal.credentials TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, account_id, purpose, token_hash, address_hash, expires_at)
  ON portal.password_tokens TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT UPDATE (superseded_at) ON portal.password_tokens TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT UPDATE (used_at) ON portal.password_tokens TO ledger_app;
--> statement-breakpoint
GRANT INSERT (session_id, company_id, account_id, absolute_expires_at, lifecycle_version, client_switch_offs)
  ON portal.sessions TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (revoked_at, revoked_reason) ON portal.sessions TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT INSERT (company_id, session_id, token_hash, expires_at) ON portal.refresh_tokens TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (rotated_at) ON portal.refresh_tokens TO ledger_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON portal.sign_in_attempts TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (failure_count, window_started_at, blocked_until) ON portal.sign_in_attempts TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, job_id, summary, written_by) ON portal.job_summaries TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (summary, written_by, updated_at) ON portal.job_summaries TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, user_id, first_name, role_label, set_by) ON portal.staff_client_names TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (first_name, role_label, set_by, updated_at) ON portal.staff_client_names TO ledger_app;
