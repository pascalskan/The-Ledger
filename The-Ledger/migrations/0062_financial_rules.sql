-- Financial database rules of part 5.1 (Phase 5 specification section 3.9). Custom migration. The use
-- cases check every rule first; these triggers are the net under them, for direct SQL by any role. Every
-- refusal is SQLSTATE 42501 with the trigger's name, a fixed message and no row value. No function asks
-- anyone's role (D-43). A child whose header or payroll record is not there is refused: a key is asked
-- only at the end of the statement, so one statement could write the child first and its parent after.
CREATE FUNCTION financial.refuse_delete() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'rows of %.% are never deleted', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
END $$;
--> statement-breakpoint
CREATE FUNCTION financial.refuse_update() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'rows of %.% never change', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
END $$;
--> statement-breakpoint
-- Invariant 1: a record is written only by the transaction that approves its submission.
CREATE FUNCTION financial.enforce_record_approved() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  s record;
BEGIN
  SELECT h.status, h.decided_xact, h.decided_by, h.decided_at, h.job_id, h.submitter_id, h.work_of,
         h.is_direct, h.submission_type
    INTO s FROM review.submissions AS h
   WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id;
  IF s.status IS DISTINCT FROM 'approved'
    OR s.decided_xact IS DISTINCT FROM pg_catalog.pg_current_xact_id()
    OR s.decided_by IS DISTINCT FROM NEW.approved_by
    OR s.decided_at IS DISTINCT FROM NEW.approved_at
    OR s.job_id IS DISTINCT FROM NEW.job_id
    OR NEW.worker_id IS DISTINCT FROM (CASE WHEN s.is_direct THEN NULL ELSE coalesce(s.work_of, s.submitter_id) END)
    OR (CASE s.submission_type
         WHEN 'timesheet' THEN NEW.record_type = 'timesheet_entry'
         WHEN 'expense' THEN NEW.record_type IN ('expense_entry', 'invoice_line_item')
         WHEN 'report' THEN NEW.record_type IN ('inventory_mutation', 'equipment_usage_record')
       END) IS NOT TRUE THEN
    RAISE EXCEPTION 'a record is made only from a submission this transaction approved'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  NEW.submitted_by := s.submitter_id;
  NEW.is_direct := s.is_direct;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Section 3.9: a record holds what was approved (INV5-02). One function for each kind.
CREATE FUNCTION financial.enforce_timesheet_source() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  h record;
BEGIN
  SELECT r.submission_id, r.line_no, r.amount, r.currency INTO h FROM financial.records AS r
   WHERE r.company_id = NEW.company_id AND r.record_id = NEW.record_id AND r.record_type = 'timesheet_entry';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the header of a record is written before the row of its kind'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS s
        JOIN review.timesheet_submissions AS t ON t.company_id = s.company_id AND t.submission_id = s.submission_id
        JOIN review.timesheet_pricing AS p ON p.company_id = s.company_id AND p.submission_id = s.submission_id
       WHERE s.company_id = NEW.company_id AND s.submission_id = h.submission_id
         AND NEW.shift_id = s.shift_id
         AND NEW.started_at = t.started_at AND NEW.ended_at = t.ended_at
         AND NEW.work_date = (t.started_at AT TIME ZONE 'Europe/London')::date
         AND NEW.break_minutes = t.break_minutes AND NEW.pm_closed = t.pm_closed
         AND NEW.worked_seconds = t.worked_seconds AND NEW.billable_seconds = p.billable_seconds
         AND NEW.rate = p.rate AND NEW.rate_source = p.rate_source
         AND NEW.billable_adjustment_reason IS NOT DISTINCT FROM p.billable_adjustment_reason
         AND h.amount = p.gross_value AND h.amount = pg_catalog.round(p.rate * t.worked_seconds / 3600, 2)
         AND h.currency = p.rate_currency
    ) THEN
    RAISE EXCEPTION 'a timesheet entry holds the approved hours and price'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION financial.enforce_expense_source() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  h record;
