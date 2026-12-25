CREATE SCHEMA "tenant";
--> statement-breakpoint
CREATE TABLE "tenant"."companies" (
	"company_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"lifecycle_version" integer DEFAULT 1 NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"terminated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_pkey" PRIMARY KEY("company_id"),
	CONSTRAINT "companies_name_check" CHECK (length(name) BETWEEN 1 AND 200 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "companies_status_check" CHECK (status IN ('active','suspended','terminated')),
	CONSTRAINT "companies_lifecycle_version_check" CHECK (lifecycle_version >= 1),
	CONSTRAINT "companies_terminated_at_check" CHECK ((status = 'terminated') = (terminated_at IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "tenant"."configurations" (
	"company_id" uuid NOT NULL,
	"legal_name" text NOT NULL,
	"address" text,
	"contact_email" text,
	"contact_phone" text,
	"website" text,
	"default_currency" text NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "configurations_pkey" PRIMARY KEY("company_id"),
	CONSTRAINT "configurations_legal_name_check" CHECK (length(legal_name) BETWEEN 1 AND 200 AND legal_name = btrim(legal_name) AND legal_name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "configurations_address_check" CHECK (length(address) BETWEEN 1 AND 500 AND address = btrim(address) AND address !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "configurations_contact_email_check" CHECK (length(contact_email) <= 254 AND contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
	CONSTRAINT "configurations_contact_phone_check" CHECK (length(contact_phone) <= 40 AND contact_phone ~ '^[0-9+()./ -]+$'),
	CONSTRAINT "configurations_website_check" CHECK (length(website) <= 300 AND website ~ '^https?://[^[:space:]]+$'),
	CONSTRAINT "configurations_default_currency_check" CHECK (default_currency ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "tenant"."plans" (
	"plan_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"feature_flags" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_pkey" PRIMARY KEY("plan_id"),
	CONSTRAINT "plans_code_key" UNIQUE("code"),
	CONSTRAINT "plans_code_check" CHECK (code ~ '^[a-z][a-z0-9_]{1,49}$'),
	CONSTRAINT "plans_name_check" CHECK (length(name) BETWEEN 1 AND 100 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "plans_feature_flags_check" CHECK (jsonb_typeof(feature_flags) = 'object'),
	CONSTRAINT "plans_limits_check" CHECK (jsonb_typeof(limits) = 'object')
);
--> statement-breakpoint
CREATE TABLE "tenant"."subscriptions" (
	"subscription_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_pkey" PRIMARY KEY("subscription_id"),
	CONSTRAINT "subscriptions_company_id_key" UNIQUE("company_id")
);
--> statement-breakpoint
ALTER TABLE "tenant"."configurations" ADD CONSTRAINT "configurations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "tenant"."companies"("company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant"."subscriptions" ADD CONSTRAINT "subscriptions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "tenant"."companies"("company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant"."subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "tenant"."plans"("plan_id") ON DELETE restrict ON UPDATE no action;