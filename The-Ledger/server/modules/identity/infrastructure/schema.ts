import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

// The identity schema (Phase 2 spec §3.1 to §3.9). Every constraint is named. The key from each
// company_id to tenant.companies is in a custom migration: a module imports no other module's
// tables. Check expressions use plain column names, with backslashes doubled, as the tenant schema.

export const identitySchema = pgSchema("identity");

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

const forbiddenCharacters = sql`'[\\u0001-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;

const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = (name = "created_at") => at(name).notNull().defaultNow();
const times = (name: string) => at(name).array().notNull().default(sql`'{}'`);
const companyId = () => uuid("company_id").notNull();
const userId = () => uuid("user_id").notNull();
const id = (name: string) => uuid(name).notNull().defaultRandom();

/** A child of a user names the company too, so it can never point across companies (§3.1). */
function userKey(name: string, table: { companyId: AnyPgColumn; userId: AnyPgColumn }, column = table.userId) {
  return foreignKey({
    name,
    columns: [table.companyId, column],
    foreignColumns: [users.companyId, users.userId],
  }).onDelete("restrict");
}

const hashLength = (name: string, column: SQL) => check(name, sql`octet_length(${column}) = 32`);

const emailRule = (column: SQL): SQL =>
  sql`length(${column}) <= 254 AND ${column} ~ '^[!-~]+$' AND ${column} = lower(${column} COLLATE "C") AND ${column} ~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'`;

