-- G0-40 fixture (planted file; never compiled, never run).
-- Comments may mention SUPERUSER, session_replication_role or ALTER ROLE ledger_app: they never run.
CREATE ROLE harmless NOSUPERUSER NOBYPASSRLS LOGIN;
CREATE FUNCTION audit.refuse_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'append-only table %.%: % refused', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER audit_entries_no_update_delete BEFORE UPDATE OR DELETE ON audit.audit_entries
  FOR EACH ROW EXECUTE FUNCTION audit.refuse_change();
CREATE TRIGGER audit_entries_no_truncate BEFORE TRUNCATE ON audit.audit_entries
  FOR EACH STATEMENT EXECUTE FUNCTION audit.refuse_change();
CREATE TRIGGER event_log_no_update_delete BEFORE UPDATE OR DELETE ON intelligence.event_log
  FOR EACH ROW EXECUTE FUNCTION audit.refuse_change();
GRANT SELECT ON audit.audit_entries TO ledger_runtime;
GRANT INSERT (company_id, entry_type) ON audit.audit_entries TO ledger_runtime;
GRANT UPDATE (status) ON intelligence.event_outbox TO ledger_worker;
REVOKE UPDATE, DELETE, TRUNCATE ON intelligence.event_log FROM ledger_runtime;
