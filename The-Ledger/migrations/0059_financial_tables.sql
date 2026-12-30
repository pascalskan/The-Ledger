CREATE SCHEMA "financial";
--> statement-breakpoint
CREATE TABLE "financial"."correction_records" (
	"correction_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"kind" text NOT NULL,
	"job_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"previous_amount" numeric(30, 2) NOT NULL,
	"corrected_amount" numeric(30, 2) NOT NULL,
	"delta" numeric(30, 2) GENERATED ALWAYS AS (corrected_amount - previous_amount) STORED NOT NULL,
	"corrected_quantity" numeric(19, 3),
	"corrected_unit_value" numeric(12, 4),
	"corrected_worked_seconds" integer,
	"corrected_category" text,
	"corrected_date_incurred" date,
	"corrected_description" text,
	"approved_by" uuid NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	"created_xact" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	CONSTRAINT "correction_records_pkey" PRIMARY KEY("company_id","correction_id"),
	CONSTRAINT "correction_records_sequence_key" UNIQUE("company_id","record_id","sequence"),
	CONSTRAINT "correction_records_request_key" UNIQUE("company_id","request_id"),
	CONSTRAINT "correction_records_sequence_check" CHECK (sequence >= 1),
	CONSTRAINT "correction_records_kind_check" CHECK (kind IN ('void','adjustment')),
	CONSTRAINT "correction_records_amount_check" CHECK (previous_amount >= 0 AND previous_amount <> 'NaN' AND corrected_amount >= 0 AND corrected_amount <> 'NaN'),
	CONSTRAINT "correction_records_values_check" CHECK (corrected_quantity >= 0 AND corrected_quantity <> 'NaN' AND corrected_unit_value >= 0 AND corrected_unit_value <> 'NaN' AND corrected_worked_seconds >= 0 AND (corrected_worked_seconds IS NULL OR (corrected_quantity IS NOT NULL AND corrected_quantity <= corrected_worked_seconds)) AND (kind <> 'adjustment' OR (CASE WHEN corrected_quantity IS NULL THEN corrected_amount > 0 ELSE corrected_quantity > 0 END AND (corrected_worked_seconds IS NULL OR (corrected_unit_value IS NOT NULL AND corrected_unit_value > 0))))),
	CONSTRAINT "correction_records_category_check" CHECK (corrected_category IN ('travel','accommodation','materials','tools_equipment','subcontractor','meals_subsistence','communication','other')),
	CONSTRAINT "correction_records_description_check" CHECK (length(corrected_description) BETWEEN 1 AND 500 AND corrected_description = btrim(corrected_description) AND corrected_description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "financial"."correction_requests" (
	"request_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"new_quantity" numeric(19, 3),
	"new_worked_seconds" integer,
	"new_unit_value" numeric(12, 4),
	"new_amount" numeric(30, 2),
	"new_category" text,
	"new_date_incurred" date,
	"new_description" text,
	"base_sequence" integer NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"decided_xact" "xid8",
	CONSTRAINT "correction_requests_pkey" PRIMARY KEY("company_id","request_id"),
	CONSTRAINT "correction_requests_kind_check" CHECK (kind IN ('void','adjustment')),
	CONSTRAINT "correction_requests_reason_check" CHECK (length(reason) BETWEEN 1 AND 1000 AND reason = btrim(reason) AND reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]' AND length(reason) >= 10),
	CONSTRAINT "correction_requests_new_category_check" CHECK (new_category IN ('travel','accommodation','materials','tools_equipment','subcontractor','meals_subsistence','communication','other')),
	CONSTRAINT "correction_requests_new_description_check" CHECK (length(new_description) BETWEEN 1 AND 500 AND new_description = btrim(new_description) AND new_description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "correction_requests_new_values_check" CHECK (new_quantity <> 'NaN' AND new_unit_value <> 'NaN' AND new_amount <> 'NaN'),
	CONSTRAINT "correction_requests_base_sequence_check" CHECK (base_sequence >= 0),
	CONSTRAINT "correction_requests_status_check" CHECK (status IN ('pending','approved','rejected')),
	CONSTRAINT "correction_requests_decided_check" CHECK ((decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NOT NULL) = (status <> 'pending')),
	CONSTRAINT "correction_requests_decision_note_check" CHECK ((status <> 'rejected' OR decision_note IS NOT NULL) AND length(decision_note) BETWEEN 1 AND 1000 AND decision_note = btrim(decision_note) AND decision_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]' AND length(decision_note) >= 10)
);
--> statement-breakpoint
CREATE TABLE "financial"."equipment_usage_records" (
	"record_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"record_type" text GENERATED ALWAYS AS ('equipment_usage_record') STORED NOT NULL,
	"asset_id" uuid NOT NULL,
	"duration_minutes" bigint NOT NULL,
	"cost_model" text NOT NULL,
	"cost_rate" numeric(10, 2) NOT NULL,
	CONSTRAINT "equipment_usage_records_pkey" PRIMARY KEY("company_id","record_id"),
	CONSTRAINT "equipment_usage_records_duration_check" CHECK (duration_minutes > 0),
	CONSTRAINT "equipment_usage_records_cost_model_check" CHECK (cost_model IN ('per_hour','per_use')),
	CONSTRAINT "equipment_usage_records_cost_rate_check" CHECK (cost_rate >= 0 AND cost_rate <> 'NaN')
);
--> statement-breakpoint
CREATE TABLE "financial"."expense_entries" (
	"record_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"record_type" text GENERATED ALWAYS AS ('expense_entry') STORED NOT NULL,
	"category" text NOT NULL,
	"date_incurred" date NOT NULL,
	"description" text NOT NULL,
	"billable_to_client" boolean NOT NULL,
	"receipt_file_id" uuid,
	"receipt_override_reason" text,
	"direct_reason" text,
	CONSTRAINT "expense_entries_pkey" PRIMARY KEY("company_id","record_id"),
	CONSTRAINT "expense_entries_category_check" CHECK (category IN ('travel','accommodation','materials','tools_equipment','subcontractor','meals_subsistence','communication','other')),
	CONSTRAINT "expense_entries_description_check" CHECK (length(description) BETWEEN 1 AND 500 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "expense_entries_receipt_override_reason_check" CHECK (length(receipt_override_reason) BETWEEN 1 AND 1000 AND receipt_override_reason = btrim(receipt_override_reason) AND receipt_override_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "expense_entries_direct_reason_check" CHECK (length(direct_reason) BETWEEN 1 AND 1000 AND direct_reason = btrim(direct_reason) AND direct_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "financial"."inventory_mutations" (
	"record_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"record_type" text GENERATED ALWAYS AS ('inventory_mutation') STORED NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"quantity" numeric(12, 3) NOT NULL,
	"unit" text NOT NULL,
	"location_id" uuid NOT NULL,
	"unit_cost" numeric(12, 4) NOT NULL,
	CONSTRAINT "inventory_mutations_pkey" PRIMARY KEY("company_id","record_id"),
	CONSTRAINT "inventory_mutations_quantity_check" CHECK (quantity > 0 AND quantity <> 'NaN'),
	CONSTRAINT "inventory_mutations_unit_check" CHECK (length(unit) BETWEEN 1 AND 20 AND unit = btrim(unit) AND unit !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "inventory_mutations_unit_cost_check" CHECK (unit_cost >= 0 AND unit_cost <> 'NaN')
);
--> statement-breakpoint
CREATE TABLE "financial"."invoice_line_items" (
	"record_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"record_type" text GENERATED ALWAYS AS ('invoice_line_item') STORED NOT NULL,
	"source_record_id" uuid NOT NULL,
	"description" text NOT NULL,
	"inclusion_status" text DEFAULT 'pending_inclusion' NOT NULL,
	CONSTRAINT "invoice_line_items_pkey" PRIMARY KEY("company_id","record_id"),
	CONSTRAINT "invoice_line_items_description_check" CHECK (length(description) BETWEEN 1 AND 500 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "invoice_line_items_inclusion_status_check" CHECK (inclusion_status IN ('pending_inclusion'))
);
--> statement-breakpoint
CREATE TABLE "financial"."payroll_exports" (
	"export_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"created_xact" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	CONSTRAINT "payroll_exports_pkey" PRIMARY KEY("company_id","export_id"),
	CONSTRAINT "payroll_exports_period_check" CHECK (period_end >= period_start)
);
--> statement-breakpoint
CREATE TABLE "financial"."payroll_record_entries" (
	"record_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"payroll_record_id" uuid NOT NULL,
	"worked_seconds" bigint NOT NULL,
	"billable_seconds" bigint NOT NULL,
	"gross_value" numeric(30, 2) NOT NULL,
	"correction_sequence" integer NOT NULL,
	CONSTRAINT "payroll_record_entries_pkey" PRIMARY KEY("company_id","record_id")
);
--> statement-breakpoint
CREATE TABLE "financial"."payroll_records" (
	"payroll_record_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"export_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"classification" text NOT NULL,
	"worked_seconds" bigint NOT NULL,
	"billable_seconds" bigint NOT NULL,
	"gross_value" numeric(30, 2) NOT NULL,
	"entry_count" integer NOT NULL,
	CONSTRAINT "payroll_records_pkey" PRIMARY KEY("company_id","payroll_record_id"),
	CONSTRAINT "payroll_records_worker_key" UNIQUE("company_id","export_id","worker_id","classification"),
	CONSTRAINT "payroll_records_classification_check" CHECK (classification IN ('employee','contractor')),
	CONSTRAINT "payroll_records_entry_count_check" CHECK (entry_count >= 1),
	CONSTRAINT "payroll_records_gross_value_check" CHECK (gross_value >= 0 AND gross_value <> 'NaN')
);
--> statement-breakpoint
CREATE TABLE "financial"."records" (
	"record_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"job_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"worker_id" uuid,
	"submitted_by" uuid NOT NULL,
	"is_direct" boolean NOT NULL,
	"amount" numeric(30, 2) NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'normalized' NOT NULL,
	"approved_by" uuid NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "records_pkey" PRIMARY KEY("company_id","record_id"),
	CONSTRAINT "records_submission_key" UNIQUE("company_id","submission_id","record_type","line_no"),
	CONSTRAINT "records_type_key" UNIQUE("company_id","record_id","record_type"),
	CONSTRAINT "records_type_check" CHECK (record_type IN ('timesheet_entry','expense_entry','inventory_mutation','equipment_usage_record','invoice_line_item')),
	CONSTRAINT "records_line_no_check" CHECK (CASE WHEN record_type IN ('inventory_mutation','equipment_usage_record') THEN line_no >= 1 ELSE line_no = 0 END),
	CONSTRAINT "records_worker_check" CHECK ((worker_id IS NULL) = is_direct),
	CONSTRAINT "records_direct_check" CHECK (NOT is_direct OR record_type IN ('expense_entry','invoice_line_item')),
	CONSTRAINT "records_amount_check" CHECK (amount >= 0 AND amount <> 'NaN'),
	CONSTRAINT "records_currency_check" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "records_status_check" CHECK (status IN ('normalized','voided','adjusted'))
);
--> statement-breakpoint
CREATE TABLE "financial"."timesheet_entries" (
	"record_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"record_type" text GENERATED ALWAYS AS ('timesheet_entry') STORED NOT NULL,
	"shift_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"work_date" date NOT NULL,
	"break_minutes" integer NOT NULL,
	"worked_seconds" bigint NOT NULL,
	"billable_seconds" bigint NOT NULL,
	"rate" numeric(10, 2) NOT NULL,
	"rate_source" text NOT NULL,
	"classification" text NOT NULL,
	"pm_closed" boolean NOT NULL,
	"billable_adjustment_reason" text,
	CONSTRAINT "timesheet_entries_pkey" PRIMARY KEY("company_id","record_id"),
	CONSTRAINT "timesheet_entries_rate_source_check" CHECK (rate_source IN ('worker_profile','job_assignment_override')),
	CONSTRAINT "timesheet_entries_classification_check" CHECK (classification IN ('employee','contractor')),
	CONSTRAINT "timesheet_entries_billable_adjustment_reason_check" CHECK (length(billable_adjustment_reason) BETWEEN 1 AND 1000 AND billable_adjustment_reason = btrim(billable_adjustment_reason) AND billable_adjustment_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
ALTER TABLE "financial"."correction_records" ADD CONSTRAINT "correction_records_record_id_fkey" FOREIGN KEY ("company_id","record_id") REFERENCES "financial"."records"("company_id","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."correction_records" ADD CONSTRAINT "correction_records_request_id_fkey" FOREIGN KEY ("company_id","request_id") REFERENCES "financial"."correction_requests"("company_id","request_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."correction_requests" ADD CONSTRAINT "correction_requests_record_id_fkey" FOREIGN KEY ("company_id","record_id") REFERENCES "financial"."records"("company_id","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."equipment_usage_records" ADD CONSTRAINT "equipment_usage_records_record_id_fkey" FOREIGN KEY ("company_id","record_id","record_type") REFERENCES "financial"."records"("company_id","record_id","record_type") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."expense_entries" ADD CONSTRAINT "expense_entries_record_id_fkey" FOREIGN KEY ("company_id","record_id","record_type") REFERENCES "financial"."records"("company_id","record_id","record_type") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."inventory_mutations" ADD CONSTRAINT "inventory_mutations_record_id_fkey" FOREIGN KEY ("company_id","record_id","record_type") REFERENCES "financial"."records"("company_id","record_id","record_type") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."invoice_line_items" ADD CONSTRAINT "invoice_line_items_record_id_fkey" FOREIGN KEY ("company_id","record_id","record_type") REFERENCES "financial"."records"("company_id","record_id","record_type") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."invoice_line_items" ADD CONSTRAINT "invoice_line_items_source_record_id_fkey" FOREIGN KEY ("company_id","source_record_id") REFERENCES "financial"."expense_entries"("company_id","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."payroll_record_entries" ADD CONSTRAINT "payroll_record_entries_record_id_fkey" FOREIGN KEY ("company_id","record_id") REFERENCES "financial"."timesheet_entries"("company_id","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."payroll_record_entries" ADD CONSTRAINT "payroll_record_entries_payroll_record_id_fkey" FOREIGN KEY ("company_id","payroll_record_id") REFERENCES "financial"."payroll_records"("company_id","payroll_record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."payroll_records" ADD CONSTRAINT "payroll_records_export_id_fkey" FOREIGN KEY ("company_id","export_id") REFERENCES "financial"."payroll_exports"("company_id","export_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial"."timesheet_entries" ADD CONSTRAINT "timesheet_entries_record_id_fkey" FOREIGN KEY ("company_id","record_id","record_type") REFERENCES "financial"."records"("company_id","record_id","record_type") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "correction_records_company_id_approved_at_idx" ON "financial"."correction_records" USING btree ("company_id","approved_at","correction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "correction_requests_pending_key" ON "financial"."correction_requests" USING btree ("company_id","record_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "correction_requests_company_id_status_requested_at_idx" ON "financial"."correction_requests" USING btree ("company_id","status","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "correction_requests_company_id_record_id_requested_at_idx" ON "financial"."correction_requests" USING btree ("company_id","record_id","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "payroll_exports_company_id_created_at_idx" ON "financial"."payroll_exports" USING btree ("company_id","created_at","export_id");--> statement-breakpoint
CREATE INDEX "payroll_record_entries_company_id_payroll_record_id_idx" ON "financial"."payroll_record_entries" USING btree ("company_id","payroll_record_id");--> statement-breakpoint
CREATE INDEX "records_company_id_approved_at_idx" ON "financial"."records" USING btree ("company_id","approved_at","record_id");--> statement-breakpoint
CREATE INDEX "records_company_id_job_id_approved_at_idx" ON "financial"."records" USING btree ("company_id","job_id","approved_at","record_id");--> statement-breakpoint
CREATE INDEX "records_company_id_worker_id_approved_at_idx" ON "financial"."records" USING btree ("company_id","worker_id","approved_at","record_id");--> statement-breakpoint
CREATE INDEX "records_corrected_charge_idx" ON "financial"."records" USING btree ("company_id","approved_at","record_id") WHERE status <> 'normalized' AND record_type IN ('expense_entry','invoice_line_item');--> statement-breakpoint
CREATE INDEX "timesheet_entries_company_id_work_date_idx" ON "financial"."timesheet_entries" USING btree ("company_id","work_date","record_id");