BEGIN
  SELECT r.submission_id, r.line_no, r.amount, r.currency INTO h FROM financial.records AS r
   WHERE r.company_id = NEW.company_id AND r.record_id = NEW.record_id AND r.record_type = 'expense_entry';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the header of a record is written before the row of its kind'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM review.expense_submissions AS e
       WHERE e.company_id = NEW.company_id AND e.submission_id = h.submission_id
         AND NEW.category = e.category AND NEW.date_incurred = e.date_incurred
         AND NEW.description = e.description AND NEW.billable_to_client = e.billable_to_client
         AND NEW.receipt_override_reason IS NOT DISTINCT FROM e.receipt_override_reason
         AND NEW.direct_reason IS NOT DISTINCT FROM e.direct_reason
         AND h.amount = e.amount AND h.currency = e.currency
         -- The receipt is the submission's file, once its bytes arrived; else there is none.
         AND CASE WHEN NEW.receipt_file_id IS NULL THEN NOT EXISTS (
               SELECT 1 FROM review.files AS f
                WHERE f.company_id = e.company_id AND f.submission_id = e.submission_id
                  AND f.purpose = 'receipt' AND f.uploaded_at IS NOT NULL)
             ELSE EXISTS (
               SELECT 1 FROM review.files AS f
                WHERE f.company_id = e.company_id AND f.submission_id = e.submission_id
                  AND f.purpose = 'receipt' AND f.uploaded_at IS NOT NULL AND f.file_id = NEW.receipt_file_id)
             END
    ) THEN
    RAISE EXCEPTION 'an expense entry holds the approved cost'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION financial.enforce_mutation_source() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  h record;
BEGIN
  SELECT r.submission_id, r.line_no, r.amount, r.currency INTO h FROM financial.records AS r
   WHERE r.company_id = NEW.company_id AND r.record_id = NEW.record_id AND r.record_type = 'inventory_mutation';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the header of a record is written before the row of its kind'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM review.report_stock_lines AS l
       WHERE l.company_id = NEW.company_id AND l.submission_id = h.submission_id AND l.line_no = h.line_no
         AND NEW.stock_item_id = l.stock_item_id AND NEW.quantity = l.quantity AND NEW.unit = l.unit
         AND h.amount = pg_catalog.round(NEW.quantity * NEW.unit_cost, 2) AND h.currency = 'GBP'
    ) THEN
    RAISE EXCEPTION 'a stock record holds its report line and its cost'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION financial.enforce_usage_source() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  h record;
BEGIN
  SELECT r.submission_id, r.line_no, r.amount, r.currency INTO h FROM financial.records AS r
   WHERE r.company_id = NEW.company_id AND r.record_id = NEW.record_id AND r.record_type = 'equipment_usage_record';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the header of a record is written before the row of its kind'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM review.report_equipment_lines AS l
       WHERE l.company_id = NEW.company_id AND l.submission_id = h.submission_id AND l.line_no = h.line_no
         AND NEW.asset_id = l.asset_id AND NEW.duration_minutes = l.duration_minutes
         AND h.amount = CASE NEW.cost_model
               WHEN 'per_hour' THEN pg_catalog.round(NEW.duration_minutes * NEW.cost_rate / 60, 2)
               WHEN 'per_use' THEN NEW.cost_rate
             END
         AND h.currency = 'GBP'
    ) THEN
    RAISE EXCEPTION 'an equipment record holds its report line and its cost'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION financial.enforce_line_source() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  h record;
BEGIN
  SELECT r.submission_id, r.line_no, r.amount, r.currency INTO h FROM financial.records AS r
   WHERE r.company_id = NEW.company_id AND r.record_id = NEW.record_id AND r.record_type = 'invoice_line_item';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the header of a record is written before the row of its kind'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM financial.records AS r
        JOIN review.expense_submissions AS e
          ON e.company_id = r.company_id AND e.submission_id = r.submission_id
       WHERE r.company_id = NEW.company_id AND r.record_id = NEW.source_record_id
         AND r.record_type = 'expense_entry' AND r.submission_id = h.submission_id
         AND e.billable_to_client
         AND NEW.description = e.description AND h.amount = e.amount AND h.currency = e.currency
    ) THEN
    RAISE EXCEPTION 'a client charge is that of its billable cost'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Asked at commit: a header never stands without the row of its kind.
