-- Phase 5 specification sections 3.6 and 3.9. The totals of a payroll record were summed again for every
-- entry written into it, so an export's commit grew with the square of one worker's entries (1.2 seconds
-- for 2,000). Entries are now asked about once for each statement that writes them. The deferred check
-- on payroll_records (0062) stays: it is asked once for each record, when the transaction commits.
--
-- This is not a constraint trigger, which PostgreSQL has only for each row, with no transition table: it
-- cannot be deferred. So a statement may leave a record with fewer entries than it states, which the
-- deferred check refuses at the end; it may not leave one with more, nor with that many and other totals.
-- An entry added after the deferred check was asked early is one too many. It keeps the name of the
-- check it takes over, which is the name a refusal gives.
CREATE FUNCTION financial.enforce_payroll_entries_added() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (
      SELECT 1 FROM (SELECT DISTINCT n.company_id, n.payroll_record_id FROM added AS n) AS a
        JOIN financial.payroll_records AS p
          ON p.company_id = a.company_id AND p.payroll_record_id = a.payroll_record_id
        CROSS JOIN LATERAL (
          SELECT coalesce(pg_catalog.sum(e.worked_seconds), 0) AS worked,
                 coalesce(pg_catalog.sum(e.billable_seconds), 0) AS billable,
                 coalesce(pg_catalog.sum(e.gross_value), 0) AS gross,
                 pg_catalog.count(*) AS entries
            FROM financial.payroll_record_entries AS e
           WHERE e.company_id = p.company_id AND e.payroll_record_id = p.payroll_record_id
        ) AS t
       WHERE t.entries > p.entry_count
          OR (t.entries = p.entry_count
              AND (p.worked_seconds <> t.worked OR p.billable_seconds <> t.billable OR p.gross_value <> t.gross))
    ) THEN
    RAISE EXCEPTION 'a payroll record is the sum of its entries'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_payroll_entries_added() FROM PUBLIC;
--> statement-breakpoint
DROP TRIGGER payroll_records_totals ON financial.payroll_record_entries;
--> statement-breakpoint
CREATE TRIGGER payroll_records_totals AFTER INSERT ON financial.payroll_record_entries
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION financial.enforce_payroll_entries_added();
