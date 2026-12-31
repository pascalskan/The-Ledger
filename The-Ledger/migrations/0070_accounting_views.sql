-- Phase 6 specification section 3.4. Custom migration: the two views the worker reads in financial, and no
-- right on any table. They run with the owner's rights, so the reader needs none on the tables. Without
-- app.company_id they show nothing; security_barrier keeps a reader's condition from seeing other rows.
-- The latest correction is written once, in the first view. Its ORDER BY is for the plan alone, so that a
-- page looks up the corrections of its own rows only: every read states its own order.
CREATE VIEW financial.accounting_expenses WITH (security_barrier = true) AS
SELECT r.company_id, r.record_id, r.job_id, r.currency,
       coalesce(c.corrected_amount, r.amount) AS amount,
       (r.status = 'voided') AS voided,
       coalesce(c.sequence, 0) AS sequence,
       c.correction_id,
       coalesce(c.corrected_date_incurred, e.date_incurred) AS entry_date,
       coalesce(c.corrected_category, e.category) AS category,
       r.approved_at
  FROM financial.records AS r
  JOIN financial.expense_entries AS e ON e.company_id = r.company_id AND e.record_id = r.record_id
  LEFT JOIN LATERAL (
    SELECT x.correction_id, x.sequence, x.corrected_amount, x.corrected_date_incurred, x.corrected_category
      FROM financial.correction_records AS x
     WHERE x.company_id = r.company_id AND x.record_id = r.record_id
     ORDER BY x.sequence DESC LIMIT 1) AS c ON true
 WHERE r.record_type = 'expense_entry'
   AND r.company_id = nullif(current_setting('app.company_id', true), '')::uuid
 ORDER BY r.approved_at, r.record_id;
--> statement-breakpoint
CREATE VIEW financial.accounting_expense_changes WITH (security_barrier = true) AS
SELECT c.company_id, c.record_id, c.correction_id, c.approved_at
  FROM financial.correction_records AS c
 WHERE c.company_id = nullif(current_setting('app.company_id', true), '')::uuid
   AND EXISTS (
     SELECT 1 FROM financial.expense_entries AS e
      WHERE e.company_id = c.company_id AND e.record_id = c.record_id);
--> statement-breakpoint
REVOKE ALL ON financial.accounting_expenses, financial.accounting_expense_changes FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA financial TO ledger_worker;
--> statement-breakpoint
GRANT SELECT ON financial.accounting_expenses, financial.accounting_expense_changes TO ledger_app, ledger_worker;
