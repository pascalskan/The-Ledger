-- Pay follows the hours worked (D-47; Phase 4 specification section 3.11c). The check is generated; the
-- rest is by hand. A database that holds a price lowered under the old rule stops here: a financial
-- record would hold the old figure, and rewriting the frozen price would hide the difference.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM review.timesheet_pricing
              WHERE gross_value <> round(rate * worked_seconds / 3600, 2)) THEN
    RAISE EXCEPTION 'review.timesheet_pricing holds a gross value that is not rate times hours worked';
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "review"."timesheet_pricing" DROP CONSTRAINT "timesheet_pricing_gross_check";--> statement-breakpoint
ALTER TABLE "review"."timesheet_pricing" ADD CONSTRAINT "timesheet_pricing_gross_check" CHECK (gross_value = round(rate * worked_seconds / 3600, 2));
--> statement-breakpoint
REVOKE UPDATE (gross_value) ON review.timesheet_pricing FROM ledger_app;
--> statement-breakpoint
-- The one change of a price is the billable time and its reason: the gross value is frozen.
CREATE OR REPLACE FUNCTION review.enforce_pricing_rules() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
DECLARE
  mutable constant text[] := '{billable_seconds,billable_adjustment_reason}';
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = OLD.company_id AND h.submission_id = OLD.submission_id AND h.status = 'pending_review'
    ) THEN
    RAISE EXCEPTION 'the price of a decided or withdrawn submission cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF pg_catalog.to_jsonb(NEW) - mutable IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - mutable THEN
    RAISE EXCEPTION 'the frozen price cannot change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.billable_seconds <> OLD.worked_seconds OR (NEW.billable_seconds < OLD.billable_seconds) IS NOT TRUE THEN
    RAISE EXCEPTION 'billable time is only lowered, and once'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
