CREATE SCHEMA "operational";
--> statement-breakpoint
CREATE TABLE "operational"."clients" (
	"client_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"email" text,
	"phone" text,
	"billing_address" text,
	"payment_terms_days" integer,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "clients_pkey" PRIMARY KEY("company_id","client_id"),
	CONSTRAINT "clients_name_check" CHECK (length(name) BETWEEN 1 AND 200 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "clients_status_check" CHECK (status IN ('active','inactive')),
	CONSTRAINT "clients_email_check" CHECK (length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
	CONSTRAINT "clients_phone_check" CHECK (length(phone) <= 40 AND phone ~ '^[0-9+()./ -]+$'),
	CONSTRAINT "clients_billing_address_check" CHECK (length(billing_address) BETWEEN 1 AND 500 AND billing_address = btrim(billing_address) AND billing_address !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "clients_payment_terms_days_check" CHECK (payment_terms_days BETWEEN 0 AND 365)
);
--> statement-breakpoint
CREATE TABLE "operational"."pm_profiles" (
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"profile_label" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "pm_profiles_pkey" PRIMARY KEY("company_id","user_id"),
	CONSTRAINT "pm_profiles_profile_label_check" CHECK (length(profile_label) BETWEEN 1 AND 50 AND profile_label = btrim(profile_label) AND profile_label !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "operational"."site_contacts" (
	"contact_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"role" text,
	"phone" text,
	"email" text,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "site_contacts_pkey" PRIMARY KEY("company_id","contact_id"),
	CONSTRAINT "site_contacts_kind_check" CHECK (kind IN ('site','emergency')),
	CONSTRAINT "site_contacts_name_check" CHECK (length(name) BETWEEN 1 AND 200 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "site_contacts_role_check" CHECK (length(role) BETWEEN 1 AND 100 AND role = btrim(role) AND role !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "site_contacts_phone_check" CHECK (length(phone) <= 40 AND phone ~ '^[0-9+()./ -]+$'),
	CONSTRAINT "site_contacts_email_check" CHECK (length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
	CONSTRAINT "site_contacts_removed_check" CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
--> statement-breakpoint
CREATE TABLE "operational"."sites" (
	"site_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"address_street" text NOT NULL,
	"address_city" text NOT NULL,
	"address_postcode" text NOT NULL,
	"address_country" text NOT NULL,
	"site_type" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"assigned_pm_id" uuid,
	"access_notes" text,
	"latitude" double precision,
	"longitude" double precision,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "sites_pkey" PRIMARY KEY("company_id","site_id"),
	CONSTRAINT "sites_site_id_client_id_key" UNIQUE("company_id","site_id","client_id"),
	CONSTRAINT "sites_name_check" CHECK (length(name) BETWEEN 1 AND 200 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "sites_address_check" CHECK (length(address_street) BETWEEN 1 AND 200 AND address_street = btrim(address_street) AND address_street !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]' AND length(address_city) BETWEEN 1 AND 100 AND address_city = btrim(address_city) AND address_city !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]' AND length(address_postcode) BETWEEN 1 AND 20 AND address_postcode = btrim(address_postcode) AND address_postcode !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]' AND address_country ~ '^[A-Z]{2}$'),
	CONSTRAINT "sites_site_type_check" CHECK (site_type IN ('office','retail','industrial','residential','healthcare','educational','hospitality','outdoor','mixed_use','other')),
	CONSTRAINT "sites_status_check" CHECK (status IN ('active','inactive','archived')),
	CONSTRAINT "sites_access_notes_check" CHECK (length(access_notes) BETWEEN 1 AND 4000 AND access_notes = btrim(access_notes) AND access_notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "sites_coordinates_check" CHECK ((latitude IS NULL) = (longitude IS NULL) AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180),
	CONSTRAINT "sites_archived_check" CHECK ((status = 'archived') = (archived_at IS NOT NULL) AND (archived_at IS NULL) = (archived_by IS NULL))
);
--> statement-breakpoint
CREATE TABLE "operational"."worker_profiles" (
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"classification" text NOT NULL,
	"profile_label" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "worker_profiles_pkey" PRIMARY KEY("company_id","user_id"),
	CONSTRAINT "worker_profiles_classification_check" CHECK (classification IN ('employee','contractor')),
	CONSTRAINT "worker_profiles_profile_label_check" CHECK (length(profile_label) BETWEEN 1 AND 50 AND profile_label = btrim(profile_label) AND profile_label !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "operational"."worker_rates" (
	"rate_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"rate" numeric(10, 2) NOT NULL,
	"rate_currency" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "operational"."worker_rates_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "worker_rates_pkey" PRIMARY KEY("company_id","rate_id"),
	CONSTRAINT "worker_rates_rate_check" CHECK (rate > 0 AND rate <> 'NaN'),
	CONSTRAINT "worker_rates_rate_currency_check" CHECK (rate_currency = 'GBP')
);
--> statement-breakpoint
ALTER TABLE "operational"."site_contacts" ADD CONSTRAINT "site_contacts_site_id_fkey" FOREIGN KEY ("company_id","site_id") REFERENCES "operational"."sites"("company_id","site_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."sites" ADD CONSTRAINT "sites_client_id_fkey" FOREIGN KEY ("company_id","client_id") REFERENCES "operational"."clients"("company_id","client_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational"."worker_rates" ADD CONSTRAINT "worker_rates_worker_id_fkey" FOREIGN KEY ("company_id","worker_id") REFERENCES "operational"."worker_profiles"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clients_company_id_status_client_id_idx" ON "operational"."clients" USING btree ("company_id","status","client_id");--> statement-breakpoint
CREATE INDEX "site_contacts_company_id_site_id_contact_id_idx" ON "operational"."site_contacts" USING btree ("company_id","site_id","contact_id");--> statement-breakpoint
CREATE INDEX "sites_company_id_client_id_site_id_idx" ON "operational"."sites" USING btree ("company_id","client_id","site_id");--> statement-breakpoint
CREATE INDEX "sites_company_id_assigned_pm_id_site_id_idx" ON "operational"."sites" USING btree ("company_id","assigned_pm_id","site_id");--> statement-breakpoint
CREATE INDEX "worker_rates_company_id_worker_id_set_at_idx" ON "operational"."worker_rates" USING btree ("company_id","worker_id","set_at");