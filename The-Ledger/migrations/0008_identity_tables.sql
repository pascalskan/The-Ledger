CREATE SCHEMA "identity";
--> statement-breakpoint
CREATE TABLE "identity"."address_history" (
	"change_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"previous_email" text NOT NULL,
	"new_email" text NOT NULL,
	"changed_by" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "address_history_pkey" PRIMARY KEY("change_id"),
	CONSTRAINT "address_history_previous_email_check" CHECK (length(previous_email) <= 254 AND previous_email ~ '^[!-~]+$' AND previous_email = lower(previous_email COLLATE "C") AND previous_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
	CONSTRAINT "address_history_new_email_check" CHECK (length(new_email) <= 254 AND new_email ~ '^[!-~]+$' AND new_email = lower(new_email COLLATE "C") AND new_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);
--> statement-breakpoint
CREATE TABLE "identity"."authenticators" (
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"secret_box" "bytea",
	"secret_nonce" "bytea",
	"key_id" text,
	"confirmed_at" timestamp with time zone,
	"pending_box" "bytea",
	"pending_nonce" "bytea",
	"pending_key_id" text,
	"pending_created_at" timestamp with time zone,
	"pending_from_recovery" boolean,
	"changes_held_until" timestamp with time zone,
	"last_used_step" bigint,
	"recent_failures" timestamp with time zone[] DEFAULT '{}' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "authenticators_pkey" PRIMARY KEY("user_id"),
	CONSTRAINT "authenticators_secret_box_check" CHECK (octet_length(secret_box) = 36),
	CONSTRAINT "authenticators_secret_nonce_check" CHECK (octet_length(secret_nonce) = 12),
	CONSTRAINT "authenticators_pending_box_check" CHECK (octet_length(pending_box) = 36),
	CONSTRAINT "authenticators_pending_nonce_check" CHECK (octet_length(pending_nonce) = 12),
	CONSTRAINT "authenticators_secret_check" CHECK (num_nulls(secret_box, secret_nonce, key_id, confirmed_at) IN (0, 4)),
	CONSTRAINT "authenticators_pending_check" CHECK (num_nulls(pending_box, pending_nonce, pending_key_id, pending_created_at, pending_from_recovery) IN (0, 5)),
	CONSTRAINT "authenticators_recent_failures_check" CHECK (cardinality(recent_failures) <= 30)
);
--> statement-breakpoint
CREATE TABLE "identity"."company_guards" (
	"company_id" uuid NOT NULL,
	"locked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_guards_pkey" PRIMARY KEY("company_id")
);
--> statement-breakpoint
CREATE TABLE "identity"."credentials" (
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"password_hash" text,
	"password_set_at" timestamp with time zone,
	"reentry_count" integer DEFAULT 0 NOT NULL,
	"reentry_window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reentry_blocked_until" timestamp with time zone,
	"email_code_sends" timestamp with time zone[] DEFAULT '{}' NOT NULL,
	"email_code_last_send_at" timestamp with time zone,
	"email_code_failures" timestamp with time zone[] DEFAULT '{}' NOT NULL,
	"email_code_refunds" timestamp with time zone[] DEFAULT '{}' NOT NULL,
	CONSTRAINT "credentials_pkey" PRIMARY KEY("user_id"),
	CONSTRAINT "credentials_password_hash_check" CHECK (password_hash ~ '^\$2[aby]\$12\$[./A-Za-z0-9]{53}$'),
	CONSTRAINT "credentials_password_set_at_check" CHECK ((password_hash IS NULL) = (password_set_at IS NULL)),
	CONSTRAINT "credentials_reentry_count_check" CHECK (reentry_count >= 0),
	CONSTRAINT "credentials_email_code_sends_check" CHECK (cardinality(email_code_sends) <= 10),
	CONSTRAINT "credentials_email_code_failures_check" CHECK (cardinality(email_code_failures) <= 30),
	CONSTRAINT "credentials_email_code_refunds_check" CHECK (cardinality(email_code_refunds) <= 10)
);
--> statement-breakpoint
CREATE TABLE "identity"."custom_roles" (
	"custom_role_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"permission_keys" text[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "custom_roles_pkey" PRIMARY KEY("custom_role_id"),
	CONSTRAINT "custom_roles_company_id_custom_role_id_key" UNIQUE("company_id","custom_role_id"),
	CONSTRAINT "custom_roles_name_check" CHECK (length(name) BETWEEN 1 AND 100 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "custom_roles_description_check" CHECK (length(description) <= 500 AND description !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "custom_roles_permission_keys_check" CHECK (array_to_string(permission_keys, ',', '?') ~ '^([a-z][a-z_]{1,49}(,[a-z][a-z_]{1,49})*)?$' AND cardinality(string_to_array(array_to_string(permission_keys, ','), ',')) = cardinality(permission_keys))
);
--> statement-breakpoint
CREATE TABLE "identity"."password_tokens" (
	"token_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"address_hash" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	CONSTRAINT "password_tokens_pkey" PRIMARY KEY("token_id"),
	CONSTRAINT "password_tokens_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "password_tokens_token_hash_check" CHECK (octet_length(token_hash) = 32),
	CONSTRAINT "password_tokens_address_hash_check" CHECK (octet_length(address_hash) = 32),
	CONSTRAINT "password_tokens_purpose_check" CHECK (purpose IN ('invitation','reset','two_factor')),
	CONSTRAINT "password_tokens_ended_check" CHECK (used_at IS NULL OR superseded_at IS NULL),
	CONSTRAINT "password_tokens_lifetime_check" CHECK (expires_at <= created_at + interval '72 hours')
);
--> statement-breakpoint
CREATE TABLE "identity"."recovery_codes" (
	"code_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "recovery_codes_pkey" PRIMARY KEY("code_id"),
	CONSTRAINT "recovery_codes_user_id_code_hash_key" UNIQUE("user_id","code_hash"),
	CONSTRAINT "recovery_codes_code_hash_check" CHECK (octet_length(code_hash) = 32)
);
--> statement-breakpoint
CREATE TABLE "identity"."refresh_tokens" (
	"token_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"rotated_at" timestamp with time zone,
	CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY("token_id"),
	CONSTRAINT "refresh_tokens_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "refresh_tokens_token_hash_check" CHECK (octet_length(token_hash) = 32)
);
--> statement-breakpoint
CREATE TABLE "identity"."sessions" (
	"session_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"tenant_lifecycle_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"absolute_expires_at" timestamp with time zone NOT NULL,
	"may_replace_authenticator" boolean DEFAULT false NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	CONSTRAINT "sessions_pkey" PRIMARY KEY("session_id"),
	CONSTRAINT "sessions_company_id_session_id_key" UNIQUE("company_id","session_id"),
	CONSTRAINT "sessions_revoke_reason_check" CHECK (revoke_reason IN ('logout','revoke_all','password_reset','role_changed','deactivated','reactivated','two_factor_changed','tenant_suspended','tenant_terminated','token_reuse','session_limit')),
	CONSTRAINT "sessions_revoked_at_check" CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
);
--> statement-breakpoint
CREATE TABLE "identity"."sign_in_addresses" (
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"email" text NOT NULL,
	"released_at" timestamp with time zone,
	CONSTRAINT "sign_in_addresses_pkey" PRIMARY KEY("user_id"),
	CONSTRAINT "sign_in_addresses_email_check" CHECK (length(email) <= 254 AND email ~ '^[!-~]+$' AND email = lower(email COLLATE "C") AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);
--> statement-breakpoint
CREATE TABLE "identity"."sign_in_attempts" (
	"address_hash" "bytea" NOT NULL,
	"purpose" text NOT NULL,
	"failure_count" integer NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"blocked_until" timestamp with time zone,
	CONSTRAINT "sign_in_attempts_pkey" PRIMARY KEY("address_hash","purpose"),
	CONSTRAINT "sign_in_attempts_address_hash_check" CHECK (octet_length(address_hash) = 32),
	CONSTRAINT "sign_in_attempts_purpose_check" CHECK (purpose IN ('sign_in','reset','invitation','two_factor')),
	CONSTRAINT "sign_in_attempts_failure_count_check" CHECK (failure_count >= 0)
);
--> statement-breakpoint
CREATE TABLE "identity"."sign_in_challenges" (
	"challenge_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"password_set_at" timestamp with time zone NOT NULL,
	"method" text NOT NULL,
	"enrolled_at" timestamp with time zone,
	"password_checked_at" timestamp with time zone NOT NULL,
	"code_box" "bytea",
	"code_nonce" "bytea",
	"code_key_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"recovery_failures" integer DEFAULT 0 NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "sign_in_challenges_pkey" PRIMARY KEY("challenge_id"),
	CONSTRAINT "sign_in_challenges_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "sign_in_challenges_token_hash_check" CHECK (octet_length(token_hash) = 32),
	CONSTRAINT "sign_in_challenges_method_check" CHECK (method IN ('app','email')),
	CONSTRAINT "sign_in_challenges_enrolled_at_check" CHECK ((method = 'app') = (enrolled_at IS NOT NULL)),
	CONSTRAINT "sign_in_challenges_code_check" CHECK (num_nonnulls(code_box, code_nonce, code_key_id) = CASE WHEN method = 'email' THEN 3 ELSE 0 END)
);
--> statement-breakpoint
CREATE TABLE "identity"."user_custom_roles" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"custom_role_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "identity"."user_roles" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_roles_pkey" PRIMARY KEY("user_id","role"),
	CONSTRAINT "user_roles_role_check" CHECK (role IN ('ceo','pm','worker'))
);
--> statement-breakpoint
CREATE TABLE "identity"."users" (
	"user_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"status" text DEFAULT 'invited' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	"deactivated_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_pkey" PRIMARY KEY("user_id"),
	CONSTRAINT "users_company_id_user_id_key" UNIQUE("company_id","user_id"),
	CONSTRAINT "users_display_name_check" CHECK (length(display_name) BETWEEN 1 AND 200 AND display_name = btrim(display_name) AND display_name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "users_status_check" CHECK (status IN ('invited','active','deactivated')),
	CONSTRAINT "users_deactivated_at_check" CHECK ((status = 'deactivated') = (deactivated_at IS NOT NULL)),
	CONSTRAINT "users_activated_at_check" CHECK (status <> 'active' OR activated_at IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "identity"."address_history" ADD CONSTRAINT "address_history_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."address_history" ADD CONSTRAINT "address_history_changed_by_fkey" FOREIGN KEY ("company_id","changed_by") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."authenticators" ADD CONSTRAINT "authenticators_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."credentials" ADD CONSTRAINT "credentials_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."password_tokens" ADD CONSTRAINT "password_tokens_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."recovery_codes" ADD CONSTRAINT "recovery_codes_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."refresh_tokens" ADD CONSTRAINT "refresh_tokens_session_id_fkey" FOREIGN KEY ("company_id","session_id") REFERENCES "identity"."sessions"("company_id","session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."sign_in_addresses" ADD CONSTRAINT "sign_in_addresses_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."sign_in_challenges" ADD CONSTRAINT "sign_in_challenges_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_custom_roles" ADD CONSTRAINT "user_custom_roles_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_custom_roles" ADD CONSTRAINT "user_custom_roles_custom_role_id_fkey" FOREIGN KEY ("company_id","custom_role_id") REFERENCES "identity"."custom_roles"("company_id","custom_role_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."users" ADD CONSTRAINT "users_created_by_fkey" FOREIGN KEY ("company_id","created_by") REFERENCES "identity"."users"("company_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "address_history_company_id_user_id_changed_at_idx" ON "identity"."address_history" USING btree ("company_id","user_id","changed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "password_tokens_live_link_key" ON "identity"."password_tokens" USING btree ("user_id") WHERE purpose IN ('invitation','reset') AND used_at IS NULL AND superseded_at IS NULL;--> statement-breakpoint
CREATE INDEX "password_tokens_user_id_expires_at_idx" ON "identity"."password_tokens" USING btree ("user_id","expires_at") WHERE used_at IS NULL AND superseded_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "refresh_tokens_live_token_key" ON "identity"."refresh_tokens" USING btree ("session_id") WHERE rotated_at IS NULL;--> statement-breakpoint
CREATE INDEX "sessions_company_id_user_id_absolute_expires_at_idx" ON "identity"."sessions" USING btree ("company_id","user_id","absolute_expires_at") WHERE revoked_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "sign_in_addresses_email_key" ON "identity"."sign_in_addresses" USING btree ("email") WHERE released_at IS NULL;--> statement-breakpoint
CREATE INDEX "sign_in_challenges_user_id_expires_at_idx" ON "identity"."sign_in_challenges" USING btree ("user_id","expires_at") WHERE ended_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "user_custom_roles_live_key" ON "identity"."user_custom_roles" USING btree ("user_id","custom_role_id") WHERE removed_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "user_roles_one_role_key" ON "identity"."user_roles" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "users_company_id_created_at_user_id_idx" ON "identity"."users" USING btree ("company_id","created_at","user_id");