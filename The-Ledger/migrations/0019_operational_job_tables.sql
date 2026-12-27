CREATE TABLE "operational"."cancellation_requests" (
	"request_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "cancellation_requests_pkey" PRIMARY KEY("company_id","request_id"),
	CONSTRAINT "cancellation_requests_reason_check" CHECK (length(reason) BETWEEN 1 AND 1000 AND reason = btrim(reason) AND reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "cancellation_requests_status_check" CHECK (status IN ('pending','approved','declined','withdrawn')),
	CONSTRAINT "cancellation_requests_decision_check" CHECK ((status = 'pending') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL) AND (decision_note IS NULL OR status <> 'pending') AND length(decision_note) BETWEEN 1 AND 1000 AND decision_note = btrim(decision_note) AND decision_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "operational"."job_assignments" (
	"assignment_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "job_assignments_pkey" PRIMARY KEY("company_id","assignment_id"),
	CONSTRAINT "job_assignments_shift_key" UNIQUE("company_id","assignment_id","job_id","worker_id"),
	CONSTRAINT "job_assignments_removed_check" CHECK ((removed_at IS NULL) = (removed_by IS NULL) AND removed_at >= assigned_at)
);
--> statement-breakpoint
CREATE TABLE "operational"."job_worker_rates" (
	"job_rate_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"rate" numeric(10, 2),
	"rate_currency" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "operational"."job_worker_rates_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "job_worker_rates_pkey" PRIMARY KEY("company_id","job_rate_id"),
	CONSTRAINT "job_worker_rates_rate_check" CHECK (rate > 0 AND rate <> 'NaN'),
	CONSTRAINT "job_worker_rates_rate_currency_check" CHECK (rate_currency = 'GBP')
);
--> statement-breakpoint
CREATE TABLE "operational"."jobs" (
	"job_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"assigned_pm_id" uuid NOT NULL,
	"scheduled_date" date NOT NULL,
	"scheduled_end_date" date,
	"completed_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"closure_notes" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancellation_reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "jobs_pkey" PRIMARY KEY("company_id","job_id"),
	CONSTRAINT "jobs_title_check" CHECK (length(title) BETWEEN 1 AND 200 AND title = btrim(title) AND title !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "jobs_description_check" CHECK (length(description) BETWEEN 1 AND 4000 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "jobs_status_check" CHECK (status IN ('draft','scheduled','active','pending_closure','closed','cancelled')),
	CONSTRAINT "jobs_end_date_check" CHECK (scheduled_end_date >= scheduled_date AND scheduled_end_date - scheduled_date <= 1095),
	CONSTRAINT "jobs_completed_at_check" CHECK ((status IN ('pending_closure','closed')) = (completed_at IS NOT NULL)),
	CONSTRAINT "jobs_closed_check" CHECK ((status = 'closed') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL)),
	CONSTRAINT "jobs_closure_notes_check" CHECK ((closure_notes IS NULL OR status = 'closed') AND length(closure_notes) BETWEEN 1 AND 4000 AND closure_notes = btrim(closure_notes) AND closure_notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "jobs_cancelled_check" CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL) AND (cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancellation_reason IS NULL OR status = 'cancelled') AND length(cancellation_reason) BETWEEN 1 AND 1000 AND cancellation_reason = btrim(cancellation_reason) AND cancellation_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "operational"."rate_requests" (
	"request_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"job_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"currency" text NOT NULL,
	"note" text,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"rate_id" uuid,
	"job_rate_id" uuid,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "rate_requests_pkey" PRIMARY KEY("company_id","request_id"),
	CONSTRAINT "rate_requests_kind_check" CHECK (kind IN ('normal','special')),
	CONSTRAINT "rate_requests_amount_check" CHECK (amount > 0 AND amount <> 'NaN'),
	CONSTRAINT "rate_requests_currency_check" CHECK (currency = 'GBP'),
	CONSTRAINT "rate_requests_note_check" CHECK (length(note) BETWEEN 1 AND 1000 AND note = btrim(note) AND note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "rate_requests_status_check" CHECK (status IN ('pending','approved','declined','withdrawn')),
	CONSTRAINT "rate_requests_decision_check" CHECK ((status = 'pending') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL) AND (decision_note IS NULL OR status <> 'pending') AND length(decision_note) BETWEEN 1 AND 1000 AND decision_note = btrim(decision_note) AND decision_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]' AND (rate_id IS NOT NULL) = (status = 'approved' AND kind = 'normal') AND (job_rate_id IS NOT NULL) = (status = 'approved' AND kind = 'special'))
);
--> statement-breakpoint
ALTER TABLE "operational"."cancellation_requests" ADD CONSTRAINT "cancellation_requests_job_id_fkey" FOREIGN KEY ("company_id","job_id") REFERENCES "operational"."jobs"("company_id","job_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."job_assignments" ADD CONSTRAINT "job_assignments_job_id_fkey" FOREIGN KEY ("company_id","job_id") REFERENCES "operational"."jobs"("company_id","job_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."job_assignments" ADD CONSTRAINT "job_assignments_worker_id_fkey" FOREIGN KEY ("company_id","worker_id") REFERENCES "operational"."worker_profiles"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."job_worker_rates" ADD CONSTRAINT "job_worker_rates_job_id_fkey" FOREIGN KEY ("company_id","job_id") REFERENCES "operational"."jobs"("company_id","job_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."job_worker_rates" ADD CONSTRAINT "job_worker_rates_worker_id_fkey" FOREIGN KEY ("company_id","worker_id") REFERENCES "operational"."worker_profiles"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."jobs" ADD CONSTRAINT "jobs_site_id_fkey" FOREIGN KEY ("company_id","site_id","client_id") REFERENCES "operational"."sites"("company_id","site_id","client_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."rate_requests" ADD CONSTRAINT "rate_requests_job_id_fkey" FOREIGN KEY ("company_id","job_id") REFERENCES "operational"."jobs"("company_id","job_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."rate_requests" ADD CONSTRAINT "rate_requests_worker_id_fkey" FOREIGN KEY ("company_id","worker_id") REFERENCES "operational"."worker_profiles"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."rate_requests" ADD CONSTRAINT "rate_requests_rate_id_fkey" FOREIGN KEY ("company_id","rate_id") REFERENCES "operational"."worker_rates"("company_id","rate_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."rate_requests" ADD CONSTRAINT "rate_requests_job_rate_id_fkey" FOREIGN KEY ("company_id","job_rate_id") REFERENCES "operational"."job_worker_rates"("company_id","job_rate_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cancellation_requests_pending_key" ON "operational"."cancellation_requests" USING btree ("company_id","requested_by","job_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "cancellation_requests_company_id_requested_at_request_id_idx" ON "operational"."cancellation_requests" USING btree ("company_id","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "cancellation_requests_company_id_requested_by_requested_at_idx" ON "operational"."cancellation_requests" USING btree ("company_id","requested_by","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "cancellation_requests_pending_queue_idx" ON "operational"."cancellation_requests" USING btree ("company_id","requested_at","request_id") WHERE status = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "job_assignments_current_key" ON "operational"."job_assignments" USING btree ("company_id","job_id","worker_id") WHERE removed_at IS NULL;--> statement-breakpoint
CREATE INDEX "job_assignments_company_id_worker_id_idx" ON "operational"."job_assignments" USING btree ("company_id","worker_id") WHERE removed_at IS NULL;--> statement-breakpoint
CREATE INDEX "job_assignments_company_id_job_id_worker_id_idx" ON "operational"."job_assignments" USING btree ("company_id","job_id","worker_id");--> statement-breakpoint
CREATE INDEX "job_worker_rates_company_id_job_id_worker_id_set_at_idx" ON "operational"."job_worker_rates" USING btree ("company_id","job_id","worker_id","set_at");--> statement-breakpoint
CREATE INDEX "jobs_company_id_scheduled_date_job_id_idx" ON "operational"."jobs" USING btree ("company_id","scheduled_date","job_id");--> statement-breakpoint
CREATE INDEX "jobs_company_id_assigned_pm_id_scheduled_date_idx" ON "operational"."jobs" USING btree ("company_id","assigned_pm_id","scheduled_date","job_id");--> statement-breakpoint
CREATE INDEX "jobs_company_id_site_id_scheduled_date_idx" ON "operational"."jobs" USING btree ("company_id","site_id","scheduled_date","job_id");--> statement-breakpoint
CREATE INDEX "jobs_company_id_client_id_scheduled_date_idx" ON "operational"."jobs" USING btree ("company_id","client_id","scheduled_date","job_id");--> statement-breakpoint
CREATE INDEX "jobs_company_id_status_scheduled_date_idx" ON "operational"."jobs" USING btree ("company_id","status","scheduled_date","job_id");--> statement-breakpoint
CREATE INDEX "jobs_company_id_assigned_pm_id_status_job_id_idx" ON "operational"."jobs" USING btree ("company_id","assigned_pm_id","status","job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rate_requests_pending_normal_key" ON "operational"."rate_requests" USING btree ("company_id","requested_by","worker_id") WHERE status = 'pending' AND kind = 'normal';--> statement-breakpoint
CREATE UNIQUE INDEX "rate_requests_pending_special_key" ON "operational"."rate_requests" USING btree ("company_id","requested_by","job_id","worker_id") WHERE status = 'pending' AND kind = 'special';--> statement-breakpoint
CREATE INDEX "rate_requests_company_id_requested_at_request_id_idx" ON "operational"."rate_requests" USING btree ("company_id","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "rate_requests_company_id_requested_by_requested_at_idx" ON "operational"."rate_requests" USING btree ("company_id","requested_by","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "rate_requests_pending_queue_idx" ON "operational"."rate_requests" USING btree ("company_id","requested_at","request_id") WHERE status = 'pending';