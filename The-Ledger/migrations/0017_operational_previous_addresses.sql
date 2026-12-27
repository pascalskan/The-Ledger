CREATE TABLE "operational"."previous_addresses" (
	"address_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"client_id" uuid,
	"site_id" uuid,
	"billing_address" text,
	"address_street" text,
	"address_city" text,
	"address_postcode" text,
	"address_country" text,
	"replaced_by" uuid NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "previous_addresses_pkey" PRIMARY KEY("company_id","address_id"),
	CONSTRAINT "previous_addresses_target_check" CHECK (num_nonnulls(client_id, site_id) = 1 AND (client_id IS NULL OR num_nonnulls(address_street, address_city, address_postcode, address_country) = 0) AND (site_id IS NULL OR billing_address IS NULL)),
	CONSTRAINT "previous_addresses_address_check" CHECK (CASE WHEN client_id IS NOT NULL AND site_id IS NULL THEN billing_address IS NOT NULL AND num_nonnulls(address_street, address_city, address_postcode, address_country) = 0 WHEN site_id IS NOT NULL AND client_id IS NULL THEN billing_address IS NULL AND num_nonnulls(address_street, address_city, address_postcode, address_country) = 4 ELSE true END AND length(billing_address) BETWEEN 1 AND 500 AND billing_address = btrim(billing_address) AND billing_address !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]' AND length(address_street) BETWEEN 1 AND 200 AND address_street = btrim(address_street) AND address_street !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]' AND length(address_city) BETWEEN 1 AND 100 AND address_city = btrim(address_city) AND address_city !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]' AND length(address_postcode) BETWEEN 1 AND 20 AND address_postcode = btrim(address_postcode) AND address_postcode !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]' AND address_country ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
ALTER TABLE "operational"."previous_addresses" ADD CONSTRAINT "previous_addresses_client_id_fkey" FOREIGN KEY ("company_id","client_id") REFERENCES "operational"."clients"("company_id","client_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."previous_addresses" ADD CONSTRAINT "previous_addresses_site_id_fkey" FOREIGN KEY ("company_id","site_id") REFERENCES "operational"."sites"("company_id","site_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "previous_addresses_company_id_client_id_replaced_at_idx" ON "operational"."previous_addresses" USING btree ("company_id","client_id","replaced_at","address_id");--> statement-breakpoint
CREATE INDEX "previous_addresses_company_id_site_id_replaced_at_idx" ON "operational"."previous_addresses" USING btree ("company_id","site_id","replaced_at","address_id");