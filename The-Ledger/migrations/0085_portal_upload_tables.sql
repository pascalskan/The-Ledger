CREATE TABLE "portal"."uploads" (
	"upload_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"job_id" uuid,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_key" text,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "uploads_pkey" PRIMARY KEY("company_id","upload_id"),
	CONSTRAINT "uploads_storage_key_key" UNIQUE("company_id","storage_key"),
	CONSTRAINT "uploads_content_type_check" CHECK (content_type IN ('application/pdf','image/jpeg','image/png')),
	CONSTRAINT "uploads_size_bytes_check" CHECK (size_bytes BETWEEN 1 AND 10485760),
	CONSTRAINT "uploads_storage_key_check" CHECK (storage_key ~ ('^' || company_id::text || '/files/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
);
--> statement-breakpoint
ALTER TABLE "portal"."document_shares" DROP CONSTRAINT "document_shares_storage_key_key";--> statement-breakpoint
ALTER TABLE "portal"."document_shares" DROP CONSTRAINT "document_shares_kind_check";--> statement-breakpoint
ALTER TABLE "portal"."document_shares" ADD COLUMN "upload_id" uuid;--> statement-breakpoint
CREATE INDEX "uploads_company_id_uploaded_by_created_at_idx" ON "portal"."uploads" USING btree ("company_id","uploaded_by","created_at");--> statement-breakpoint
CREATE INDEX "uploads_site_id_job_id_created_at_idx" ON "portal"."uploads" USING btree ("company_id","site_id","job_id","created_at","upload_id");--> statement-breakpoint
ALTER TABLE "portal"."document_shares" ADD CONSTRAINT "document_shares_upload_id_fkey" FOREIGN KEY ("company_id","upload_id") REFERENCES "portal"."uploads"("company_id","upload_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_shares_storage_key_idx" ON "portal"."document_shares" USING btree ("company_id","storage_key") WHERE kind <> 'file';--> statement-breakpoint
ALTER TABLE "portal"."document_shares" ADD CONSTRAINT "document_shares_upload_check" CHECK ((kind = 'file') = (upload_id IS NOT NULL));--> statement-breakpoint
ALTER TABLE "portal"."document_shares" ADD CONSTRAINT "document_shares_file_check" CHECK (kind <> 'file' OR (report_submission_id IS NULL AND source_file_id IS NULL AND correction_no IS NULL AND work_summary IS NULL AND storage_key IS NOT NULL AND content_type IS NOT NULL AND content_type IN ('application/pdf','image/jpeg','image/png') AND size_bytes IS NOT NULL AND size_bytes > 0));--> statement-breakpoint
ALTER TABLE "portal"."document_shares" ADD CONSTRAINT "document_shares_kind_check" CHECK (kind IN ('report_summary','report_photo','file'));