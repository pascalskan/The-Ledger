CREATE TABLE "portal"."client_requests" (
	"request_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"request_key" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"type" text NOT NULL,
	"subject" text NOT NULL,
	"details" text NOT NULL,
	"site_id" uuid,
	"job_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"acknowledged_by" uuid,
	"acknowledged_at" timestamp with time zone,
	"started_by" uuid,
	"started_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolution_note" text,
	"declined_by" uuid,
	"declined_at" timestamp with time zone,
	"decline_reason" text,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"resulting_job_id" uuid,
	"linked_by" uuid,
	"linked_at" timestamp with time zone,
	CONSTRAINT "client_requests_pkey" PRIMARY KEY("company_id","request_id"),
	CONSTRAINT "client_requests_request_key_key" UNIQUE("company_id","client_id","request_key"),
	CONSTRAINT "client_requests_resulting_job_id_key" UNIQUE("company_id","resulting_job_id"),
	CONSTRAINT "client_requests_type_check" CHECK (type IN ('additional_service','quality_complaint','site_access','document_request','billing_query','scheduling_change','emergency','general_enquiry')),
	CONSTRAINT "client_requests_status_check" CHECK (status IN ('open','acknowledged','in_progress','resolved','closed','declined')),
	CONSTRAINT "client_requests_subject_check" CHECK (length(subject) BETWEEN 1 AND 150 AND subject = btrim(subject) AND subject !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "client_requests_details_check" CHECK (length(details) BETWEEN 1 AND 2000 AND details = btrim(details) AND details !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "client_requests_resolution_note_check" CHECK (length(resolution_note) BETWEEN 1 AND 2000 AND resolution_note = btrim(resolution_note) AND resolution_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "client_requests_decline_reason_check" CHECK (length(decline_reason) BETWEEN 1 AND 2000 AND decline_reason = btrim(decline_reason) AND decline_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "client_requests_job_site_check" CHECK (job_id IS NULL OR site_id IS NOT NULL),
	CONSTRAINT "client_requests_acknowledged_check" CHECK ((acknowledged_by IS NULL) = (acknowledged_at IS NULL)),
	CONSTRAINT "client_requests_started_check" CHECK ((started_by IS NULL) = (started_at IS NULL)),
	CONSTRAINT "client_requests_resolved_check" CHECK ((status IN ('resolved','closed')) = (resolved_by IS NOT NULL) AND (resolved_by IS NULL) = (resolved_at IS NULL) AND (resolved_by IS NULL) = (resolution_note IS NULL)),
	CONSTRAINT "client_requests_declined_check" CHECK ((status = 'declined') = (declined_by IS NOT NULL) AND (declined_by IS NULL) = (declined_at IS NULL) AND (declined_by IS NULL) = (decline_reason IS NULL)),
	CONSTRAINT "client_requests_closed_check" CHECK ((status = 'closed') = (closed_by IS NOT NULL) AND (closed_by IS NULL) = (closed_at IS NULL)),
	CONSTRAINT "client_requests_linked_check" CHECK ((resulting_job_id IS NULL) = (linked_by IS NULL) AND (resulting_job_id IS NULL) = (linked_at IS NULL))
);
--> statement-breakpoint
ALTER TABLE "portal"."client_requests" ADD CONSTRAINT "client_requests_account_id_fkey" FOREIGN KEY ("company_id","account_id") REFERENCES "portal"."accounts"("company_id","account_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_requests_company_id_submitted_at_request_id_idx" ON "portal"."client_requests" USING btree ("company_id","submitted_at","request_id");--> statement-breakpoint
CREATE INDEX "client_requests_client_id_submitted_at_request_id_idx" ON "portal"."client_requests" USING btree ("company_id","client_id","submitted_at","request_id");--> statement-breakpoint
CREATE INDEX "client_requests_status_submitted_at_request_id_idx" ON "portal"."client_requests" USING btree ("company_id","status","submitted_at","request_id");--> statement-breakpoint
CREATE INDEX "client_requests_job_id_request_id_idx" ON "portal"."client_requests" USING btree ("company_id","job_id","request_id");--> statement-breakpoint
CREATE INDEX "client_requests_site_id_request_id_idx" ON "portal"."client_requests" USING btree ("company_id","site_id","request_id");