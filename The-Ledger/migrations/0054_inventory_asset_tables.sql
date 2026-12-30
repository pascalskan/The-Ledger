CREATE TABLE "inventory"."asset_assignments" (
	"assignment_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"job_id" uuid,
	"worker_id" uuid,
	"site_id" uuid,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"end_reason" text,
	CONSTRAINT "asset_assignments_pkey" PRIMARY KEY("company_id","assignment_id"),
	CONSTRAINT "asset_assignments_asset_key" UNIQUE("company_id","asset_id","assignment_id"),
	CONSTRAINT "asset_assignments_target_check" CHECK (target_type IN ('job','worker','site') AND num_nonnulls(job_id, worker_id, site_id) = 1 AND (target_type = 'job') = (job_id IS NOT NULL) AND (target_type = 'worker') = (worker_id IS NOT NULL) AND (target_type = 'site') = (site_id IS NOT NULL)),
	CONSTRAINT "asset_assignments_ended_check" CHECK (num_nonnulls(ended_at, ended_by, end_reason) IN (0, 3)),
	CONSTRAINT "asset_assignments_reason_check" CHECK (end_reason IN ('returned','moved','job_over','maintenance'))
);
--> statement-breakpoint
CREATE TABLE "inventory"."asset_maintenance" (
	"maintenance_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"started_by" uuid NOT NULL,
	"ended_assignment_id" uuid,
	"notes" text,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"completion_notes" text,
	CONSTRAINT "asset_maintenance_pkey" PRIMARY KEY("company_id","maintenance_id"),
	CONSTRAINT "asset_maintenance_notes_check" CHECK (length(notes) BETWEEN 1 AND 1000 AND notes = btrim(notes) AND notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]' AND length(completion_notes) BETWEEN 1 AND 1000 AND completion_notes = btrim(completion_notes) AND completion_notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "asset_maintenance_completed_check" CHECK ((completed_at IS NULL) = (completed_by IS NULL) AND (completion_notes IS NULL OR completed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "inventory"."asset_purchase_costs" (
	"purchase_cost_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"purchase_cost" numeric(12, 2) NOT NULL,
	"currency" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "asset_purchase_costs_pkey" PRIMARY KEY("company_id","purchase_cost_id"),
	CONSTRAINT "asset_purchase_costs_set_at_key" UNIQUE("company_id","asset_id","set_at"),
	CONSTRAINT "asset_purchase_costs_asset_key" UNIQUE("company_id","asset_id","purchase_cost_id"),
	CONSTRAINT "asset_purchase_costs_cost_check" CHECK (purchase_cost >= 0 AND purchase_cost <> 'NaN'),
	CONSTRAINT "asset_purchase_costs_currency_check" CHECK (currency = 'GBP')
);
--> statement-breakpoint
CREATE TABLE "inventory"."asset_rates" (
	"rate_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"cost_model" text NOT NULL,
	"cost_rate" numeric(10, 2) NOT NULL,
	"currency" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "asset_rates_pkey" PRIMARY KEY("company_id","rate_id"),
	CONSTRAINT "asset_rates_set_at_key" UNIQUE("company_id","asset_id","set_at"),
	CONSTRAINT "asset_rates_asset_key" UNIQUE("company_id","asset_id","rate_id"),
	CONSTRAINT "asset_rates_model_check" CHECK (cost_model IN ('per_hour','per_use')),
	CONSTRAINT "asset_rates_rate_check" CHECK (cost_rate >= 0 AND cost_rate <> 'NaN'),
	CONSTRAINT "asset_rates_currency_check" CHECK (currency = 'GBP')
);
--> statement-breakpoint
CREATE TABLE "inventory"."asset_requests" (
	"request_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"new_asset_id" uuid,
	"asset_id" uuid,
	"name" text,
	"asset_type" text,
	"description" text,
	"serial_number" text,
	"purchase_date" date,
	"location_id" uuid,
	"cost_model" text,
	"cost_rate" numeric(10, 2),
	"purchase_cost" numeric(12, 2),
	"currency" text NOT NULL,
	"against_rate_id" uuid,
	"against_purchase_cost_id" uuid,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"rate_id" uuid,
	"purchase_cost_id" uuid,
	CONSTRAINT "asset_requests_pkey" PRIMARY KEY("company_id","request_id"),
	CONSTRAINT "asset_requests_kind_check" CHECK (kind IN ('new_asset','rate','purchase_cost')),
	CONSTRAINT "asset_requests_fields_check" CHECK (CASE kind
        WHEN 'new_asset' THEN num_nonnulls(new_asset_id, name, asset_type, cost_model, cost_rate) = 5
          AND num_nonnulls(against_rate_id, against_purchase_cost_id) = 0
        WHEN 'rate' THEN num_nonnulls(asset_id, cost_model, cost_rate, against_rate_id) = 4
          AND num_nonnulls(new_asset_id, name, asset_type, description, serial_number, purchase_date, location_id, purchase_cost, against_purchase_cost_id) = 0
        ELSE num_nonnulls(asset_id, purchase_cost) = 2
          AND num_nonnulls(new_asset_id, name, asset_type, description, serial_number, purchase_date, location_id, cost_model, cost_rate, against_rate_id) = 0
      END),
	CONSTRAINT "asset_requests_name_check" CHECK (length(name) BETWEEN 1 AND 200 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "asset_requests_type_check" CHECK (asset_type IN ('cleaning_equipment','maintenance_tools','security_equipment','horticultural_equipment','access_equipment','specialist_plant','other')),
	CONSTRAINT "asset_requests_description_check" CHECK ((asset_type <> 'other' OR description IS NOT NULL) AND length(description) BETWEEN 1 AND 500 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "asset_requests_serial_check" CHECK (length(serial_number) BETWEEN 1 AND 100 AND serial_number = btrim(serial_number) AND serial_number !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "asset_requests_model_check" CHECK (cost_model IN ('per_hour','per_use')),
	CONSTRAINT "asset_requests_rate_check" CHECK (cost_rate >= 0 AND cost_rate <> 'NaN'),
	CONSTRAINT "asset_requests_cost_check" CHECK (purchase_cost >= 0 AND purchase_cost <> 'NaN'),
	CONSTRAINT "asset_requests_currency_check" CHECK (currency = 'GBP'),
	CONSTRAINT "asset_requests_status_check" CHECK (status IN ('pending','approved','declined','withdrawn')),
	CONSTRAINT "asset_requests_decision_check" CHECK ((status = 'pending') = (decided_by IS NULL) AND (decided_by IS NULL) = (decided_at IS NULL) AND (status <> 'declined' OR decision_note IS NOT NULL) AND (status IN ('approved','declined') OR decision_note IS NULL) AND (status <> 'withdrawn' OR decided_by IS NOT DISTINCT FROM requested_by) AND length(decision_note) BETWEEN 1 AND 1000 AND decision_note = btrim(decision_note) AND decision_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "asset_requests_result_check" CHECK (CASE WHEN status = 'approved'
        THEN asset_id IS NOT NULL
          AND (kind <> 'new_asset' OR asset_id IS NOT DISTINCT FROM new_asset_id)
          AND (rate_id IS NOT NULL) = (kind IN ('new_asset','rate'))
          AND (purchase_cost_id IS NOT NULL) = (kind <> 'rate' AND purchase_cost IS NOT NULL)
        ELSE num_nonnulls(rate_id, purchase_cost_id) = 0 AND (kind <> 'new_asset' OR asset_id IS NULL)
      END)
);
--> statement-breakpoint
CREATE TABLE "inventory"."asset_usage" (
	"equipment_record_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"duration_minutes" bigint NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "asset_usage_pkey" PRIMARY KEY("company_id","equipment_record_id"),
	CONSTRAINT "asset_usage_duration_check" CHECK (duration_minutes > 0)
);
--> statement-breakpoint
CREATE TABLE "inventory"."assets" (
	"asset_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"asset_type" text NOT NULL,
	"description" text,
	"serial_number" text,
	"purchase_date" date,
	"location_id" uuid,
	"status" text DEFAULT 'available' NOT NULL,
	"retired_at" timestamp with time zone,
	"retired_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "assets_pkey" PRIMARY KEY("company_id","asset_id"),
	CONSTRAINT "assets_name_check" CHECK (length(name) BETWEEN 1 AND 200 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "assets_type_check" CHECK (asset_type IN ('cleaning_equipment','maintenance_tools','security_equipment','horticultural_equipment','access_equipment','specialist_plant','other')),
	CONSTRAINT "assets_description_check" CHECK ((asset_type <> 'other' OR description IS NOT NULL) AND length(description) BETWEEN 1 AND 500 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "assets_serial_check" CHECK (length(serial_number) BETWEEN 1 AND 100 AND serial_number = btrim(serial_number) AND serial_number !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "assets_status_check" CHECK (status IN ('available','assigned','maintenance','retired')),
	CONSTRAINT "assets_retired_check" CHECK ((status = 'retired') = (retired_at IS NOT NULL) AND (retired_at IS NULL) = (retired_by IS NULL))
);
--> statement-breakpoint
ALTER TABLE "inventory"."asset_assignments" ADD CONSTRAINT "asset_assignments_asset_id_fkey" FOREIGN KEY ("company_id","asset_id") REFERENCES "inventory"."assets"("company_id","asset_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_maintenance" ADD CONSTRAINT "asset_maintenance_asset_id_fkey" FOREIGN KEY ("company_id","asset_id") REFERENCES "inventory"."assets"("company_id","asset_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_maintenance" ADD CONSTRAINT "asset_maintenance_ended_assignment_id_fkey" FOREIGN KEY ("company_id","asset_id","ended_assignment_id") REFERENCES "inventory"."asset_assignments"("company_id","asset_id","assignment_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_purchase_costs" ADD CONSTRAINT "asset_purchase_costs_asset_id_fkey" FOREIGN KEY ("company_id","asset_id") REFERENCES "inventory"."assets"("company_id","asset_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_rates" ADD CONSTRAINT "asset_rates_asset_id_fkey" FOREIGN KEY ("company_id","asset_id") REFERENCES "inventory"."assets"("company_id","asset_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_requests" ADD CONSTRAINT "asset_requests_asset_id_fkey" FOREIGN KEY ("company_id","asset_id") REFERENCES "inventory"."assets"("company_id","asset_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_requests" ADD CONSTRAINT "asset_requests_location_id_fkey" FOREIGN KEY ("company_id","location_id") REFERENCES "inventory"."stock_locations"("company_id","location_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_requests" ADD CONSTRAINT "asset_requests_against_rate_id_fkey" FOREIGN KEY ("company_id","asset_id","against_rate_id") REFERENCES "inventory"."asset_rates"("company_id","asset_id","rate_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_requests" ADD CONSTRAINT "asset_requests_rate_id_fkey" FOREIGN KEY ("company_id","asset_id","rate_id") REFERENCES "inventory"."asset_rates"("company_id","asset_id","rate_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_requests" ADD CONSTRAINT "asset_requests_against_purchase_cost_id_fkey" FOREIGN KEY ("company_id","asset_id","against_purchase_cost_id") REFERENCES "inventory"."asset_purchase_costs"("company_id","asset_id","purchase_cost_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_requests" ADD CONSTRAINT "asset_requests_purchase_cost_id_fkey" FOREIGN KEY ("company_id","asset_id","purchase_cost_id") REFERENCES "inventory"."asset_purchase_costs"("company_id","asset_id","purchase_cost_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."asset_usage" ADD CONSTRAINT "asset_usage_asset_id_fkey" FOREIGN KEY ("company_id","asset_id") REFERENCES "inventory"."assets"("company_id","asset_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."assets" ADD CONSTRAINT "assets_location_id_fkey" FOREIGN KEY ("company_id","location_id") REFERENCES "inventory"."stock_locations"("company_id","location_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_assignments_open_key" ON "inventory"."asset_assignments" USING btree ("company_id","asset_id") WHERE ended_at IS NULL;--> statement-breakpoint
CREATE INDEX "asset_assignments_open_job_idx" ON "inventory"."asset_assignments" USING btree ("company_id","job_id","asset_id") WHERE ended_at IS NULL;--> statement-breakpoint
CREATE INDEX "asset_assignments_open_worker_idx" ON "inventory"."asset_assignments" USING btree ("company_id","worker_id","asset_id") WHERE ended_at IS NULL;--> statement-breakpoint
CREATE INDEX "asset_assignments_open_site_idx" ON "inventory"."asset_assignments" USING btree ("company_id","site_id","asset_id") WHERE ended_at IS NULL;--> statement-breakpoint
CREATE INDEX "asset_assignments_history_idx" ON "inventory"."asset_assignments" USING btree ("company_id","asset_id","assigned_at","assignment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_maintenance_open_key" ON "inventory"."asset_maintenance" USING btree ("company_id","asset_id") WHERE completed_at IS NULL;--> statement-breakpoint
CREATE INDEX "asset_maintenance_history_idx" ON "inventory"."asset_maintenance" USING btree ("company_id","asset_id","started_at","maintenance_id");--> statement-breakpoint
CREATE INDEX "asset_rates_company_id_set_at_rate_id_idx" ON "inventory"."asset_rates" USING btree ("company_id","set_at","rate_id");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_requests_pending_key" ON "inventory"."asset_requests" USING btree ("company_id","requested_by","asset_id","kind") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "asset_requests_company_id_requested_at_request_id_idx" ON "inventory"."asset_requests" USING btree ("company_id","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "asset_requests_company_id_requested_by_requested_at_idx" ON "inventory"."asset_requests" USING btree ("company_id","requested_by","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "asset_requests_pending_requested_at_idx" ON "inventory"."asset_requests" USING btree ("company_id","requested_at","request_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "asset_usage_history_idx" ON "inventory"."asset_usage" USING btree ("company_id","asset_id","recorded_at","equipment_record_id");--> statement-breakpoint
CREATE INDEX "assets_company_id_created_at_asset_id_idx" ON "inventory"."assets" USING btree ("company_id","created_at","asset_id");--> statement-breakpoint
CREATE INDEX "assets_company_id_status_created_at_asset_id_idx" ON "inventory"."assets" USING btree ("company_id","status","created_at","asset_id");