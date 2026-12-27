-- Identity grants (Phase 2 specification section 3.11). Custom migration.
--
-- PUBLIC gets nothing, and each runtime role exactly what it needs, column by column. ledger_app is a
-- member of ledger_runtime, so it also holds what ledger_runtime is granted; ledger_worker holds that and
-- what is granted to it by name. The roles were checked by 0004_tenant_grants. No role gets DELETE or
-- TRUNCATE. ledger_worker gets nothing on credentials, the two-factor tables, refresh tokens or the
-- counters. No runtime role gets anything on the custom-role tables.
REVOKE ALL ON SCHEMA identity FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA identity TO ledger_runtime;
--> statement-breakpoint
GRANT SELECT ON identity.users, identity.sign_in_addresses, identity.user_roles, identity.sessions TO ledger_runtime;
--> statement-breakpoint
GRANT UPDATE (revoked_at, revoke_reason) ON identity.sessions TO ledger_runtime;
--> statement-breakpoint
-- every column but token_hash
GRANT SELECT (token_id, company_id, user_id, purpose, address_hash, created_at, expires_at, used_at, superseded_at)
  ON identity.password_tokens TO ledger_runtime;
--> statement-breakpoint
GRANT UPDATE (superseded_at) ON identity.password_tokens TO ledger_runtime;
--> statement-breakpoint
GRANT INSERT (user_id, company_id, display_name, created_by) ON identity.users TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, activated_at, deactivated_at, updated_at) ON identity.users TO ledger_app;
--> statement-breakpoint
GRANT INSERT (user_id, company_id, email) ON identity.sign_in_addresses TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (email, released_at) ON identity.sign_in_addresses TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON identity.address_history TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, user_id, previous_email, new_email, changed_by) ON identity.address_history TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON identity.credentials TO ledger_app;
--> statement-breakpoint
GRANT INSERT (user_id, company_id, password_hash, password_set_at) ON identity.credentials TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (password_hash, password_set_at, reentry_count, reentry_window_started_at, reentry_blocked_until,
    email_code_sends, email_code_last_send_at, email_code_failures, email_code_refunds)
  ON identity.credentials TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON identity.authenticators TO ledger_app;
--> statement-breakpoint
GRANT INSERT (user_id, company_id, pending_box, pending_nonce, pending_key_id, pending_created_at,
    pending_from_recovery)
  ON identity.authenticators TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (secret_box, secret_nonce, key_id, confirmed_at, pending_box, pending_nonce, pending_key_id,
    pending_created_at, pending_from_recovery, changes_held_until, last_used_step, recent_failures, updated_at)
  ON identity.authenticators TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON identity.recovery_codes TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, user_id, code_hash) ON identity.recovery_codes TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (used_at, revoked_at) ON identity.recovery_codes TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON identity.sign_in_challenges TO ledger_app;
--> statement-breakpoint
GRANT INSERT (challenge_id, company_id, user_id, token_hash, method, password_set_at, enrolled_at,
    password_checked_at, code_box, code_nonce, code_key_id, expires_at)
  ON identity.sign_in_challenges TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (recovery_failures, ended_at) ON identity.sign_in_challenges TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, user_id, role) ON identity.user_roles TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (role, updated_at) ON identity.user_roles TO ledger_app;
--> statement-breakpoint
GRANT INSERT (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at,
    may_replace_authenticator)
  ON identity.sessions TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (may_replace_authenticator) ON identity.sessions TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON identity.refresh_tokens TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, session_id, token_hash, expires_at) ON identity.refresh_tokens TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (rotated_at) ON identity.refresh_tokens TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON identity.password_tokens TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (used_at) ON identity.password_tokens TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, user_id, purpose, token_hash, address_hash, expires_at)
  ON identity.password_tokens TO ledger_app, ledger_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON identity.sign_in_attempts TO ledger_app;
--> statement-breakpoint
GRANT SELECT ON identity.company_guards TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id) ON identity.company_guards TO ledger_app;
--> statement-breakpoint
-- only so that the row can be locked
GRANT UPDATE (locked_at) ON identity.company_guards TO ledger_app;