/** T2-1. */
export const users = identitySchema.table(
  "users",
  {
    userId: id("user_id"),
    companyId: companyId(),
    displayName: text("display_name").notNull(),
    status: text("status").notNull().default("invited"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    activatedAt: at("activated_at"),
    deactivatedAt: at("deactivated_at"),
    updatedAt: createdAt("updated_at"),
  },
  (table) => [
    primaryKey({ name: "users_pkey", columns: [table.userId] }),
    unique("users_company_id_user_id_key").on(table.companyId, table.userId),
    foreignKey({
      name: "users_created_by_fkey",
      columns: [table.companyId, table.createdBy],
      foreignColumns: [table.companyId, table.userId],
    }).onDelete("restrict"),
    check(
      "users_display_name_check",
      sql`length(display_name) BETWEEN 1 AND 200 AND display_name = btrim(display_name) AND display_name !~ ${forbiddenCharacters}`,
    ),
    check("users_status_check", sql`status IN ('invited','active','deactivated')`),
    check("users_deactivated_at_check", sql`(status = 'deactivated') = (deactivated_at IS NOT NULL)`),
    check("users_activated_at_check", sql`status <> 'active' OR activated_at IS NOT NULL`),
    index("users_company_id_created_at_user_id_idx").on(table.companyId, table.createdAt, table.userId),
  ],
);

/** T2-2. Read across companies to find who an address belongs to (§3.3). */
export const signInAddresses = identitySchema.table(
  "sign_in_addresses",
  {
    userId: userId(),
    companyId: companyId(),
    email: text("email").notNull(),
    releasedAt: at("released_at"),
  },
  (table) => [
    primaryKey({ name: "sign_in_addresses_pkey", columns: [table.userId] }),
    userKey("sign_in_addresses_user_id_fkey", table),
    check("sign_in_addresses_email_check", emailRule(sql`email`)),
    uniqueIndex("sign_in_addresses_email_key").on(table.email).where(sql`released_at IS NULL`),
  ],
);

/** T2-15. Append only. */
export const addressHistory = identitySchema.table(
  "address_history",
  {
    changeId: id("change_id"),
    companyId: companyId(),
    userId: userId(),
    previousEmail: text("previous_email").notNull(),
    newEmail: text("new_email").notNull(),
    changedBy: uuid("changed_by"),
    changedAt: createdAt("changed_at"),
  },
  (table) => [
    primaryKey({ name: "address_history_pkey", columns: [table.changeId] }),
    userKey("address_history_user_id_fkey", table),
    userKey("address_history_changed_by_fkey", table, table.changedBy),
    check("address_history_previous_email_check", emailRule(sql`previous_email`)),
    check("address_history_new_email_check", emailRule(sql`new_email`)),
    index("address_history_company_id_user_id_changed_at_idx").on(table.companyId, table.userId, table.changedAt),
  ],
);

/** T2-3. Kept apart from users so that the worker has no privilege on password hashes. */
export const credentials = identitySchema.table(
  "credentials",
  {
    userId: userId(),
    companyId: companyId(),
    passwordHash: text("password_hash"),
    passwordSetAt: at("password_set_at"),
    reentryCount: integer("reentry_count").notNull().default(0),
    reentryWindowStartedAt: createdAt("reentry_window_started_at"),
    reentryBlockedUntil: at("reentry_blocked_until"),
    emailCodeSends: times("email_code_sends"),
    emailCodeLastSendAt: at("email_code_last_send_at"),
    emailCodeFailures: times("email_code_failures"),
    emailCodeRefunds: times("email_code_refunds"),
  },
  (table) => [
    primaryKey({ name: "credentials_pkey", columns: [table.userId] }),
    userKey("credentials_user_id_fkey", table),
    check("credentials_password_hash_check", sql`password_hash ~ '^\\$2[aby]\\$12\\$[./A-Za-z0-9]{53}$'`),
    check("credentials_password_set_at_check", sql`(password_hash IS NULL) = (password_set_at IS NULL)`),
    check("credentials_reentry_count_check", sql`reentry_count >= 0`),
    check("credentials_email_code_sends_check", sql`cardinality(email_code_sends) <= 10`),
    check("credentials_email_code_failures_check", sql`cardinality(email_code_failures) <= 30`),
    check("credentials_email_code_refunds_check", sql`cardinality(email_code_refunds) <= 10`),
  ],
);

/** T2-12. A user is enrolled when confirmed_at is set. */
export const authenticators = identitySchema.table(
  "authenticators",
  {
    userId: userId(),
    companyId: companyId(),
    secretBox: bytea("secret_box"),
    secretNonce: bytea("secret_nonce"),
    keyId: text("key_id"),
    confirmedAt: at("confirmed_at"),
    pendingBox: bytea("pending_box"),
    pendingNonce: bytea("pending_nonce"),
    pendingKeyId: text("pending_key_id"),
    pendingCreatedAt: at("pending_created_at"),
    pendingFromRecovery: boolean("pending_from_recovery"),
    changesHeldUntil: at("changes_held_until"),
    lastUsedStep: bigint("last_used_step", { mode: "number" }),
    recentFailures: times("recent_failures"),
    updatedAt: createdAt("updated_at"),
  },
  (table) => [
    primaryKey({ name: "authenticators_pkey", columns: [table.userId] }),
    userKey("authenticators_user_id_fkey", table),
    check("authenticators_secret_box_check", sql`octet_length(secret_box) = 36`),
    check("authenticators_secret_nonce_check", sql`octet_length(secret_nonce) = 12`),
    check("authenticators_pending_box_check", sql`octet_length(pending_box) = 36`),
    check("authenticators_pending_nonce_check", sql`octet_length(pending_nonce) = 12`),
    check("authenticators_secret_check", sql`num_nulls(secret_box, secret_nonce, key_id, confirmed_at) IN (0, 4)`),
    check(
      "authenticators_pending_check",
      sql`num_nulls(pending_box, pending_nonce, pending_key_id, pending_created_at, pending_from_recovery) IN (0, 5)`,
    ),
    check("authenticators_recent_failures_check", sql`cardinality(recent_failures) <= 30`),
  ],
);

/** T2-13. */
export const recoveryCodes = identitySchema.table(
  "recovery_codes",
  {
    codeId: id("code_id"),
    companyId: companyId(),
    userId: userId(),
    codeHash: bytea("code_hash").notNull(),
    createdAt: createdAt(),
    usedAt: at("used_at"),
    revokedAt: at("revoked_at"),
  },
  (table) => [
    primaryKey({ name: "recovery_codes_pkey", columns: [table.codeId] }),
    userKey("recovery_codes_user_id_fkey", table),
    unique("recovery_codes_user_id_code_hash_key").on(table.userId, table.codeHash),
    hashLength("recovery_codes_code_hash_check", sql`code_hash`),
  ],
);

/** T2-14. What a correct password gives instead of a session. */
export const signInChallenges = identitySchema.table(
  "sign_in_challenges",
  {
    challengeId: id("challenge_id"),
    companyId: companyId(),
    userId: userId(),
    tokenHash: bytea("token_hash").notNull(),
    passwordSetAt: at("password_set_at").notNull(),
    method: text("method").notNull(),
    enrolledAt: at("enrolled_at"),
    passwordCheckedAt: at("password_checked_at").notNull(),
    codeBox: bytea("code_box"),
    codeNonce: bytea("code_nonce"),
    codeKeyId: text("code_key_id"),
    createdAt: createdAt(),
    expiresAt: at("expires_at").notNull(),
    recoveryFailures: integer("recovery_failures").notNull().default(0),
    endedAt: at("ended_at"),
  },
  (table) => [
    primaryKey({ name: "sign_in_challenges_pkey", columns: [table.challengeId] }),
    userKey("sign_in_challenges_user_id_fkey", table),
    unique("sign_in_challenges_token_hash_key").on(table.tokenHash),
    hashLength("sign_in_challenges_token_hash_check", sql`token_hash`),
    check("sign_in_challenges_method_check", sql`method IN ('app','email')`),
    check("sign_in_challenges_enrolled_at_check", sql`(method = 'app') = (enrolled_at IS NOT NULL)`),
    check(
      "sign_in_challenges_code_check",
      sql`num_nonnulls(code_box, code_nonce, code_key_id) = CASE WHEN method = 'email' THEN 3 ELSE 0 END`,
    ),
    index("sign_in_challenges_user_id_expires_at_idx").on(table.userId, table.expiresAt).where(sql`ended_at IS NULL`),
  ],
);

/** T2-4. One role per user in v1: dropping the second index allows more (OQ2-18). */
export const userRoles = identitySchema.table(
  "user_roles",
  {
    companyId: companyId(),
    userId: userId(),
    role: text("role").notNull(),
    updatedAt: createdAt("updated_at"),
  },
  (table) => [
    primaryKey({ name: "user_roles_pkey", columns: [table.userId, table.role] }),
    userKey("user_roles_user_id_fkey", table),
    check("user_roles_role_check", sql`role IN ('ceo','pm','worker')`),
    uniqueIndex("user_roles_one_role_key").on(table.userId),
  ],
);

/** T2-5. One sign-in on one device. */
export const sessions = identitySchema.table(
  "sessions",
  {
    sessionId: id("session_id"),
    companyId: companyId(),
    userId: userId(),
    tenantLifecycleVersion: integer("tenant_lifecycle_version").notNull(),
    createdAt: createdAt(),
    absoluteExpiresAt: at("absolute_expires_at").notNull(),
    mayReplaceAuthenticator: boolean("may_replace_authenticator").notNull().default(false),
    revokedAt: at("revoked_at"),
    revokeReason: text("revoke_reason"),
  },
  (table) => [
    primaryKey({ name: "sessions_pkey", columns: [table.sessionId] }),
    unique("sessions_company_id_session_id_key").on(table.companyId, table.sessionId),
    userKey("sessions_user_id_fkey", table),
    check(
      "sessions_revoke_reason_check",
      sql`revoke_reason IN ('logout','revoke_all','password_reset','role_changed','deactivated','reactivated','two_factor_changed','tenant_suspended','tenant_terminated','token_reuse','session_limit')`,
    ),
    check("sessions_revoked_at_check", sql`(revoked_at IS NULL) = (revoke_reason IS NULL)`),
    index("sessions_company_id_user_id_absolute_expires_at_idx")
      .on(table.companyId, table.userId, table.absoluteExpiresAt)
      .where(sql`revoked_at IS NULL`),
  ],
);

/** T2-6. A session's chain of rotating tokens. */
export const refreshTokens = identitySchema.table(
  "refresh_tokens",
  {
    tokenId: id("token_id"),
    companyId: companyId(),
    sessionId: uuid("session_id").notNull(),
    tokenHash: bytea("token_hash").notNull(),
    issuedAt: createdAt("issued_at"),
    expiresAt: at("expires_at").notNull(),
    rotatedAt: at("rotated_at"),
  },
  (table) => [
    primaryKey({ name: "refresh_tokens_pkey", columns: [table.tokenId] }),
    foreignKey({
      name: "refresh_tokens_session_id_fkey",
      columns: [table.companyId, table.sessionId],
      foreignColumns: [sessions.companyId, sessions.sessionId],
    }).onDelete("restrict"),
    unique("refresh_tokens_token_hash_key").on(table.tokenHash),
    hashLength("refresh_tokens_token_hash_check", sql`token_hash`),
    uniqueIndex("refresh_tokens_live_token_key").on(table.sessionId).where(sql`rotated_at IS NULL`),
  ],
);

/** T2-7. Single-use links and two-factor set-up tokens. */
export const passwordTokens = identitySchema.table(
  "password_tokens",
  {
    tokenId: id("token_id"),
    companyId: companyId(),
    userId: userId(),
    purpose: text("purpose").notNull(),
    tokenHash: bytea("token_hash").notNull(),
    addressHash: bytea("address_hash").notNull(),
    createdAt: createdAt(),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
    supersededAt: at("superseded_at"),
  },
  (table) => [
    primaryKey({ name: "password_tokens_pkey", columns: [table.tokenId] }),
    userKey("password_tokens_user_id_fkey", table),
    unique("password_tokens_token_hash_key").on(table.tokenHash),
    hashLength("password_tokens_token_hash_check", sql`token_hash`),
    hashLength("password_tokens_address_hash_check", sql`address_hash`),
    check("password_tokens_purpose_check", sql`purpose IN ('invitation','reset','two_factor')`),
    check("password_tokens_ended_check", sql`used_at IS NULL OR superseded_at IS NULL`),
    check("password_tokens_lifetime_check", sql`expires_at <= created_at + interval '72 hours'`),
    uniqueIndex("password_tokens_live_link_key")
      .on(table.userId)
      .where(sql`purpose IN ('invitation','reset') AND used_at IS NULL AND superseded_at IS NULL`),
    index("password_tokens_user_id_expires_at_idx")
      .on(table.userId, table.expiresAt)
      .where(sql`used_at IS NULL AND superseded_at IS NULL`),
  ],
);

/** T2-8. Stored, never enforced (D-02): no runtime role has any privilege. */
export const customRoles = identitySchema.table(
  "custom_roles",
  {
    customRoleId: id("custom_role_id"),
    companyId: companyId(),
    name: text("name").notNull(),
    description: text("description"),
    permissionKeys: text("permission_keys").array().notNull().default(sql`'{}'`),
    createdAt: createdAt(),
    updatedAt: createdAt("updated_at"),
    archivedAt: at("archived_at"),
  },
  (table) => [
    primaryKey({ name: "custom_roles_pkey", columns: [table.customRoleId] }),
    unique("custom_roles_company_id_custom_role_id_key").on(table.companyId, table.customRoleId),
    check(
      "custom_roles_name_check",
      sql`length(name) BETWEEN 1 AND 100 AND name = btrim(name) AND name !~ ${forbiddenCharacters}`,
    ),
    check(
      "custom_roles_description_check",
      sql`length(description) <= 500 AND description !~ ${forbiddenCharacters}`,
    ),
    // A CHECK cannot loop: the keys are joined, and counted again so none holds a comma.
    check(
      "custom_roles_permission_keys_check",
      sql`array_to_string(permission_keys, ',', '?') ~ '^([a-z][a-z_]{1,49}(,[a-z][a-z_]{1,49})*)?$' AND cardinality(string_to_array(array_to_string(permission_keys, ','), ',')) = cardinality(permission_keys)`,
    ),
  ],
);

/** T2-9. */
export const userCustomRoles = identitySchema.table(
  "user_custom_roles",
  {
    companyId: companyId(),
    userId: userId(),
    customRoleId: uuid("custom_role_id").notNull(),
    assignedAt: createdAt("assigned_at"),
    removedAt: at("removed_at"),
  },
  (table) => [
    userKey("user_custom_roles_user_id_fkey", table),
    foreignKey({
      name: "user_custom_roles_custom_role_id_fkey",
      columns: [table.companyId, table.customRoleId],
      foreignColumns: [customRoles.companyId, customRoles.customRoleId],
    }).onDelete("restrict"),
    uniqueIndex("user_custom_roles_live_key").on(table.userId, table.customRoleId).where(sql`removed_at IS NULL`),
  ],
);

/** T2-10. Counters for an address, known or not: no company_id (§3.9). */
export const signInAttempts = identitySchema.table(
  "sign_in_attempts",
  {
    addressHash: bytea("address_hash").notNull(),
    purpose: text("purpose").notNull(),
    failureCount: integer("failure_count").notNull(),
    windowStartedAt: at("window_started_at").notNull(),
    blockedUntil: at("blocked_until"),
  },
  (table) => [
    primaryKey({ name: "sign_in_attempts_pkey", columns: [table.addressHash, table.purpose] }),
    hashLength("sign_in_attempts_address_hash_check", sql`address_hash`),
    check("sign_in_attempts_purpose_check", sql`purpose IN ('sign_in','reset','invitation','two_factor')`),
    check("sign_in_attempts_failure_count_check", sql`failure_count >= 0`),
  ],
);

/** T2-11. Exists to be locked (§4.3). */
export const companyGuards = identitySchema.table(
  "company_guards",
  {
    companyId: companyId(),
    lockedAt: createdAt("locked_at"),
  },
  (table) => [primaryKey({ name: "company_guards_pkey", columns: [table.companyId] })],
);
