-- Identity database rules (Phase 2 specification section 3.12). Custom migration.
--
-- The use cases check every rule first; these triggers are the net under them, for direct SQL by any
-- role, the owner included. Every refusal is SQLSTATE 23514 with the constraint name of section 3.12 and
-- a fixed message with no row value. BEFORE triggers of a table fire in name order (a, b, c), which is the
-- order in which one change that breaks several rules is reported.

CREATE FUNCTION identity.refuse_delete() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'identity rows are never removed: % refused on %.%', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'identity_no_delete';
END $$;
--> statement-breakpoint
-- A deactivated user changes in one way only: back to invited, with deactivated_at cleared, and only if
-- the account was ever activated (that column itself cannot change on the way).
CREATE FUNCTION identity.guard_deactivated_user() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  reactivation_columns constant text[] := '{status,deactivated_at,updated_at}';
BEGIN
  IF OLD.status = 'deactivated' AND pg_catalog.to_jsonb(NEW) IS DISTINCT FROM pg_catalog.to_jsonb(OLD) THEN
    IF (NEW.status = 'invited' AND NEW.deactivated_at IS NULL AND OLD.activated_at IS NOT NULL
        AND (pg_catalog.to_jsonb(NEW) - reactivation_columns) = (pg_catalog.to_jsonb(OLD) - reactivation_columns))
       IS NOT TRUE THEN
      RAISE EXCEPTION 'an archived user can only be reactivated'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'users_deactivated_frozen';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The first argument names the columns that never change, the second those that are set only once.
CREATE FUNCTION identity.guard_columns() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  old_row constant jsonb := pg_catalog.to_jsonb(OLD);
  new_row constant jsonb := pg_catalog.to_jsonb(NEW);
  name text;
BEGIN
  FOREACH name IN ARRAY TG_ARGV[0]::text[] LOOP
    IF new_row -> name IS DISTINCT FROM old_row -> name THEN
      RAISE EXCEPTION 'column % of %.% cannot change', name, TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = 'check_violation', CONSTRAINT = 'identity_column_frozen';
    END IF;
  END LOOP;
  FOREACH name IN ARRAY TG_ARGV[1]::text[] LOOP
    IF pg_catalog.jsonb_typeof(old_row -> name) <> 'null' AND new_row -> name IS DISTINCT FROM old_row -> name THEN
      RAISE EXCEPTION 'column % of %.% is set only once', name, TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = 'check_violation', CONSTRAINT = 'identity_column_once';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION identity.guard_user_status() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND (OLD.status = 'invited' AND NEW.status IN ('active', 'deactivated')
       OR OLD.status = 'active' AND NEW.status = 'deactivated'
       OR OLD.status = 'deactivated' AND NEW.status = 'invited') IS NOT TRUE THEN
    RAISE EXCEPTION 'this user status change is not allowed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'users_status_transition';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The address changes only while the user is invited; it is released only for an invitation that was never
-- accepted and is now cancelled (Phase 9 relaxes this).
CREATE FUNCTION identity.guard_sign_in_address() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  user_status text;
  user_activated_at timestamptz;
BEGIN
  SELECT u.status, u.activated_at INTO user_status, user_activated_at
    FROM identity.users AS u WHERE u.user_id = NEW.user_id;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.email IS DISTINCT FROM OLD.email AND user_status IS DISTINCT FROM 'invited' THEN
      RAISE EXCEPTION 'the address of a user who is not invited cannot change'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'sign_in_addresses_email_frozen';
    END IF;
    IF NEW.released_at IS NOT DISTINCT FROM OLD.released_at THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.released_at IS NOT NULL
     AND (user_status = 'deactivated' AND user_activated_at IS NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'only the address of a cancelled invitation is released'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sign_in_addresses_release';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION identity.guard_replacement_right() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.may_replace_authenticator AND NOT OLD.may_replace_authenticator THEN
    RAISE EXCEPTION 'the right to replace an authenticator is only ever withdrawn'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sessions_replacement_right';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The two helpers are read by the WHEN conditions below, which PostgreSQL evaluates at the moment of the
-- change, not at commit. So a change that both demotes and deactivates the last CEO is seen by whichever
-- statement comes first. They are VOLATILE so that each sees the statements before it.
CREATE FUNCTION identity.user_is_active(id uuid) RETURNS boolean LANGUAGE sql
  SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM identity.users AS u WHERE u.user_id = id AND u.status = 'active')