CREATE FUNCTION financial.enforce_child_present() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT (CASE NEW.record_type
    WHEN 'timesheet_entry' THEN EXISTS (SELECT 1 FROM financial.timesheet_entries AS c
      WHERE c.company_id = NEW.company_id AND c.record_id = NEW.record_id)
    WHEN 'expense_entry' THEN EXISTS (SELECT 1 FROM financial.expense_entries AS c
      WHERE c.company_id = NEW.company_id AND c.record_id = NEW.record_id)
    WHEN 'inventory_mutation' THEN EXISTS (SELECT 1 FROM financial.inventory_mutations AS c
      WHERE c.company_id = NEW.company_id AND c.record_id = NEW.record_id)
    WHEN 'equipment_usage_record' THEN EXISTS (SELECT 1 FROM financial.equipment_usage_records AS c
      WHERE c.company_id = NEW.company_id AND c.record_id = NEW.record_id)
    WHEN 'invoice_line_item' THEN EXISTS (SELECT 1 FROM financial.invoice_line_items AS c
      WHERE c.company_id = NEW.company_id AND c.record_id = NEW.record_id)
    ELSE false
  END) THEN
    RAISE EXCEPTION 'a record needs the row of its kind'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Invariant 2: only the status of a record changes, and only with a correction of this transaction.
CREATE FUNCTION financial.enforce_status_only() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF pg_catalog.to_jsonb(NEW) - 'status' IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'status' OR NOT EXISTS (
      SELECT 1 FROM (
        SELECT c.kind, c.created_xact FROM financial.correction_records AS c
         WHERE c.company_id = NEW.company_id AND c.record_id = NEW.record_id
         ORDER BY c.sequence DESC LIMIT 1
      ) AS latest
       WHERE latest.created_xact = pg_catalog.pg_current_xact_id()
         AND NEW.status = CASE latest.kind WHEN 'void' THEN 'voided' ELSE 'adjusted' END
    ) THEN
    RAISE EXCEPTION 'a record changes only in status, with its correction'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- A request's content never changes and it is decided once. Nobody asks or decides on their own work, nor
-- asks on a cost they entered (D-36); a client charge is left to the code (D-49).
CREATE FUNCTION financial.enforce_request_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{status,decided_by,decided_at,decision_note,decided_xact}';
  r record;
BEGIN
  SELECT x.record_type, x.worker_id, x.submitted_by INTO r FROM financial.records AS x
   WHERE x.company_id = NEW.company_id AND x.record_id = NEW.record_id;
  IF TG_OP = 'INSERT' THEN
    IF r.record_type IS NULL THEN
      RAISE EXCEPTION 'a request names a record that is there'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
    END IF;
    IF NEW.status IS DISTINCT FROM 'pending' OR NEW.decided_xact IS NOT NULL THEN
      RAISE EXCEPTION 'a request starts as pending'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
    END IF;
    -- A void states nothing, and an adjustment only what its record's type states (section 4.7).
    IF (NEW.kind = 'void' AND pg_catalog.num_nonnulls(NEW.new_quantity, NEW.new_worked_seconds,
          NEW.new_unit_value, NEW.new_amount, NEW.new_category, NEW.new_date_incurred, NEW.new_description) > 0)
      OR (NEW.new_worked_seconds IS NOT NULL AND r.record_type <> 'timesheet_entry')
      OR (pg_catalog.num_nonnulls(NEW.new_quantity, NEW.new_unit_value) > 0
          AND r.record_type IN ('expense_entry', 'invoice_line_item'))
      OR (NEW.new_amount IS NOT NULL AND r.record_type NOT IN ('expense_entry', 'invoice_line_item')) THEN
      RAISE EXCEPTION 'a request states only the values of its record'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
    END IF;
    IF r.record_type IN ('timesheet_entry', 'equipment_usage_record')
      AND NEW.new_quantity <> pg_catalog.trunc(NEW.new_quantity) THEN
      RAISE EXCEPTION 'billable seconds and minutes are whole numbers'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
    END IF;
    IF (NEW.new_category IS NOT NULL OR NEW.new_date_incurred IS NOT NULL OR NEW.new_description IS NOT NULL)
      AND (NEW.kind <> 'adjustment' OR r.record_type <> 'expense_entry') THEN
      RAISE EXCEPTION 'only an adjustment of an expense entry states its facts'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
    END IF;
    IF r.record_type <> 'invoice_line_item' AND (NEW.requested_by = r.worker_id OR NEW.requested_by = r.submitted_by) THEN
      RAISE EXCEPTION 'nobody asks to correct their own item'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
  END IF;
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'what was asked cannot change'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF OLD.status <> 'pending' OR NEW.status NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'a request is decided once'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF r.record_type <> 'invoice_line_item' AND NEW.decided_by = r.worker_id THEN
    RAISE EXCEPTION 'nobody decides on their own item'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  IF NEW.status = 'approved' THEN
    NEW.decided_xact := pg_catalog.pg_current_xact_id();
  ELSIF NEW.decided_xact IS NOT NULL THEN
    RAISE EXCEPTION 'only an approval names its transaction'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Section 3.9: a correction record is what its approved request makes of the record's current state.
