CREATE SCHEMA "review";
--> statement-breakpoint
CREATE TABLE "review"."rejections" (
	"submission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "rejections_pkey" PRIMARY KEY("company_id","submission_id"),
	CONSTRAINT "rejections_reason_check" CHECK (length(reason) BETWEEN 1 AND 1000 AND reason = btrim(reason) AND reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]' AND length(reason) >= 10)
);
--> statement-breakpoint
CREATE TABLE "review"."submissions" (
	"submission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"submission_type" text NOT NULL,
	"job_id" uuid NOT NULL,
	"submitter_id" uuid NOT NULL,
	"shift_id" uuid,
	"status" text DEFAULT 'pending_review' NOT NULL,
	"requires_ceo" boolean NOT NULL,
	"rejected_submission_ref" uuid,
	"captured_at" timestamp with time zone,
	"offline_queued" boolean DEFAULT false NOT NULL,
	"device_id" text,
	"submitted_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"created_xact" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	"opened_at" timestamp with time zone,
	"opened_by" uuid,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_xact" "xid8",
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "submissions_pkey" PRIMARY KEY("company_id","submission_id"),
	CONSTRAINT "submissions_type_check" CHECK (submission_type IN ('timesheet','report','expense')),
	CONSTRAINT "submissions_status_check" CHECK (status IN ('pending_review','approved','rejected','withdrawn')),
	CONSTRAINT "submissions_shift_check" CHECK ((shift_id IS NOT NULL) = (submission_type <> 'expense')),
	CONSTRAINT "submissions_opened_check" CHECK ((opened_at IS NULL) = (opened_by IS NULL)),
	CONSTRAINT "submissions_self_open_check" CHECK (opened_by <> submitter_id),
	CONSTRAINT "submissions_decided_check" CHECK ((decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NOT NULL) = (status IN ('approved','rejected')) AND (decided_xact IS NULL) = (decided_at IS NULL)),
	CONSTRAINT "submissions_self_decision_check" CHECK (decided_by <> submitter_id),
	CONSTRAINT "submissions_withdrawn_check" CHECK ((withdrawn_at IS NOT NULL) = (status = 'withdrawn')),
	CONSTRAINT "submissions_self_ref_check" CHECK (rejected_submission_ref <> submission_id),
	CONSTRAINT "submissions_device_id_check" CHECK (length(device_id) BETWEEN 1 AND 100 AND device_id = btrim(device_id) AND device_id !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "review"."timesheet_pricing" (
	"submission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"worked_seconds" bigint NOT NULL,
	"rate" numeric(10, 2) NOT NULL,
	"rate_currency" text NOT NULL,
	"rate_source" text NOT NULL,
	"rate_set_by" uuid NOT NULL,
	"billable_seconds" bigint NOT NULL,
	"gross_value" numeric(20, 2) NOT NULL,
	"billable_adjustment_reason" text,
	CONSTRAINT "timesheet_pricing_pkey" PRIMARY KEY("company_id","submission_id"),
	CONSTRAINT "timesheet_pricing_rate_check" CHECK (rate > 0 AND rate <> 'NaN'),
	CONSTRAINT "timesheet_pricing_currency_check" CHECK (rate_currency = 'GBP'),
	CONSTRAINT "timesheet_pricing_source_check" CHECK (rate_source IN ('worker_profile','job_assignment_override')),
	CONSTRAINT "timesheet_pricing_billable_check" CHECK (billable_seconds BETWEEN 1 AND worked_seconds),
	CONSTRAINT "timesheet_pricing_gross_check" CHECK (gross_value = round(rate * billable_seconds / 3600, 2)),
	CONSTRAINT "timesheet_pricing_reason_check" CHECK ((billable_adjustment_reason IS NOT NULL) = (billable_seconds < worked_seconds) AND length(billable_adjustment_reason) BETWEEN 1 AND 1000 AND billable_adjustment_reason = btrim(billable_adjustment_reason) AND billable_adjustment_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "review"."timesheet_submissions" (
	"submission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"break_minutes" integer NOT NULL,
	"worked_seconds" bigint NOT NULL,
	"notes" text,
	"pm_closed" boolean NOT NULL,
	"pm_closed_by" uuid,
	"pm_close_reason" text,
	"recorded_by" uuid NOT NULL,
	"start_received_at" timestamp with time zone NOT NULL,
	"end_received_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"held_shift_id" uuid,
	"starts_before_assignment" boolean NOT NULL,
	"ends_after_removal" boolean NOT NULL,
	"ends_after_completion" boolean NOT NULL,
	CONSTRAINT "timesheet_submissions_pkey" PRIMARY KEY("company_id","submission_id"),
	CONSTRAINT "timesheet_submissions_worked_key" UNIQUE("company_id","submission_id","worked_seconds"),
	CONSTRAINT "timesheet_submissions_held_shift_key" UNIQUE("company_id","held_shift_id"),
	CONSTRAINT "timesheet_submissions_interval_check" CHECK (ended_at > started_at),
	CONSTRAINT "timesheet_submissions_break_check" CHECK (break_minutes >= 0),
	CONSTRAINT "timesheet_submissions_worked_check" CHECK (worked_seconds >= 1),
	CONSTRAINT "timesheet_submissions_notes_check" CHECK (length(notes) BETWEEN 1 AND 2000 AND notes = btrim(notes) AND notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "timesheet_submissions_pm_closed_check" CHECK (pm_closed = (pm_closed_by IS NOT NULL) AND pm_closed = (pm_close_reason IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "review"."rejections" ADD CONSTRAINT "rejections_submission_id_fkey" FOREIGN KEY ("company_id","submission_id") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."submissions" ADD CONSTRAINT "submissions_rejected_ref_fkey" FOREIGN KEY ("company_id","rejected_submission_ref") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."timesheet_pricing" ADD CONSTRAINT "timesheet_pricing_submission_id_fkey" FOREIGN KEY ("company_id","submission_id","worked_seconds") REFERENCES "review"."timesheet_submissions"("company_id","submission_id","worked_seconds") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."timesheet_submissions" ADD CONSTRAINT "timesheet_submissions_submission_id_fkey" FOREIGN KEY ("company_id","submission_id") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "submissions_live_shift_key" ON "review"."submissions" USING btree ("company_id","submission_type","shift_id") WHERE shift_id IS NOT NULL AND status IN ('pending_review','approved');--> statement-breakpoint
CREATE UNIQUE INDEX "submissions_correction_key" ON "review"."submissions" USING btree ("company_id","rejected_submission_ref") WHERE status <> 'withdrawn';--> statement-breakpoint
CREATE INDEX "submissions_company_id_submitted_at_pending_idx" ON "review"."submissions" USING btree ("company_id","submitted_at","submission_id") WHERE status = 'pending_review';--> statement-breakpoint
CREATE INDEX "submissions_company_id_job_id_submitted_at_pending_idx" ON "review"."submissions" USING btree ("company_id","job_id","submitted_at","submission_id") WHERE status = 'pending_review';--> statement-breakpoint
CREATE INDEX "submissions_company_id_job_id_submitted_at_idx" ON "review"."submissions" USING btree ("company_id","job_id","submitted_at","submission_id");--> statement-breakpoint
CREATE INDEX "submissions_company_id_submitted_at_idx" ON "review"."submissions" USING btree ("company_id","submitted_at","submission_id");--> statement-breakpoint
CREATE INDEX "submissions_company_id_submitter_id_submitted_at_idx" ON "review"."submissions" USING btree ("company_id","submitter_id","submitted_at","submission_id");--> statement-breakpoint
CREATE INDEX "submissions_company_id_shift_id_type_idx" ON "review"."submissions" USING btree ("company_id","shift_id","submission_type","submitted_at","submission_id");--> statement-breakpoint
CREATE INDEX "submissions_company_id_decided_at_idx" ON "review"."submissions" USING btree ("company_id","decided_at") WHERE decided_at IS NOT NULL;--> statement-breakpoint
CREATE INDEX "submissions_company_id_job_id_submitter_id_idx" ON "review"."submissions" USING btree ("company_id","job_id","submitter_id") WHERE submission_type = 'expense';--> statement-breakpoint
CREATE INDEX "timesheet_submissions_company_id_worker_id_ended_at_idx" ON "review"."timesheet_submissions" USING btree ("company_id","worker_id","ended_at","started_at","submission_id");--> statement-breakpoint
CREATE INDEX "timesheet_submissions_company_id_recorded_by_idx" ON "review"."timesheet_submissions" USING btree ("company_id","recorded_by","submission_id") WHERE recorded_by <> worker_id;