$$;
--> statement-breakpoint
CREATE FUNCTION identity.user_is_ceo(id uuid) RETURNS boolean LANGUAGE sql
  SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM identity.user_roles AS r WHERE r.user_id = id AND r.role = 'ceo')
$$;
--> statement-breakpoint
-- Deferred to the commit. The exception is the operator's replacement: a CEO the script creates in this
-- same transaction (created_at is the transaction's time, and ledger_app cannot write it).
--
-- It locks the company's guard itself: two transactions that both forgot it could each remove a
-- different CEO and each still see the other's. The use cases already hold that lock.
CREATE FUNCTION identity.require_active_ceo() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM identity.company_guards WHERE company_id = OLD.company_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM identity.users AS u
      JOIN identity.user_roles AS r ON r.company_id = u.company_id AND r.user_id = u.user_id
     WHERE u.company_id = OLD.company_id AND r.role = 'ceo'
       AND (u.status = 'active'
         OR u.status = 'invited' AND u.created_by IS NULL AND u.activated_at IS NULL
            AND u.created_at = pg_catalog.transaction_timestamp())
  ) THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'a company must keep at least one active CEO'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'users_last_active_ceo';
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION identity.refuse_delete() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION identity.guard_deactivated_user() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION identity.guard_columns() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION identity.guard_user_status() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION identity.guard_sign_in_address() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION identity.guard_replacement_right() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION identity.user_is_active(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION identity.user_is_ceo(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION identity.require_active_ceo() FROM PUBLIC;
--> statement-breakpoint
-- Only ledger_app changes a user or a role, and a WHEN condition needs EXECUTE on what it calls.
GRANT EXECUTE ON FUNCTION identity.user_is_active(uuid), identity.user_is_ceo(uuid) TO ledger_app;
--> statement-breakpoint
CREATE TRIGGER users_a_deactivated BEFORE UPDATE ON identity.users
  FOR EACH ROW EXECUTE FUNCTION identity.guard_deactivated_user();
--> statement-breakpoint
CREATE TRIGGER users_b_columns BEFORE UPDATE ON identity.users
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{user_id,company_id,created_by,created_at}', '{activated_at}');
--> statement-breakpoint
CREATE TRIGGER sign_in_addresses_b_columns BEFORE UPDATE ON identity.sign_in_addresses
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{user_id,company_id}', '{released_at}');
--> statement-breakpoint
CREATE TRIGGER address_history_b_columns BEFORE UPDATE ON identity.address_history
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{change_id,company_id,user_id,previous_email,new_email,changed_by,changed_at}', '{}');
--> statement-breakpoint
CREATE TRIGGER credentials_b_columns BEFORE UPDATE ON identity.credentials
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{user_id,company_id}', '{}');
--> statement-breakpoint
CREATE TRIGGER authenticators_b_columns BEFORE UPDATE ON identity.authenticators
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{user_id,company_id}', '{}');
--> statement-breakpoint
CREATE TRIGGER recovery_codes_b_columns BEFORE UPDATE ON identity.recovery_codes
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{code_id,company_id,user_id,code_hash,created_at}', '{used_at,revoked_at}');
--> statement-breakpoint
CREATE TRIGGER sign_in_challenges_b_columns BEFORE UPDATE ON identity.sign_in_challenges
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{challenge_id,company_id,user_id,token_hash,password_set_at,method,enrolled_at,password_checked_at,code_box,code_nonce,code_key_id,created_at,expires_at}', '{ended_at}');
--> statement-breakpoint
CREATE TRIGGER user_roles_b_columns BEFORE UPDATE ON identity.user_roles
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{company_id,user_id}', '{}');
--> statement-breakpoint
CREATE TRIGGER sessions_b_columns BEFORE UPDATE ON identity.sessions
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{session_id,company_id,user_id,tenant_lifecycle_version,created_at,absolute_expires_at}', '{revoked_at,revoke_reason}');
--> statement-breakpoint
CREATE TRIGGER refresh_tokens_b_columns BEFORE UPDATE ON identity.refresh_tokens
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{token_id,company_id,session_id,token_hash,issued_at,expires_at}', '{rotated_at}');
--> statement-breakpoint
CREATE TRIGGER password_tokens_b_columns BEFORE UPDATE ON identity.password_tokens
  FOR EACH ROW EXECUTE FUNCTION identity.guard_columns('{token_id,company_id,user_id,purpose,token_hash,address_hash,created_at,expires_at}', '{used_at,superseded_at}');
--> statement-breakpoint
CREATE TRIGGER users_c_status BEFORE UPDATE ON identity.users
  FOR EACH ROW EXECUTE FUNCTION identity.guard_user_status();
--> statement-breakpoint
CREATE TRIGGER sign_in_addresses_c_rules BEFORE INSERT OR UPDATE ON identity.sign_in_addresses
  FOR EACH ROW EXECUTE FUNCTION identity.guard_sign_in_address();
--> statement-breakpoint
CREATE TRIGGER sessions_c_replacement_right BEFORE UPDATE ON identity.sessions
  FOR EACH ROW EXECUTE FUNCTION identity.guard_replacement_right();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER users_last_active_ceo AFTER UPDATE ON identity.users
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.status = 'active' AND NEW.status <> 'active' AND identity.user_is_ceo(OLD.user_id))
  EXECUTE FUNCTION identity.require_active_ceo();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER user_roles_last_active_ceo AFTER UPDATE ON identity.user_roles
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.role = 'ceo' AND NEW.role <> 'ceo' AND identity.user_is_active(OLD.user_id))
  EXECUTE FUNCTION identity.require_active_ceo();