CREATE FUNCTION financial.enforce_correction_matches_request() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  q record;
  r record;
  prior record;
  amount numeric;
  quantity numeric;
  unit_value numeric;
  worked numeric;
  model text;
  category text;
  incurred date;
  description text;
BEGIN
  SELECT * INTO q FROM financial.correction_requests AS x
   WHERE x.company_id = NEW.company_id AND x.request_id = NEW.request_id;
  SELECT * INTO r FROM financial.records AS x
   WHERE x.company_id = NEW.company_id AND x.record_id = NEW.record_id;
  SELECT * INTO prior FROM financial.correction_records AS x
   WHERE x.company_id = NEW.company_id AND x.record_id = NEW.record_id
   ORDER BY x.sequence DESC LIMIT 1;
  IF q.status IS DISTINCT FROM 'approved'
    OR q.decided_xact IS DISTINCT FROM pg_catalog.pg_current_xact_id()
    OR q.decided_by IS DISTINCT FROM NEW.approved_by
    OR q.decided_at IS DISTINCT FROM NEW.approved_at
    OR q.record_id IS DISTINCT FROM NEW.record_id
    OR q.kind IS DISTINCT FROM NEW.kind
    OR r.job_id IS DISTINCT FROM NEW.job_id
    OR r.currency IS DISTINCT FROM NEW.currency
    OR NEW.sequence IS DISTINCT FROM coalesce(prior.sequence, 0) + 1
    OR NEW.sequence IS DISTINCT FROM q.base_sequence + 1 THEN
    RAISE EXCEPTION 'a correction is that of a request this transaction approved'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;

  -- The current state: the record's own values, or those of its latest correction.
  IF r.record_type = 'timesheet_entry' THEN
    SELECT c.billable_seconds, c.rate, c.worked_seconds INTO quantity, unit_value, worked
      FROM financial.timesheet_entries AS c WHERE c.company_id = r.company_id AND c.record_id = r.record_id;
  ELSIF r.record_type = 'inventory_mutation' THEN
    SELECT c.quantity, c.unit_cost INTO quantity, unit_value
      FROM financial.inventory_mutations AS c WHERE c.company_id = r.company_id AND c.record_id = r.record_id;
  ELSIF r.record_type = 'equipment_usage_record' THEN
    SELECT c.duration_minutes, c.cost_rate, c.cost_model INTO quantity, unit_value, model
      FROM financial.equipment_usage_records AS c WHERE c.company_id = r.company_id AND c.record_id = r.record_id;
  ELSIF r.record_type = 'expense_entry' THEN
    SELECT c.category, c.date_incurred, c.description INTO category, incurred, description
      FROM financial.expense_entries AS c WHERE c.company_id = r.company_id AND c.record_id = r.record_id;
  END IF;
  amount := r.amount;
  IF prior.sequence IS NOT NULL THEN
    amount := prior.corrected_amount;
    quantity := prior.corrected_quantity;
    unit_value := prior.corrected_unit_value;
    worked := prior.corrected_worked_seconds;
    category := prior.corrected_category;
    incurred := prior.corrected_date_incurred;
    description := prior.corrected_description;
  END IF;
  IF NEW.previous_amount IS DISTINCT FROM amount THEN
    RAISE EXCEPTION 'a correction starts from the current amount'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;

  -- A voided record is not voided again, and is put back only with its quantity or amount stated anew.
  IF prior.kind = 'void' AND (NEW.kind = 'void' OR CASE r.record_type
      WHEN 'timesheet_entry' THEN q.new_worked_seconds IS NULL OR q.new_quantity IS NULL
      WHEN 'inventory_mutation' THEN q.new_quantity IS NULL
      WHEN 'equipment_usage_record' THEN q.new_quantity IS NULL
      ELSE q.new_amount IS NULL
    END) THEN
    RAISE EXCEPTION 'a voided record is put back with its quantity or amount, and not voided twice'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;

  IF NEW.kind = 'void' THEN
    -- No formula: everything counted is zero, and the unit value stays.
    amount := 0;
    IF quantity IS NOT NULL THEN
      quantity := 0;
    END IF;
    IF worked IS NOT NULL THEN
      worked := 0;
    END IF;
  ELSIF r.record_type = 'timesheet_entry' THEN
    -- A raise takes billable time with it where the two are equal now (D-47).
    quantity := coalesce(q.new_quantity, CASE
      WHEN q.new_worked_seconds > worked AND quantity = worked THEN q.new_worked_seconds ELSE quantity END);
    worked := coalesce(q.new_worked_seconds, worked);
    unit_value := coalesce(q.new_unit_value, unit_value);
    amount := pg_catalog.round(unit_value * worked / 3600, 2);
  ELSIF r.record_type IN ('inventory_mutation', 'equipment_usage_record') THEN
    quantity := coalesce(q.new_quantity, quantity);
    unit_value := coalesce(q.new_unit_value, unit_value);
    amount := pg_catalog.round(CASE
      WHEN r.record_type = 'inventory_mutation' THEN quantity * unit_value
      WHEN model = 'per_use' THEN unit_value
      ELSE quantity * unit_value / 60
    END, 2);
  ELSE
    amount := coalesce(q.new_amount, amount);
    category := coalesce(q.new_category, category);
    incurred := coalesce(q.new_date_incurred, incurred);
    description := coalesce(q.new_description, description);
  END IF;

  IF NEW.corrected_amount IS DISTINCT FROM amount
    OR NEW.corrected_quantity IS DISTINCT FROM quantity
    OR NEW.corrected_unit_value IS DISTINCT FROM unit_value
    OR NEW.corrected_worked_seconds IS DISTINCT FROM worked
    OR NEW.corrected_category IS DISTINCT FROM category
    OR NEW.corrected_date_incurred IS DISTINCT FROM incurred
    OR NEW.corrected_description IS DISTINCT FROM description THEN
    RAISE EXCEPTION 'a correction holds what its request makes of the record'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Asked at commit: an approved request has its correction record.
