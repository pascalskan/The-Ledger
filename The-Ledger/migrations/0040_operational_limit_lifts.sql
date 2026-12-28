CREATE TABLE "operational"."limit_lifts" (
	"lift_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"lifted_by" uuid NOT NULL,
	"lifted_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "limit_lifts_pkey" PRIMARY KEY("company_id","lift_id")
);
--> statement-breakpoint
CREATE INDEX "limit_lifts_company_id_user_id_lifted_at_idx" ON "operational"."limit_lifts" USING btree ("company_id","user_id","lifted_at");