--> statement-breakpoint
CREATE TRIGGER users_no_delete BEFORE DELETE ON identity.users
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER users_no_truncate BEFORE TRUNCATE ON identity.users
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sign_in_addresses_no_delete BEFORE DELETE ON identity.sign_in_addresses
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sign_in_addresses_no_truncate BEFORE TRUNCATE ON identity.sign_in_addresses
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER address_history_no_delete BEFORE DELETE ON identity.address_history
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER address_history_no_truncate BEFORE TRUNCATE ON identity.address_history
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER credentials_no_delete BEFORE DELETE ON identity.credentials
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER credentials_no_truncate BEFORE TRUNCATE ON identity.credentials
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER authenticators_no_delete BEFORE DELETE ON identity.authenticators
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER authenticators_no_truncate BEFORE TRUNCATE ON identity.authenticators
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER recovery_codes_no_delete BEFORE DELETE ON identity.recovery_codes
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER recovery_codes_no_truncate BEFORE TRUNCATE ON identity.recovery_codes
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sign_in_challenges_no_delete BEFORE DELETE ON identity.sign_in_challenges
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sign_in_challenges_no_truncate BEFORE TRUNCATE ON identity.sign_in_challenges
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER user_roles_no_delete BEFORE DELETE ON identity.user_roles
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER user_roles_no_truncate BEFORE TRUNCATE ON identity.user_roles
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sessions_no_delete BEFORE DELETE ON identity.sessions
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER sessions_no_truncate BEFORE TRUNCATE ON identity.sessions
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER refresh_tokens_no_delete BEFORE DELETE ON identity.refresh_tokens
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER refresh_tokens_no_truncate BEFORE TRUNCATE ON identity.refresh_tokens
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER password_tokens_no_delete BEFORE DELETE ON identity.password_tokens
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER password_tokens_no_truncate BEFORE TRUNCATE ON identity.password_tokens
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER custom_roles_no_delete BEFORE DELETE ON identity.custom_roles
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER custom_roles_no_truncate BEFORE TRUNCATE ON identity.custom_roles
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER user_custom_roles_no_delete BEFORE DELETE ON identity.user_custom_roles
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER user_custom_roles_no_truncate BEFORE TRUNCATE ON identity.user_custom_roles
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER company_guards_no_delete BEFORE DELETE ON identity.company_guards
  FOR EACH ROW EXECUTE FUNCTION identity.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER company_guards_no_truncate BEFORE TRUNCATE ON identity.company_guards
  FOR EACH STATEMENT EXECUTE FUNCTION identity.refuse_delete();
