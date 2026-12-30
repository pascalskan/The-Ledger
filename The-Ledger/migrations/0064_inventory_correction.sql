-- Phase 4a specification section 4.16, Phase 5 part 5.4. The correction movement: its column, checks and
-- unique key, the key to the correction record and the worker's grant of the column. It also takes the
-- worker's read of the audit log (Phase 5 section 11.3): audit entries hold prices and pay, and the
-- worker only writes them.
ALTER TABLE "inventory"."stock_movements" DROP CONSTRAINT "stock_movements_kind_check";--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" DROP CONSTRAINT "stock_movements_sign_check";--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" DROP CONSTRAINT "stock_movements_usage_check";--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" DROP CONSTRAINT "stock_movements_note_check";--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD COLUMN "source_correction_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_movements_correction_key" ON "inventory"."stock_movements" USING btree ("company_id","source_correction_id") WHERE source_correction_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_correction_check" CHECK ((source_correction_id IS NOT NULL) = (kind = 'correction'));--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_kind_check" CHECK (kind IN ('usage','replenishment','transfer_out','transfer_in','writeoff','correction'));--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_sign_check" CHECK (quantity <> 0 AND quantity <> 'NaN' AND (kind = 'correction' OR (kind IN ('usage','transfer_out','writeoff')) = (quantity < 0)));--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_usage_check" CHECK (num_nonnulls(job_id, worker_id, submission_id) = CASE WHEN kind IN ('usage','correction') THEN 3 ELSE 0 END AND (source_mutation_id IS NOT NULL) = (kind = 'usage') AND (recorded_by IS NULL) = (kind IN ('usage','correction')));--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_note_check" CHECK ((kind <> 'writeoff' OR note IS NOT NULL) AND (kind NOT IN ('usage','correction') OR note IS NULL) AND length(note) BETWEEN 1 AND 500 AND note = btrim(note) AND note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]');
--> statement-breakpoint
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_source_correction_id_fkey
  FOREIGN KEY (company_id, source_correction_id) REFERENCES financial.correction_records(company_id, correction_id)
  ON DELETE RESTRICT;
--> statement-breakpoint
GRANT INSERT (source_correction_id) ON inventory.stock_movements TO ledger_worker;
--> statement-breakpoint
REVOKE SELECT ON audit.audit_entries FROM ledger_runtime;
--> statement-breakpoint
GRANT SELECT ON audit.audit_entries TO ledger_app;
--> statement-breakpoint
-- An append answers the new row's id, and `RETURNING` needs the right to read that column.
GRANT SELECT (audit_id) ON audit.audit_entries TO ledger_worker;
