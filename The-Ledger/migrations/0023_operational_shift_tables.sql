CREATE TABLE "operational"."held_shifts" (
	"shift_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"break_minutes" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"device_id" text,
	"offline_queued" boolean NOT NULL,
	"received_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"recorded_by" uuid NOT NULL,
	"entry_reason" text,
	"status" text DEFAULT 'held' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "held_shifts_pkey" PRIMARY KEY("company_id","shift_id"),
	CONSTRAINT "held_shifts_interval_check" CHECK (ended_at > started_at),
	CONSTRAINT "held_shifts_break_check" CHECK (break_minutes >= 0 AND (ended_at IS NULL OR ended_at <= started_at OR break_minutes < extract(epoch FROM ended_at - started_at) / 60)),
	CONSTRAINT "held_shifts_notes_check" CHECK (length(notes) BETWEEN 1 AND 2000 AND notes = btrim(notes) AND notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "held_shifts_device_id_check" CHECK (length(device_id) BETWEEN 1 AND 100 AND device_id = btrim(device_id) AND device_id !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "held_shifts_entry_reason_check" CHECK ((entry_reason IS NOT NULL) = (recorded_by <> worker_id) AND length(entry_reason) BETWEEN 1 AND 1000 AND entry_reason = btrim(entry_reason) AND entry_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "held_shifts_status_check" CHECK (status IN ('held','accepted','declined')),
	CONSTRAINT "held_shifts_decision_check" CHECK ((status = 'held') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NULL) = (decision_reason IS NULL) AND decided_by <> worker_id AND length(decision_reason) BETWEEN 1 AND 1000 AND decision_reason = btrim(decision_reason) AND decision_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "operational"."shift_keys" (
	"company_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	CONSTRAINT "shift_keys_pkey" PRIMARY KEY("company_id","shift_id")
);
--> statement-breakpoint
CREATE TABLE "operational"."shifts" (
	"shift_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"break_minutes" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"device_id" text,
	"offline_queued" boolean NOT NULL,
	"start_received_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"end_received_at" timestamp with time zone,
	"pm_closed" boolean DEFAULT false NOT NULL,
	"pm_closed_by" uuid,
	"pm_close_reason" text,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "shifts_pkey" PRIMARY KEY("company_id","shift_id"),
	CONSTRAINT "shifts_shift_id_job_id_worker_id_key" UNIQUE("company_id","shift_id","job_id","worker_id"),
	CONSTRAINT "shifts_status_check" CHECK (status IN ('in_progress','ended')),
	CONSTRAINT "shifts_ended_check" CHECK ((status = 'in_progress') = (ended_at IS NULL) AND (status = 'in_progress') = (end_received_at IS NULL)),
	CONSTRAINT "shifts_interval_check" CHECK (ended_at > started_at),
	CONSTRAINT "shifts_break_check" CHECK (break_minutes >= 0 AND (ended_at IS NULL OR ended_at <= started_at OR break_minutes < extract(epoch FROM ended_at - started_at) / 60)),
	CONSTRAINT "shifts_notes_check" CHECK (length(notes) BETWEEN 1 AND 2000 AND notes = btrim(notes) AND notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "shifts_device_id_check" CHECK (length(device_id) BETWEEN 1 AND 100 AND device_id = btrim(device_id) AND device_id !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "shifts_pm_closed_check" CHECK (pm_closed = (pm_closed_by IS NOT NULL) AND pm_closed = (pm_close_reason IS NOT NULL) AND pm_closed_by <> worker_id AND length(pm_close_reason) BETWEEN 1 AND 1000 AND pm_close_reason = btrim(pm_close_reason) AND pm_close_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
ALTER TABLE "operational"."held_shifts" ADD CONSTRAINT "held_shifts_shift_id_fkey" FOREIGN KEY ("company_id","shift_id") REFERENCES "operational"."shift_keys"("company_id","shift_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."held_shifts" ADD CONSTRAINT "held_shifts_assignment_id_fkey" FOREIGN KEY ("company_id","assignment_id","job_id","worker_id") REFERENCES "operational"."job_assignments"("company_id","assignment_id","job_id","worker_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."shifts" ADD CONSTRAINT "shifts_shift_id_fkey" FOREIGN KEY ("company_id","shift_id") REFERENCES "operational"."shift_keys"("company_id","shift_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."shifts" ADD CONSTRAINT "shifts_assignment_id_fkey" FOREIGN KEY ("company_id","assignment_id","job_id","worker_id") REFERENCES "operational"."job_assignments"("company_id","assignment_id","job_id","worker_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "held_shifts_company_id_received_at_shift_id_idx" ON "operational"."held_shifts" USING btree ("company_id","received_at","shift_id");--> statement-breakpoint
CREATE INDEX "held_shifts_company_id_job_id_received_at_idx" ON "operational"."held_shifts" USING btree ("company_id","job_id","received_at","shift_id");--> statement-breakpoint
CREATE INDEX "held_shifts_company_id_worker_id_started_at_idx" ON "operational"."held_shifts" USING btree ("company_id","worker_id","started_at","shift_id");--> statement-breakpoint
CREATE INDEX "held_shifts_company_id_worker_id_received_at_idx" ON "operational"."held_shifts" USING btree ("company_id","worker_id","received_at");--> statement-breakpoint
CREATE INDEX "held_shifts_company_id_recorded_by_received_at_idx" ON "operational"."held_shifts" USING btree ("company_id","recorded_by","received_at") WHERE recorded_by <> worker_id;--> statement-breakpoint
CREATE INDEX "held_shifts_queue_idx" ON "operational"."held_shifts" USING btree ("company_id","received_at","shift_id") WHERE status = 'held';--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_one_open_key" ON "operational"."shifts" USING btree ("company_id","worker_id") WHERE status = 'in_progress';--> statement-breakpoint
CREATE INDEX "shifts_company_id_job_id_started_at_idx" ON "operational"."shifts" USING btree ("company_id","job_id","started_at","shift_id");--> statement-breakpoint
CREATE INDEX "shifts_company_id_worker_id_started_at_idx" ON "operational"."shifts" USING btree ("company_id","worker_id","started_at","shift_id");--> statement-breakpoint
CREATE INDEX "shifts_company_id_worker_id_start_received_at_idx" ON "operational"."shifts" USING btree ("company_id","worker_id","start_received_at");--> statement-breakpoint
CREATE INDEX "shifts_company_id_recorded_by_start_received_at_idx" ON "operational"."shifts" USING btree ("company_id","recorded_by","start_received_at") WHERE recorded_by <> worker_id;