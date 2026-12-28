ALTER TABLE "operational"."job_assignments" ADD COLUMN "items_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "job_assignments_company_id_worker_id_items_until_job_id_idx" ON "operational"."job_assignments" USING btree ("company_id","worker_id","items_until","job_id") WHERE removed_at IS NOT NULL;--> statement-breakpoint
-- D-34, Phase 3 specification section 3.7: rows removed before there was a grace period get three
-- days of 24 hours from their removal. Before the check, which they would otherwise fail.
UPDATE operational.job_assignments SET items_until = removed_at + interval '72 hours' WHERE removed_at IS NOT NULL;--> statement-breakpoint
ALTER TABLE "operational"."job_assignments" ADD CONSTRAINT "job_assignments_items_until_check" CHECK ((removed_at IS NULL) = (items_until IS NULL) AND items_until >= removed_at
          AND items_until <= removed_at + interval '720 hours');--> statement-breakpoint
-- Custom SQL: the grant and the set-once rule of the new column.
GRANT UPDATE (items_until) ON operational.job_assignments TO ledger_app;--> statement-breakpoint
CREATE OR REPLACE TRIGGER job_assignments_enforce_rules BEFORE UPDATE ON operational.job_assignments
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,assignment_id,job_id,worker_id,assigned_by,assigned_at}', '{removed_at,removed_by,items_until}');
