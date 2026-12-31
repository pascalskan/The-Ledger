CREATE TABLE "portal"."document_shares" (
	"share_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"job_id" uuid,
	"kind" text NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"report_submission_id" uuid,
	"source_file_id" uuid,
	"correction_no" integer,
	"work_summary" text,
	"storage_key" text,
	"content_type" text,
	"size_bytes" integer,
	"status" text DEFAULT 'active' NOT NULL,
	"shared_by" uuid NOT NULL,
	"shared_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"created_xact" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	CONSTRAINT "document_shares_pkey" PRIMARY KEY("company_id","share_id"),
	CONSTRAINT "document_shares_storage_key_key" UNIQUE("company_id","storage_key"),
	CONSTRAINT "document_shares_kind_check" CHECK (kind IN ('report_summary','report_photo')),
	CONSTRAINT "document_shares_category_check" CHECK (category IN ('work_report','qa_summary','site_photo','risk_assessment','method_statement','certificate','other')),
	CONSTRAINT "document_shares_title_check" CHECK (length(title) BETWEEN 1 AND 150 AND title = btrim(title) AND title !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "document_shares_status_check" CHECK (status IN ('active','revoked')),
	CONSTRAINT "document_shares_revoked_check" CHECK ((status = 'revoked') = (revoked_by IS NOT NULL) AND (revoked_by IS NULL) = (revoked_at IS NULL)),
	CONSTRAINT "document_shares_report_summary_check" CHECK (kind <> 'report_summary' OR (job_id IS NOT NULL AND report_submission_id IS NOT NULL AND correction_no IS NOT NULL AND correction_no >= 0 AND work_summary IS NOT NULL AND length(work_summary) BETWEEN 1 AND 2000 AND source_file_id IS NULL AND storage_key IS NULL AND content_type IS NULL AND size_bytes IS NULL)),
	CONSTRAINT "document_shares_report_photo_check" CHECK (kind <> 'report_photo' OR (job_id IS NOT NULL AND report_submission_id IS NOT NULL AND source_file_id IS NOT NULL AND storage_key IS NOT NULL AND content_type IS NOT NULL AND content_type IN ('image/jpeg','image/png') AND size_bytes IS NOT NULL AND size_bytes > 0 AND correction_no IS NULL AND work_summary IS NULL))
);
--> statement-breakpoint
CREATE TABLE "portal"."share_observations" (
	"company_id" uuid NOT NULL,
	"share_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"type" text NOT NULL,
	"description" text NOT NULL,
	CONSTRAINT "share_observations_pkey" PRIMARY KEY("company_id","share_id","line_no"),
	CONSTRAINT "share_observations_type_check" CHECK (type IN ('completed','incomplete','site_condition','client_asset','defect','safety')),
	CONSTRAINT "share_observations_line_no_check" CHECK (line_no >= 1),
	CONSTRAINT "share_observations_description_check" CHECK (length(description) BETWEEN 1 AND 500)
);
--> statement-breakpoint
ALTER TABLE "portal"."share_observations" ADD CONSTRAINT "share_observations_share_id_fkey" FOREIGN KEY ("company_id","share_id") REFERENCES "portal"."document_shares"("company_id","share_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_shares_company_id_shared_at_share_id_idx" ON "portal"."document_shares" USING btree ("company_id","shared_at","share_id");--> statement-breakpoint
CREATE INDEX "document_shares_client_id_shared_at_share_id_idx" ON "portal"."document_shares" USING btree ("company_id","client_id","shared_at","share_id");--> statement-breakpoint
CREATE INDEX "document_shares_job_id_share_id_idx" ON "portal"."document_shares" USING btree ("company_id","job_id","share_id");--> statement-breakpoint
CREATE INDEX "document_shares_site_id_share_id_idx" ON "portal"."document_shares" USING btree ("company_id","site_id","share_id");