ALTER TABLE "review"."submissions" DROP CONSTRAINT "submissions_self_open_check";--> statement-breakpoint
ALTER TABLE "review"."submissions" DROP CONSTRAINT "submissions_self_decision_check";--> statement-breakpoint
DROP INDEX "review"."submissions_company_id_job_id_submitter_id_idx";--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD COLUMN "arrived_late" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD COLUMN "work_of" uuid;--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD COLUMN "author_id" uuid GENERATED ALWAYS AS (coalesce(work_of, submitter_id)) STORED NOT NULL;--> statement-breakpoint
CREATE INDEX "submissions_company_id_job_id_author_id_idx" ON "review"."submissions" USING btree ("company_id","job_id","author_id") WHERE submission_type = 'expense';--> statement-breakpoint
CREATE INDEX "submissions_company_id_work_of_submitted_at_idx" ON "review"."submissions" USING btree ("company_id","work_of","submitted_at","submission_id") WHERE work_of IS NOT NULL;--> statement-breakpoint
CREATE INDEX "submissions_company_id_job_id_late_pending_idx" ON "review"."submissions" USING btree ("company_id","job_id") WHERE status = 'pending_review' AND arrived_late;--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD CONSTRAINT "submissions_arrived_late_check" CHECK (NOT arrived_late OR submission_type = 'expense');--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD CONSTRAINT "submissions_work_of_check" CHECK (work_of IS NULL OR (work_of <> submitter_id AND submission_type IN ('report','expense') AND rejected_submission_ref IS NOT NULL));--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD CONSTRAINT "submissions_self_open_check" CHECK (opened_by IS NULL OR (opened_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR opened_by <> submitter_id)));--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD CONSTRAINT "submissions_self_decision_check" CHECK (decided_by IS NULL OR (decided_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR decided_by <> submitter_id)));