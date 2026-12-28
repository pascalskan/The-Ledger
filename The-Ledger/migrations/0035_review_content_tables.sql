CREATE TABLE "review"."expense_submissions" (
	"submission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"currency" text DEFAULT 'GBP' NOT NULL,
	"category" text NOT NULL,
	"date_incurred" date NOT NULL,
	"description" text NOT NULL,
	"billable_to_client" boolean DEFAULT false NOT NULL,
	"source_issue_id" uuid,
	"assignment_removed_at" timestamp with time zone,
	"receipt_override_reason" text,
	CONSTRAINT "expense_submissions_pkey" PRIMARY KEY("company_id","submission_id"),
	CONSTRAINT "expense_submissions_amount_check" CHECK (amount >= 0.01 AND amount <> 'NaN'),
	CONSTRAINT "expense_submissions_currency_check" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "expense_submissions_category_check" CHECK (category IN ('travel','accommodation','materials','tools_equipment','subcontractor','meals_subsistence','communication','other')),
	CONSTRAINT "expense_submissions_description_check" CHECK (length(description) BETWEEN 1 AND 500 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "expense_submissions_reason_check" CHECK (length(receipt_override_reason) BETWEEN 1 AND 1000 AND receipt_override_reason = btrim(receipt_override_reason) AND receipt_override_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "review"."files" (
	"file_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"submission_id" uuid,
	"issue_id" uuid,
	"purpose" text NOT NULL,
	"observation_no" integer,
	"position" integer NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"storage_key" text,
	"copied_from_file_id" uuid,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"uploaded_at" timestamp with time zone,
	"erased_at" timestamp with time zone,
	CONSTRAINT "files_pkey" PRIMARY KEY("company_id","file_id"),
	CONSTRAINT "files_owner_check" CHECK (num_nonnulls(submission_id, issue_id) = 1),
	CONSTRAINT "files_purpose_check" CHECK (purpose IN ('receipt','report_photo','qa_photo','issue_photo') AND (issue_id IS NOT NULL) = (purpose = 'issue_photo')),
	CONSTRAINT "files_content_type_check" CHECK (content_type IN ('image/jpeg','image/png') OR (content_type = 'application/pdf' AND purpose = 'receipt')),
	CONSTRAINT "files_size_check" CHECK (byte_size BETWEEN 1 AND 10485760),
	CONSTRAINT "files_observation_check" CHECK ((observation_no IS NOT NULL) = (purpose = 'qa_photo')),
	CONSTRAINT "files_uploaded_check" CHECK ((storage_key IS NULL) = (uploaded_at IS NULL)),
	CONSTRAINT "files_storage_key_check" CHECK (storage_key ~ ('^' || company_id::text || '/files/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')),
	CONSTRAINT "files_position_check" CHECK (position >= 1)
);
--> statement-breakpoint
CREATE TABLE "review"."issue_logs" (
	"issue_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"reported_by" uuid NOT NULL,
	"issue_type" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"cost_request" boolean DEFAULT false NOT NULL,
	"captured_at" timestamp with time zone,
	"offline_queued" boolean DEFAULT false NOT NULL,
	"device_id" text,
	"assignment_removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"created_xact" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" uuid,
	"in_progress_at" timestamp with time zone,
	"in_progress_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolution_note" text,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"close_reason" text,
	CONSTRAINT "issue_logs_pkey" PRIMARY KEY("company_id","issue_id"),
	CONSTRAINT "issue_logs_type_check" CHECK (issue_type IN ('access','equipment_failure','asset_damage','scope_change','safety_hazard','materials_shortage','subcontractor_problem','client_communication','other')),
	CONSTRAINT "issue_logs_severity_check" CHECK (severity IN ('informational','operational','safety','critical')),
	CONSTRAINT "issue_logs_title_check" CHECK (length(title) BETWEEN 1 AND 100 AND title = btrim(title) AND title !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "issue_logs_description_check" CHECK (length(description) BETWEEN 1 AND 2000 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "issue_logs_device_id_check" CHECK (length(device_id) BETWEEN 1 AND 100 AND device_id = btrim(device_id) AND device_id !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "issue_logs_status_check" CHECK (status IN ('open','acknowledged','in_progress','resolved','closed')),
	CONSTRAINT "issue_logs_stamps_check" CHECK ((acknowledged_at IS NULL) = (acknowledged_by IS NULL) AND (in_progress_at IS NULL) = (in_progress_by IS NULL) AND (resolved_at IS NULL) = (resolved_by IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NOT NULL) = (status = 'closed') AND CASE status WHEN 'open' THEN acknowledged_at IS NULL AND in_progress_at IS NULL AND resolved_at IS NULL WHEN 'acknowledged' THEN acknowledged_at IS NOT NULL AND in_progress_at IS NULL AND resolved_at IS NULL WHEN 'in_progress' THEN acknowledged_at IS NOT NULL AND in_progress_at IS NOT NULL AND resolved_at IS NULL WHEN 'resolved' THEN acknowledged_at IS NOT NULL AND resolved_at IS NOT NULL WHEN 'closed' THEN CASE WHEN resolved_at IS NULL THEN in_progress_at IS NULL ELSE acknowledged_at IS NOT NULL END END),
	CONSTRAINT "issue_logs_resolution_note_check" CHECK ((resolution_note IS NULL OR resolved_at IS NOT NULL) AND length(resolution_note) BETWEEN 1 AND 2000 AND resolution_note = btrim(resolution_note) AND resolution_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "issue_logs_close_reason_check" CHECK ((close_reason IS NOT NULL) = (closed_at IS NOT NULL AND resolved_at IS NULL) AND length(close_reason) BETWEEN 1 AND 1000 AND close_reason = btrim(close_reason) AND close_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]' AND length(close_reason) >= 10)
);
--> statement-breakpoint
CREATE TABLE "review"."report_equipment_lines" (
	"submission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"asset_id" uuid NOT NULL,
	"duration_minutes" integer NOT NULL,
	"notes" text,
	CONSTRAINT "report_equipment_lines_pkey" PRIMARY KEY("company_id","submission_id","line_no"),
	CONSTRAINT "report_equipment_lines_line_no_check" CHECK (line_no BETWEEN 1 AND 50),
	CONSTRAINT "report_equipment_lines_duration_check" CHECK (duration_minutes > 0),
	CONSTRAINT "report_equipment_lines_notes_check" CHECK (length(notes) BETWEEN 1 AND 200 AND notes = btrim(notes) AND notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "review"."report_qa_observations" (
	"submission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"observation_no" integer NOT NULL,
	"observation_type" text NOT NULL,
	"description" text NOT NULL,
	CONSTRAINT "report_qa_observations_pkey" PRIMARY KEY("company_id","submission_id","observation_no"),
	CONSTRAINT "report_qa_observations_line_no_check" CHECK (observation_no BETWEEN 1 AND 50),
	CONSTRAINT "report_qa_observations_type_check" CHECK (observation_type IN ('completed','incomplete','site_condition','client_asset','defect','safety')),
	CONSTRAINT "report_qa_observations_description_check" CHECK (length(description) BETWEEN 1 AND 500 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "review"."report_stock_lines" (
	"submission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"quantity" numeric(12, 3) NOT NULL,
	"unit" text NOT NULL,
	"notes" text,
	CONSTRAINT "report_stock_lines_pkey" PRIMARY KEY("company_id","submission_id","line_no"),
	CONSTRAINT "report_stock_lines_line_no_check" CHECK (line_no BETWEEN 1 AND 50),
	CONSTRAINT "report_stock_lines_quantity_check" CHECK (quantity > 0 AND quantity <> 'NaN'),
	CONSTRAINT "report_stock_lines_unit_check" CHECK (length(unit) BETWEEN 1 AND 20 AND unit = btrim(unit) AND unit !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "report_stock_lines_notes_check" CHECK (length(notes) BETWEEN 1 AND 200 AND notes = btrim(notes) AND notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "review"."report_submissions" (
	"submission_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"work_summary" text NOT NULL,
	CONSTRAINT "report_submissions_pkey" PRIMARY KEY("company_id","submission_id"),
	CONSTRAINT "report_submissions_summary_check" CHECK (length(work_summary) BETWEEN 1 AND 2000 AND work_summary = btrim(work_summary) AND work_summary !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "review"."submission_limit_notices" (
	"notice_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"notice_date" date NOT NULL,
	"limit_code" text NOT NULL,
	"first_hit_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "submission_limit_notices_pkey" PRIMARY KEY("company_id","notice_id"),
	CONSTRAINT "submission_limit_notices_key" UNIQUE("company_id","account_id","job_id","notice_date","limit_code"),
	CONSTRAINT "submission_limit_notices_code_check" CHECK (limit_code IN ('items_day','items_week','job_items_day','job_items_week','files_day','files_week','bytes_day','bytes_week'))
);
--> statement-breakpoint
ALTER TABLE "review"."expense_submissions" ADD CONSTRAINT "expense_submissions_submission_id_fkey" FOREIGN KEY ("company_id","submission_id") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."expense_submissions" ADD CONSTRAINT "expense_submissions_source_issue_id_fkey" FOREIGN KEY ("company_id","source_issue_id") REFERENCES "review"."issue_logs"("company_id","issue_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."files" ADD CONSTRAINT "files_submission_id_fkey" FOREIGN KEY ("company_id","submission_id") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."files" ADD CONSTRAINT "files_issue_id_fkey" FOREIGN KEY ("company_id","issue_id") REFERENCES "review"."issue_logs"("company_id","issue_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."files" ADD CONSTRAINT "files_observation_fkey" FOREIGN KEY ("company_id","submission_id","observation_no") REFERENCES "review"."report_qa_observations"("company_id","submission_id","observation_no") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."report_equipment_lines" ADD CONSTRAINT "report_equipment_lines_submission_id_fkey" FOREIGN KEY ("company_id","submission_id") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."report_qa_observations" ADD CONSTRAINT "report_qa_observations_submission_id_fkey" FOREIGN KEY ("company_id","submission_id") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."report_stock_lines" ADD CONSTRAINT "report_stock_lines_submission_id_fkey" FOREIGN KEY ("company_id","submission_id") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review"."report_submissions" ADD CONSTRAINT "report_submissions_submission_id_fkey" FOREIGN KEY ("company_id","submission_id") REFERENCES "review"."submissions"("company_id","submission_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expense_submissions_company_id_source_issue_id_idx" ON "review"."expense_submissions" USING btree ("company_id","source_issue_id","submission_id");--> statement-breakpoint
CREATE INDEX "files_company_id_submission_id_idx" ON "review"."files" USING btree ("company_id","submission_id","position","file_id");--> statement-breakpoint
CREATE INDEX "files_company_id_issue_id_idx" ON "review"."files" USING btree ("company_id","issue_id","position","file_id");--> statement-breakpoint
CREATE INDEX "files_company_id_uploaded_by_created_at_idx" ON "review"."files" USING btree ("company_id","uploaded_by","created_at");--> statement-breakpoint
CREATE INDEX "issue_logs_company_id_created_at_idx" ON "review"."issue_logs" USING btree ("company_id","created_at","issue_id");--> statement-breakpoint
CREATE INDEX "issue_logs_company_id_job_id_created_at_idx" ON "review"."issue_logs" USING btree ("company_id","job_id","created_at","issue_id");--> statement-breakpoint
CREATE INDEX "issue_logs_company_id_reported_by_created_at_idx" ON "review"."issue_logs" USING btree ("company_id","reported_by","created_at","issue_id");--> statement-breakpoint
CREATE INDEX "submission_limit_notices_company_id_first_hit_at_idx" ON "review"."submission_limit_notices" USING btree ("company_id","first_hit_at","notice_id");