CREATE FUNCTION financial.enforce_request_applied() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM financial.correction_records AS c
       WHERE c.company_id = NEW.company_id AND c.request_id = NEW.request_id
    ) THEN
    RAISE EXCEPTION 'an approved request has its correction record'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Asked at commit: a corrected record's status is what its latest correction says.
CREATE FUNCTION financial.enforce_status_applied() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM financial.records AS r
        CROSS JOIN LATERAL (
          SELECT c.kind FROM financial.correction_records AS c
           WHERE c.company_id = r.company_id AND c.record_id = r.record_id
           ORDER BY c.sequence DESC LIMIT 1
        ) AS latest
       WHERE r.company_id = NEW.company_id AND r.record_id = NEW.record_id
         AND r.status = CASE latest.kind WHEN 'void' THEN 'voided' ELSE 'adjusted' END
    ) THEN
    RAISE EXCEPTION 'a corrected record has the status of its latest correction'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- INV5-04 and section 3.9: an entry joins an export only in the transaction that makes it, as it is now.
CREATE FUNCTION financial.enforce_payroll_entry() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  made record;
BEGIN
  SELECT p.worker_id, p.classification, x.period_end, x.created_xact INTO made
    FROM financial.payroll_records AS p
    JOIN financial.payroll_exports AS x ON x.company_id = p.company_id AND x.export_id = p.export_id
   WHERE p.company_id = NEW.company_id AND p.payroll_record_id = NEW.payroll_record_id;
  IF made.created_xact IS DISTINCT FROM pg_catalog.pg_current_xact_id() OR NOT EXISTS (
      SELECT 1 FROM financial.records AS r
        JOIN financial.timesheet_entries AS t ON t.company_id = r.company_id AND t.record_id = r.record_id
        LEFT JOIN LATERAL (
          SELECT c.sequence, c.corrected_amount, c.corrected_quantity, c.corrected_worked_seconds
            FROM financial.correction_records AS c
           WHERE c.company_id = r.company_id AND c.record_id = r.record_id
           ORDER BY c.sequence DESC LIMIT 1
        ) AS latest ON true
       WHERE r.company_id = NEW.company_id AND r.record_id = NEW.record_id
         AND r.worker_id = made.worker_id AND t.classification = made.classification
         AND r.status <> 'voided' AND t.work_date <= made.period_end
         AND NEW.worked_seconds = coalesce(latest.corrected_worked_seconds, t.worked_seconds)
         AND NEW.billable_seconds = coalesce(latest.corrected_quantity, t.billable_seconds)
         AND NEW.gross_value = coalesce(latest.corrected_amount, r.amount)
         AND NEW.correction_sequence = coalesce(latest.sequence, 0)
    ) THEN
    RAISE EXCEPTION 'an export takes an entry of its own, as the entry is now'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION financial.enforce_payroll_totals() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (
      SELECT 1 FROM financial.payroll_records AS p
        CROSS JOIN LATERAL (
          SELECT coalesce(pg_catalog.sum(e.worked_seconds), 0) AS worked,
                 coalesce(pg_catalog.sum(e.billable_seconds), 0) AS billable,
                 coalesce(pg_catalog.sum(e.gross_value), 0) AS gross,
                 pg_catalog.count(*) AS entries
            FROM financial.payroll_record_entries AS e
           WHERE e.company_id = p.company_id AND e.payroll_record_id = p.payroll_record_id
        ) AS t
       WHERE p.company_id = NEW.company_id AND p.payroll_record_id = NEW.payroll_record_id
         AND (p.worked_seconds <> t.worked OR p.billable_seconds <> t.billable
              OR p.gross_value <> t.gross OR p.entry_count <> t.entries)
    ) THEN
    RAISE EXCEPTION 'a payroll record is the sum of its entries'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.refuse_delete() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.refuse_update() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_record_approved() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_timesheet_source() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_expense_source() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_mutation_source() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_usage_source() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_line_source() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_child_present() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_status_only() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_request_rules() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_correction_matches_request() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_request_applied() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_status_applied() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_payroll_entry() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION financial.enforce_payroll_totals() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER records_approved_only BEFORE INSERT ON financial.records
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_record_approved();
--> statement-breakpoint
CREATE TRIGGER timesheet_entries_matches_source BEFORE INSERT ON financial.timesheet_entries
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_timesheet_source();
--> statement-breakpoint
CREATE TRIGGER expense_entries_matches_source BEFORE INSERT ON financial.expense_entries
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_expense_source();
--> statement-breakpoint
CREATE TRIGGER inventory_mutations_matches_source BEFORE INSERT ON financial.inventory_mutations
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_mutation_source();
--> statement-breakpoint
CREATE TRIGGER equipment_usage_records_matches_source BEFORE INSERT ON financial.equipment_usage_records
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_usage_source();
--> statement-breakpoint
CREATE TRIGGER invoice_line_items_matches_source BEFORE INSERT ON financial.invoice_line_items
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_line_source();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER records_child_present AFTER INSERT ON financial.records
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION financial.enforce_child_present();
--> statement-breakpoint
CREATE TRIGGER records_status_only BEFORE UPDATE ON financial.records
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_status_only();
--> statement-breakpoint
CREATE TRIGGER correction_requests_rules BEFORE INSERT OR UPDATE ON financial.correction_requests
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_request_rules();
--> statement-breakpoint
CREATE TRIGGER correction_records_match_request BEFORE INSERT ON financial.correction_records
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_correction_matches_request();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER correction_requests_applied AFTER UPDATE ON financial.correction_requests
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'approved')
  EXECUTE FUNCTION financial.enforce_request_applied();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER correction_requests_applied AFTER INSERT ON financial.correction_records
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION financial.enforce_status_applied();
--> statement-breakpoint
CREATE TRIGGER payroll_record_entries_rules BEFORE INSERT ON financial.payroll_record_entries
  FOR EACH ROW EXECUTE FUNCTION financial.enforce_payroll_entry();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER payroll_records_totals AFTER INSERT ON financial.payroll_records
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION financial.enforce_payroll_totals();
--> statement-breakpoint
-- Asked after an entry too: a check asked early would miss a later one.
CREATE CONSTRAINT TRIGGER payroll_records_totals AFTER INSERT ON financial.payroll_record_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION financial.enforce_payroll_totals();
--> statement-breakpoint
CREATE TRIGGER timesheet_entries_no_update BEFORE UPDATE ON financial.timesheet_entries
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_update();
--> statement-breakpoint
CREATE TRIGGER expense_entries_no_update BEFORE UPDATE ON financial.expense_entries
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_update();
--> statement-breakpoint
CREATE TRIGGER inventory_mutations_no_update BEFORE UPDATE ON financial.inventory_mutations
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_update();
--> statement-breakpoint
CREATE TRIGGER equipment_usage_records_no_update BEFORE UPDATE ON financial.equipment_usage_records
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_update();
--> statement-breakpoint
CREATE TRIGGER invoice_line_items_no_update BEFORE UPDATE ON financial.invoice_line_items
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_update();
--> statement-breakpoint
CREATE TRIGGER correction_records_no_update BEFORE UPDATE ON financial.correction_records
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_update();
--> statement-breakpoint
CREATE TRIGGER payroll_exports_no_update BEFORE UPDATE ON financial.payroll_exports
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_update();
--> statement-breakpoint
CREATE TRIGGER payroll_records_no_update BEFORE UPDATE ON financial.payroll_records
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_update();
--> statement-breakpoint
CREATE TRIGGER payroll_record_entries_no_update BEFORE UPDATE ON financial.payroll_record_entries
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_update();
--> statement-breakpoint
CREATE TRIGGER records_no_delete BEFORE DELETE ON financial.records
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER records_no_truncate BEFORE TRUNCATE ON financial.records
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER timesheet_entries_no_delete BEFORE DELETE ON financial.timesheet_entries
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER timesheet_entries_no_truncate BEFORE TRUNCATE ON financial.timesheet_entries
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER expense_entries_no_delete BEFORE DELETE ON financial.expense_entries
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER expense_entries_no_truncate BEFORE TRUNCATE ON financial.expense_entries
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER inventory_mutations_no_delete BEFORE DELETE ON financial.inventory_mutations
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER inventory_mutations_no_truncate BEFORE TRUNCATE ON financial.inventory_mutations
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER equipment_usage_records_no_delete BEFORE DELETE ON financial.equipment_usage_records
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER equipment_usage_records_no_truncate BEFORE TRUNCATE ON financial.equipment_usage_records
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER invoice_line_items_no_delete BEFORE DELETE ON financial.invoice_line_items
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER invoice_line_items_no_truncate BEFORE TRUNCATE ON financial.invoice_line_items
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER correction_requests_no_delete BEFORE DELETE ON financial.correction_requests
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER correction_requests_no_truncate BEFORE TRUNCATE ON financial.correction_requests
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER correction_records_no_delete BEFORE DELETE ON financial.correction_records
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER correction_records_no_truncate BEFORE TRUNCATE ON financial.correction_records
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER payroll_exports_no_delete BEFORE DELETE ON financial.payroll_exports
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER payroll_exports_no_truncate BEFORE TRUNCATE ON financial.payroll_exports
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER payroll_records_no_delete BEFORE DELETE ON financial.payroll_records
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER payroll_records_no_truncate BEFORE TRUNCATE ON financial.payroll_records
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER payroll_record_entries_no_delete BEFORE DELETE ON financial.payroll_record_entries
  FOR EACH ROW EXECUTE FUNCTION financial.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER payroll_record_entries_no_truncate BEFORE TRUNCATE ON financial.payroll_record_entries
  FOR EACH STATEMENT EXECUTE FUNCTION financial.refuse_delete();
