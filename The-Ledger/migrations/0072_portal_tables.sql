CREATE SCHEMA "portal";
--> statement-breakpoint
CREATE TABLE "portal"."account_sites" (
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"added_by" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "account_sites_pkey" PRIMARY KEY("company_id","account_id","site_id","added_at"),
	CONSTRAINT "account_sites_removed_check" CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
--> statement-breakpoint
CREATE TABLE "portal"."accounts" (
	"account_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"email" text NOT NULL,
	"contact_name" text NOT NULL,
	"status" text DEFAULT 'invited' NOT NULL,
	"all_sites" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"deactivated_at" timestamp with time zone,
	"deactivated_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "accounts_pkey" PRIMARY KEY("company_id","account_id"),
	CONSTRAINT "accounts_client_id_key" UNIQUE("company_id","client_id"),
	CONSTRAINT "accounts_email_check" CHECK (length(email) <= 254 AND email ~ '^[!-~]+$' AND email = lower(email COLLATE "C") AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
	CONSTRAINT "accounts_contact_name_check" CHECK (length(contact_name) BETWEEN 1 AND 100 AND contact_name = btrim(contact_name) AND contact_name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "accounts_status_check" CHECK (status IN ('invited','active','deactivated')),
	CONSTRAINT "accounts_deactivated_check" CHECK ((status = 'deactivated') = (deactivated_at IS NOT NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
--> statement-breakpoint
CREATE TABLE "portal"."credentials" (
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"password_hash" text,
	"changed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "credentials_pkey" PRIMARY KEY("company_id","account_id"),
	CONSTRAINT "credentials_password_hash_check" CHECK (password_hash ~ '^\$2[aby]\$12\$[./A-Za-z0-9]{53}$')
);
--> statement-breakpoint
CREATE TABLE "portal"."job_summaries" (
	"company_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"written_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "job_summaries_pkey" PRIMARY KEY("company_id","job_id"),
	CONSTRAINT "job_summaries_summary_check" CHECK (length(summary) BETWEEN 1 AND 2000 AND summary = btrim(summary) AND summary !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
CREATE TABLE "portal"."password_tokens" (
	"token_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"address_hash" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	CONSTRAINT "password_tokens_pkey" PRIMARY KEY("company_id","token_id"),
	CONSTRAINT "password_tokens_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "password_tokens_token_hash_check" CHECK (octet_length(token_hash) = 32),
	CONSTRAINT "password_tokens_address_hash_check" CHECK (octet_length(address_hash) = 32),
	CONSTRAINT "password_tokens_purpose_check" CHECK (purpose IN ('invitation','reset')),
	CONSTRAINT "password_tokens_ended_check" CHECK (used_at IS NULL OR superseded_at IS NULL),
	CONSTRAINT "password_tokens_lifetime_check" CHECK (expires_at <= created_at + interval '72 hours')
);
--> statement-breakpoint
CREATE TABLE "portal"."refresh_tokens" (
	"token_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"rotated_at" timestamp with time zone,
	CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY("company_id","token_id"),
	CONSTRAINT "refresh_tokens_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "refresh_tokens_token_hash_check" CHECK (octet_length(token_hash) = 32)
);
--> statement-breakpoint
CREATE TABLE "portal"."sessions" (
	"session_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"absolute_expires_at" timestamp with time zone NOT NULL,
	"lifecycle_version" integer NOT NULL,
	"client_switch_offs" integer NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	CONSTRAINT "sessions_pkey" PRIMARY KEY("company_id","session_id"),
	CONSTRAINT "sessions_revoked_reason_check" CHECK (revoked_reason IN ('logout','password_reset','address_changed','deactivated','reactivated','sessions_ended','tenant_suspended','tenant_terminated','token_reuse','session_limit')),
	CONSTRAINT "sessions_revoked_at_check" CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
);
--> statement-breakpoint
CREATE TABLE "portal"."sign_in_attempts" (
	"address_hash" "bytea" NOT NULL,
	"purpose" text NOT NULL,
	"failure_count" integer NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"blocked_until" timestamp with time zone,
	CONSTRAINT "sign_in_attempts_pkey" PRIMARY KEY("address_hash","purpose"),
	CONSTRAINT "sign_in_attempts_address_hash_check" CHECK (octet_length(address_hash) = 32),
	CONSTRAINT "sign_in_attempts_purpose_check" CHECK (purpose IN ('sign_in','reset','invitation')),
	CONSTRAINT "sign_in_attempts_failure_count_check" CHECK (failure_count >= 0)
);
--> statement-breakpoint
CREATE TABLE "portal"."staff_client_names" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"first_name" text NOT NULL,
	"role_label" text NOT NULL,
	"set_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "staff_client_names_pkey" PRIMARY KEY("company_id","user_id"),
	CONSTRAINT "staff_client_names_first_name_check" CHECK (length(first_name) BETWEEN 1 AND 50 AND first_name = btrim(first_name) AND first_name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "staff_client_names_role_label_check" CHECK (length(role_label) BETWEEN 1 AND 50 AND role_label = btrim(role_label) AND role_label !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
ALTER TABLE "portal"."account_sites" ADD CONSTRAINT "account_sites_account_id_fkey" FOREIGN KEY ("company_id","account_id") REFERENCES "portal"."accounts"("company_id","account_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal"."credentials" ADD CONSTRAINT "credentials_account_id_fkey" FOREIGN KEY ("company_id","account_id") REFERENCES "portal"."accounts"("company_id","account_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal"."password_tokens" ADD CONSTRAINT "password_tokens_account_id_fkey" FOREIGN KEY ("company_id","account_id") REFERENCES "portal"."accounts"("company_id","account_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal"."refresh_tokens" ADD CONSTRAINT "refresh_tokens_session_id_fkey" FOREIGN KEY ("company_id","session_id") REFERENCES "portal"."sessions"("company_id","session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal"."sessions" ADD CONSTRAINT "sessions_account_id_fkey" FOREIGN KEY ("company_id","account_id") REFERENCES "portal"."accounts"("company_id","account_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_sites_live_key" ON "portal"."account_sites" USING btree ("company_id","account_id","site_id") WHERE removed_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_email_key" ON "portal"."accounts" USING btree ("email") WHERE status <> 'deactivated';--> statement-breakpoint
CREATE INDEX "accounts_company_id_created_at_account_id_idx" ON "portal"."accounts" USING btree ("company_id","created_at","account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "password_tokens_live_link_key" ON "portal"."password_tokens" USING btree ("company_id","account_id") WHERE used_at IS NULL AND superseded_at IS NULL;--> statement-breakpoint
CREATE INDEX "password_tokens_account_id_expires_at_idx" ON "portal"."password_tokens" USING btree ("company_id","account_id","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "refresh_tokens_live_token_key" ON "portal"."refresh_tokens" USING btree ("company_id","session_id") WHERE rotated_at IS NULL;--> statement-breakpoint
CREATE INDEX "sessions_company_id_account_id_idx" ON "portal"."sessions" USING btree ("company_id","account_id") WHERE revoked_at IS NULL;