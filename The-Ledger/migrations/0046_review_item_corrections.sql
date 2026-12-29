-- Corrections on top (Phase 4 specification section 3.7a, job M3e): the table, then by hand the keys out of the
-- schema, the grants and the rules.
CREATE TABLE "review"."item_corrections" (
	"correction_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"correction_no" integer NOT NULL,
	"corrected_by" uuid NOT NULL,
	"reason" text NOT NULL,
	"changes" jsonb NOT NULL,
	"corrected_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "item_corrections_pkey" PRIMARY KEY("company_id","correction_id"),
	CONSTRAINT "item_corrections_sequence_key" UNIQUE("company_id","submission_id","correction_no"),
	CONSTRAINT "item_corrections_no_check" CHECK (correction_no BETWEEN 1 AND 100),
	CONSTRAINT "item_corrections_reason_check" CHECK (length(reason) BETWEEN 1 AND 1000 AND reason = btrim(reason) AND reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]' AND length(reason) >= 10),
	CONSTRAINT "item_corrections_changes_check" CHECK (CASE WHEN jsonb_typeof(changes) = 'array' THEN jsonb_array_length(changes) BETWEEN 1 AND 50 ELSE false END)
);
--> statement-breakpoint
ALTER TABLE "review"."item_corrections" ADD CONSTRAINT "item_corrections_submission_id_fkey" FOREIGN KEY ("company_id","submission_id") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE review.item_corrections ADD CONSTRAINT item_corrections_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE review.item_corrections ADD CONSTRAINT item_corrections_corrected_by_fkey
  FOREIGN KEY (company_id, corrected_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
REVOKE ALL ON review.item_corrections FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON review.item_corrections TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, correction_id, submission_id, correction_no, corrected_by, reason, changes)
  ON review.item_corrections TO ledger_app;
--> statement-breakpoint
-- A correction is of a decided item: a rejected one, or an approved report, whose text is no money record. Nobody
-- corrects their own, as sender or as the author of the work.
CREATE FUNCTION review.enforce_item_correction() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM review.submissions AS h
       WHERE h.company_id = NEW.company_id AND h.submission_id = NEW.submission_id
         AND (h.status = 'rejected' OR (h.status = 'approved' AND h.submission_type = 'report'))
         AND NEW.corrected_by <> h.submitter_id
         AND NEW.corrected_by IS DISTINCT FROM h.work_of
    ) THEN
    RAISE EXCEPTION 'a correction is of a decided item, by someone other than its sender and author'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER item_corrections_insert_rule BEFORE INSERT ON review.item_corrections
  FOR EACH ROW EXECUTE FUNCTION review.enforce_item_correction();
--> statement-breakpoint
CREATE TRIGGER item_corrections_no_update BEFORE UPDATE ON review.item_corrections
  FOR EACH ROW EXECUTE FUNCTION review.refuse_update();
--> statement-breakpoint
CREATE TRIGGER item_corrections_no_delete BEFORE DELETE ON review.item_corrections
  FOR EACH ROW EXECUTE FUNCTION review.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER item_corrections_no_truncate BEFORE TRUNCATE ON review.item_corrections
  FOR EACH STATEMENT EXECUTE FUNCTION review.refuse_delete();
