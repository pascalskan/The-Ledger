CREATE TABLE "operational"."job_deliverables" (
	"deliverable_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text NOT NULL,
	"issued_date" date,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "job_deliverables_pkey" PRIMARY KEY("company_id","deliverable_id"),
	CONSTRAINT "job_deliverables_title_check" CHECK (length(title) BETWEEN 1 AND 200 AND title = btrim(title) AND title !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "job_deliverables_description_check" CHECK (length(description) BETWEEN 1 AND 4000 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "job_deliverables_status_check" CHECK (status IN ('pending','submitted','approved')),
	CONSTRAINT "job_deliverables_removed_check" CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
--> statement-breakpoint
CREATE TABLE "operational"."job_milestones" (
	"milestone_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text NOT NULL,
	"target_date" date,
	"completed_date" date,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "job_milestones_pkey" PRIMARY KEY("company_id","milestone_id"),
	CONSTRAINT "job_milestones_title_check" CHECK (length(title) BETWEEN 1 AND 200 AND title = btrim(title) AND title !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "job_milestones_description_check" CHECK (length(description) BETWEEN 1 AND 4000 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "job_milestones_status_check" CHECK (status IN ('upcoming','in_progress','completed','delayed')),
	CONSTRAINT "job_milestones_removed_check" CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
--> statement-breakpoint
ALTER TABLE "operational"."job_deliverables" ADD CONSTRAINT "job_deliverables_job_id_fkey" FOREIGN KEY ("company_id","job_id") REFERENCES "operational"."jobs"("company_id","job_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."job_milestones" ADD CONSTRAINT "job_milestones_job_id_fkey" FOREIGN KEY ("company_id","job_id") REFERENCES "operational"."jobs"("company_id","job_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_deliverables_company_id_job_id_deliverable_id_idx" ON "operational"."job_deliverables" USING btree ("company_id","job_id","deliverable_id");--> statement-breakpoint
CREATE INDEX "job_milestones_company_id_job_id_milestone_id_idx" ON "operational"."job_milestones" USING btree ("company_id","job_id","milestone_id");