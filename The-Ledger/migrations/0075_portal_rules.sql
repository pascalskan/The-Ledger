-- Phase 6a specification section 3.5. Custom migration. The use cases check every rule first; these triggers
-- are the net under them, for direct SQL by any role, the owner included. Each refusal is SQLSTATE 23514
-- with a constraint name and a fixed message with no row value.
CREATE FUNCTION portal.refuse_delete() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'portal rows are never removed: % refused on %.%', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_no_delete';
END $$;
--> statement-breakpoint
-- The first argument names the columns that never change, the second those that are set only once.
CREATE FUNCTION portal.guard_columns() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  old_row constant jsonb := pg_catalog.to_jsonb(OLD);
  new_row constant jsonb := pg_catalog.to_jsonb(NEW);
  name text;
BEGIN
  FOREACH name IN ARRAY TG_ARGV[0]::text[] LOOP
    IF new_row -> name IS DISTINCT FROM old_row -> name THEN
      RAISE EXCEPTION 'column % of %.% cannot change', name, TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_frozen';
    END IF;
  END LOOP;
  FOREACH name IN ARRAY TG_ARGV[1]::text[] LOOP
    IF pg_catalog.jsonb_typeof(old_row -> name) <> 'null' AND new_row -> name IS DISTINCT FROM old_row -> name THEN
      RAISE EXCEPTION 'column % of %.% is set only once', name, TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_column_once';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- A deactivated account comes back only as invited: the address is asked for again and no old password works.
CREATE FUNCTION portal.guard_account_status() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status = 'deactivated' AND NEW.status = 'active' THEN
    RAISE EXCEPTION 'a deactivated account is reactivated as invited'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_status_transition';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- An account is scoped only to sites of its own client.
CREATE FUNCTION portal.guard_account_site() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM portal.accounts AS a
      JOIN operational.sites AS s ON s.company_id = a.company_id AND s.client_id = a.client_id
     WHERE a.company_id = NEW.company_id AND a.account_id = NEW.account_id AND s.site_id = NEW.site_id
  ) THEN
    RAISE EXCEPTION 'a site of another client cannot be given to an account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'account_sites_client';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.refuse_delete() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_columns() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_account_status() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION portal.guard_account_site() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER accounts_b_columns BEFORE UPDATE ON portal.accounts
  FOR EACH ROW EXECUTE FUNCTION portal.guard_columns('{company_id,account_id,client_id,created_by,created_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER account_sites_b_columns BEFORE UPDATE ON portal.account_sites
  FOR EACH ROW EXECUTE FUNCTION portal.guard_columns('{company_id,account_id,site_id,added_by,added_at}', '{removed_at,removed_by}');
--> statement-breakpoint
CREATE TRIGGER credentials_b_columns BEFORE UPDATE ON portal.credentials
  FOR EACH ROW EXECUTE FUNCTION portal.guard_columns('{company_id,account_id}', '{}');
--> statement-breakpoint
CREATE TRIGGER password_tokens_b_columns BEFORE UPDATE ON portal.password_tokens
  FOR EACH ROW EXECUTE FUNCTION portal.guard_columns('{token_id,company_id,account_id,purpose,token_hash,address_hash,created_at,expires_at}', '{used_at,superseded_at}');
--> statement-breakpoint
CREATE TRIGGER sessions_b_columns BEFORE UPDATE ON portal.sessions
  FOR EACH ROW EXECUTE FUNCTION portal.guard_columns('{session_id,company_id,account_id,created_at,absolute_expires_at,lifecycle_version,client_switch_offs}', '{revoked_at,revoked_reason}');
--> statement-breakpoint
CREATE TRIGGER refresh_tokens_b_columns BEFORE UPDATE ON portal.refresh_tokens
  FOR EACH ROW EXECUTE FUNCTION portal.guard_columns('{token_id,company_id,session_id,token_hash,issued_at,expires_at}', '{rotated_at}');
--> statement-breakpoint
CREATE TRIGGER job_summaries_b_columns BEFORE UPDATE ON portal.job_summaries
  FOR EACH ROW EXECUTE FUNCTION portal.guard_columns('{company_id,job_id}', '{}');
--> statement-breakpoint
CREATE TRIGGER staff_client_names_b_columns BEFORE UPDATE ON portal.staff_client_names
  FOR EACH ROW EXECUTE FUNCTION portal.guard_columns('{company_id,user_id}', '{}');
--> statement-breakpoint
CREATE TRIGGER accounts_c_status BEFORE UPDATE ON portal.accounts
  FOR EACH ROW EXECUTE FUNCTION portal.guard_account_status();
--> statement-breakpoint
CREATE TRIGGER account_sites_c_client BEFORE INSERT ON portal.account_sites
  FOR EACH ROW EXECUTE FUNCTION portal.guard_account_site();
--> statement-breakpoint
CREATE TRIGGER accounts_no_delete BEFORE DELETE ON portal.accounts
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER accounts_no_truncate BEFORE TRUNCATE ON portal.accounts
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER account_sites_no_delete BEFORE DELETE ON portal.account_sites
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER account_sites_no_truncate BEFORE TRUNCATE ON portal.account_sites
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER credentials_no_delete BEFORE DELETE ON portal.credentials
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER credentials_no_truncate BEFORE TRUNCATE ON portal.credentials
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER password_tokens_no_delete BEFORE DELETE ON portal.password_tokens
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER password_tokens_no_truncate BEFORE TRUNCATE ON portal.password_tokens
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sessions_no_delete BEFORE DELETE ON portal.sessions
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sessions_no_truncate BEFORE TRUNCATE ON portal.sessions
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER refresh_tokens_no_delete BEFORE DELETE ON portal.refresh_tokens
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER refresh_tokens_no_truncate BEFORE TRUNCATE ON portal.refresh_tokens
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER job_summaries_no_delete BEFORE DELETE ON portal.job_summaries
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER job_summaries_no_truncate BEFORE TRUNCATE ON portal.job_summaries
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER staff_client_names_no_delete BEFORE DELETE ON portal.staff_client_names
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER staff_client_names_no_truncate BEFORE TRUNCATE ON portal.staff_client_names
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sign_in_attempts_no_delete BEFORE DELETE ON portal.sign_in_attempts
  FOR EACH ROW EXECUTE FUNCTION portal.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sign_in_attempts_no_truncate BEFORE TRUNCATE ON portal.sign_in_attempts
  FOR EACH STATEMENT EXECUTE FUNCTION portal.refuse_delete();
