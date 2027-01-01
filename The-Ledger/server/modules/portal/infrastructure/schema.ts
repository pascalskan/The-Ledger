import { sql, type SQL } from "drizzle-orm";
import {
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

// The portal schema (Phase 6a spec §3.1 and §3.2): accounts and sign-in, copies of Identity's
// tables in a store of their own, and what staff write for clients. Every constraint is named, and
// every table but sign_in_attempts has a key that starts with company_id. The keys into
// tenant, identity and operational are in a custom migration: a module imports no other module's
// tables. Check expressions use plain column names, with backslashes doubled.

export const portalSchema = pgSchema("portal");

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

const forbiddenCharacters = sql`'[\\u0001-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;
// A summary also allows a line feed (U+000A), as Operational's multi-line columns do.
const forbiddenInLines = sql`'[\\u0001-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;

// `max` is a fragment such as sql`200`: module code may not use sql.raw.
const textRule = (column: SQL, max: SQL, forbidden: SQL = forbiddenCharacters): SQL =>
  sql`length(${column}) BETWEEN 1 AND ${max} AND ${column} = btrim(${column}) AND ${column} !~ ${forbidden}`;

const emailRule = (column: SQL): SQL =>
  sql`length(${column}) <= 254 AND ${column} ~ '^[!-~]+$' AND ${column} = lower(${column} COLLATE "C") AND ${column} ~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'`;

const at = (name: string) => timestamp(name, { withTimezone: true });
// A column default and never granted: it runs at the insert, so after the caller's locks.
const stamped = (name: string) => at(name).notNull().default(sql`clock_timestamp()`);
const companyId = () => uuid("company_id").notNull();
const accountId = () => uuid("account_id").notNull();
const id = (name: string) => uuid(name).notNull().defaultRandom();
const hashLength = (name: string, column: SQL) => check(name, sql`octet_length(${column}) = 32`);

/** A child of an account names the company too, so it can never point across companies. */
function accountKey(name: string, table: { companyId: AnyPgColumn; accountId: AnyPgColumn }) {
  return foreignKey({
    name,
    columns: [table.companyId, table.accountId],
    foreignColumns: [accounts.companyId, accounts.accountId],
  }).onDelete("restrict");
}

export const accounts = portalSchema.table(
  "accounts",
  {
    accountId: id("account_id"),
    companyId: companyId(),
    clientId: uuid("client_id").notNull(),
    email: text("email").notNull(),
    contactName: text("contact_name").notNull(),
    status: text("status").notNull().default("invited"),
    allSites: boolean("all_sites").notNull().default(true),
    lastLoginAt: at("last_login_at"),
    deactivatedAt: at("deactivated_at"),
    deactivatedBy: uuid("deactivated_by"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "accounts_pkey", columns: [table.companyId, table.accountId] }),
    // One account for a client: reactivated, never replaced.
    unique("accounts_client_id_key").on(table.companyId, table.clientId),
    // Across companies: sign-in knows no company.
    uniqueIndex("accounts_email_key").on(table.email).where(sql`status <> 'deactivated'`),
    check("accounts_email_check", emailRule(sql`email`)),
    check("accounts_contact_name_check", textRule(sql`contact_name`, sql`100`)),
    check("accounts_status_check", sql`status IN ('invited','active','deactivated')`),
    check(
      "accounts_deactivated_check",
      sql`(status = 'deactivated') = (deactivated_at IS NOT NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL)`,
    ),
    index("accounts_company_id_created_at_account_id_idx").on(table.companyId, table.createdAt, table.accountId),
  ],
);

export const accountSites = portalSchema.table(
  "account_sites",
  {
    companyId: companyId(),
    accountId: accountId(),
    siteId: uuid("site_id").notNull(),
    addedBy: uuid("added_by").notNull(),
    addedAt: stamped("added_at"),
    removedAt: at("removed_at"),
    removedBy: uuid("removed_by"),
  },
  (table) => [
    primaryKey({ name: "account_sites_pkey", columns: [table.companyId, table.accountId, table.siteId, table.addedAt] }),
    accountKey("account_sites_account_id_fkey", table),
    uniqueIndex("account_sites_live_key")
      .on(table.companyId, table.accountId, table.siteId)
      .where(sql`removed_at IS NULL`),
    check("account_sites_removed_check", sql`(removed_at IS NULL) = (removed_by IS NULL)`),
  ],
);

/** Kept apart so that account reads never select the hash. */
export const credentials = portalSchema.table(
  "credentials",
  {
    companyId: companyId(),
    accountId: accountId(),
    passwordHash: text("password_hash"),
    changedAt: stamped("changed_at"),
  },
  (table) => [
    primaryKey({ name: "credentials_pkey", columns: [table.companyId, table.accountId] }),
    accountKey("credentials_account_id_fkey", table),
    check("credentials_password_hash_check", sql`password_hash ~ '^\\$2[aby]\\$12\\$[./A-Za-z0-9]{53}$'`),
  ],
);

export const passwordTokens = portalSchema.table(
  "password_tokens",
  {
    tokenId: id("token_id"),
    companyId: companyId(),
    accountId: accountId(),
    purpose: text("purpose").notNull(),
    tokenHash: bytea("token_hash").notNull(),
    addressHash: bytea("address_hash").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
    supersededAt: at("superseded_at"),
  },
  (table) => [
    primaryKey({ name: "password_tokens_pkey", columns: [table.companyId, table.tokenId] }),
    accountKey("password_tokens_account_id_fkey", table),
    unique("password_tokens_token_hash_key").on(table.tokenHash),
    hashLength("password_tokens_token_hash_check", sql`token_hash`),
    hashLength("password_tokens_address_hash_check", sql`address_hash`),
    check("password_tokens_purpose_check", sql`purpose IN ('invitation','reset')`),
    check("password_tokens_ended_check", sql`used_at IS NULL OR superseded_at IS NULL`),
    check("password_tokens_lifetime_check", sql`expires_at <= created_at + interval '72 hours'`),
    uniqueIndex("password_tokens_live_link_key")
      .on(table.companyId, table.accountId)
      .where(sql`used_at IS NULL AND superseded_at IS NULL`),
    index("password_tokens_account_id_expires_at_idx").on(table.companyId, table.accountId, table.expiresAt),
  ],
);

export const sessions = portalSchema.table(
  "sessions",
  {
    sessionId: id("session_id"),
    companyId: companyId(),
    accountId: accountId(),
    createdAt: at("created_at").notNull().defaultNow(),
    absoluteExpiresAt: at("absolute_expires_at").notNull(),
    lifecycleVersion: integer("lifecycle_version").notNull(),
    clientSwitchOffs: integer("client_switch_offs").notNull(),
    revokedAt: at("revoked_at"),
    revokedReason: text("revoked_reason"),
  },
  (table) => [
    primaryKey({ name: "sessions_pkey", columns: [table.companyId, table.sessionId] }),
    accountKey("sessions_account_id_fkey", table),
    check(
      "sessions_revoked_reason_check",
      sql`revoked_reason IN ('logout','password_reset','address_changed','deactivated','reactivated','sessions_ended','tenant_suspended','tenant_terminated','token_reuse','session_limit')`,
    ),
    check("sessions_revoked_at_check", sql`(revoked_at IS NULL) = (revoked_reason IS NULL)`),
    index("sessions_company_id_account_id_idx")
      .on(table.companyId, table.accountId)
      .where(sql`revoked_at IS NULL`),
  ],
);

export const refreshTokens = portalSchema.table(
  "refresh_tokens",
  {
    tokenId: id("token_id"),
    companyId: companyId(),
    sessionId: uuid("session_id").notNull(),
    tokenHash: bytea("token_hash").notNull(),
    issuedAt: at("issued_at").notNull().defaultNow(),
    expiresAt: at("expires_at").notNull(),
    rotatedAt: at("rotated_at"),
  },
  (table) => [
    primaryKey({ name: "refresh_tokens_pkey", columns: [table.companyId, table.tokenId] }),
    foreignKey({
      name: "refresh_tokens_session_id_fkey",
      columns: [table.companyId, table.sessionId],
      foreignColumns: [sessions.companyId, sessions.sessionId],
    }).onDelete("restrict"),
    unique("refresh_tokens_token_hash_key").on(table.tokenHash),
    hashLength("refresh_tokens_token_hash_check", sql`token_hash`),
    uniqueIndex("refresh_tokens_live_token_key")
      .on(table.companyId, table.sessionId)
      .where(sql`rotated_at IS NULL`),
  ],
);

/** Counters for an address, known or not: no company_id. The portal's own, never Identity's. */
export const signInAttempts = portalSchema.table(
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
    check("sign_in_attempts_purpose_check", sql`purpose IN ('sign_in','reset','invitation')`),
    check("sign_in_attempts_failure_count_check", sql`failure_count >= 0`),
  ],
);

export const jobSummaries = portalSchema.table(
  "job_summaries",
  {
    companyId: companyId(),
    jobId: uuid("job_id").notNull(),
    summary: text("summary").notNull(),
    writtenBy: uuid("written_by").notNull(),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "job_summaries_pkey", columns: [table.companyId, table.jobId] }),
    check("job_summaries_summary_check", textRule(sql`summary`, sql`2000`, forbiddenInLines)),
  ],
);

export const staffClientNames = portalSchema.table(
  "staff_client_names",
  {
    companyId: companyId(),
    userId: uuid("user_id").notNull(),
    firstName: text("first_name").notNull(),
    roleLabel: text("role_label").notNull(),
    setBy: uuid("set_by").notNull(),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "staff_client_names_pkey", columns: [table.companyId, table.userId] }),
    check("staff_client_names_first_name_check", textRule(sql`first_name`, sql`50`)),
    check("staff_client_names_role_label_check", textRule(sql`role_label`, sql`50`)),
  ],
);

/**
 * What a client has asked (§3.4). The content never changes; the status and its stamps are written
 * once each. The keys to the client, site, job and staff are in the custom migration.
 */
export const clientRequests = portalSchema.table(
  "client_requests",
  {
    requestId: id("request_id"),
    companyId: companyId(),
    requestKey: uuid("request_key").notNull(),
    clientId: uuid("client_id").notNull(),
    accountId: accountId(),
    type: text("type").notNull(),
    subject: text("subject").notNull(),
    details: text("details").notNull(),
    siteId: uuid("site_id"),
    jobId: uuid("job_id"),
    status: text("status").notNull().default("open"),
    submittedAt: stamped("submitted_at"),
    acknowledgedBy: uuid("acknowledged_by"),
    acknowledgedAt: at("acknowledged_at"),
    startedBy: uuid("started_by"),
    startedAt: at("started_at"),
    resolvedBy: uuid("resolved_by"),
    resolvedAt: at("resolved_at"),
    resolutionNote: text("resolution_note"),
    declinedBy: uuid("declined_by"),
    declinedAt: at("declined_at"),
    declineReason: text("decline_reason"),
    closedBy: uuid("closed_by"),
    closedAt: at("closed_at"),
    resultingJobId: uuid("resulting_job_id"),
    linkedBy: uuid("linked_by"),
    linkedAt: at("linked_at"),
  },
  (table) => [
    primaryKey({ name: "client_requests_pkey", columns: [table.companyId, table.requestId] }),
    accountKey("client_requests_account_id_fkey", table),
    // Per client, so that another client's key answers as a free one.
    unique("client_requests_request_key_key").on(table.companyId, table.clientId, table.requestKey),
    unique("client_requests_resulting_job_id_key").on(table.companyId, table.resultingJobId),
    check(
      "client_requests_type_check",
      sql`type IN ('additional_service','quality_complaint','site_access','document_request','billing_query','scheduling_change','emergency','general_enquiry')`,
    ),
    check("client_requests_status_check", sql`status IN ('open','acknowledged','in_progress','resolved','closed','declined')`),
    check("client_requests_subject_check", textRule(sql`subject`, sql`150`)),
    check("client_requests_details_check", textRule(sql`details`, sql`2000`, forbiddenInLines)),
    check("client_requests_resolution_note_check", textRule(sql`resolution_note`, sql`2000`, forbiddenInLines)),
    check("client_requests_decline_reason_check", textRule(sql`decline_reason`, sql`2000`, forbiddenInLines)),
    check("client_requests_job_site_check", sql`job_id IS NULL OR site_id IS NOT NULL`),
    check("client_requests_acknowledged_check", sql`(acknowledged_by IS NULL) = (acknowledged_at IS NULL)`),
    check("client_requests_started_check", sql`(started_by IS NULL) = (started_at IS NULL)`),
    check(
      "client_requests_resolved_check",
      sql`(status IN ('resolved','closed')) = (resolved_by IS NOT NULL) AND (resolved_by IS NULL) = (resolved_at IS NULL) AND (resolved_by IS NULL) = (resolution_note IS NULL)`,
    ),
    check(
      "client_requests_declined_check",
      sql`(status = 'declined') = (declined_by IS NOT NULL) AND (declined_by IS NULL) = (declined_at IS NULL) AND (declined_by IS NULL) = (decline_reason IS NULL)`,
    ),
    check(
      "client_requests_closed_check",
      sql`(status = 'closed') = (closed_by IS NOT NULL) AND (closed_by IS NULL) = (closed_at IS NULL)`,
    ),
    check(
      "client_requests_linked_check",
      sql`(resulting_job_id IS NULL) = (linked_by IS NULL) AND (resulting_job_id IS NULL) = (linked_at IS NULL)`,
    ),
    index("client_requests_company_id_submitted_at_request_id_idx").on(table.companyId, table.submittedAt, table.requestId),
    index("client_requests_client_id_submitted_at_request_id_idx").on(
      table.companyId,
      table.clientId,
      table.submittedAt,
      table.requestId,
    ),
    index("client_requests_status_submitted_at_request_id_idx").on(
      table.companyId,
      table.status,
      table.submittedAt,
      table.requestId,
    ),
    index("client_requests_job_id_request_id_idx").on(table.companyId, table.jobId, table.requestId),
    index("client_requests_site_id_request_id_idx").on(table.companyId, table.siteId, table.requestId),
  ],
);

const xid8 = customType<{ data: string }>({ dataType: () => "xid8" });

// The documents of §3.3: what staff shared with a client. A share is a copy. Each kind of this job
// has its columns; `file` and its upload join with their job (M4b). The keys out of the schema are in
// a custom migration.
/** A file staff upload for a client (§3.3). One changes once: the checked copy is named. */
export const uploads = portalSchema.table(
  "uploads",
  {
    uploadId: uuid("upload_id").notNull(),
    companyId: companyId(),
    siteId: uuid("site_id").notNull(),
    jobId: uuid("job_id"),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    // What was asked for, which the person's limit counts. `size_bytes` becomes what is kept.
    declaredSizeBytes: integer("declared_size_bytes").notNull(),
    storageKey: text("storage_key"),
    uploadedBy: uuid("uploaded_by").notNull(),
    createdAt: stamped("created_at"),
  },
  (table) => [
    primaryKey({ name: "uploads_pkey", columns: [table.companyId, table.uploadId] }),
    unique("uploads_storage_key_key").on(table.companyId, table.storageKey),
    check("uploads_content_type_check", sql`content_type IN ('application/pdf','image/jpeg','image/png')`),
    check("uploads_size_bytes_check", sql`size_bytes BETWEEN 1 AND 10485760`),
    check("uploads_declared_size_bytes_check", sql`declared_size_bytes BETWEEN 1 AND 10485760`),
    check(
      "uploads_storage_key_check",
      sql`storage_key ~ ('^' || company_id::text || '/files/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')`,
    ),
    // One person's count, and the list of a site's or a job's documents.
    index("uploads_company_id_uploaded_by_created_at_idx").on(table.companyId, table.uploadedBy, table.createdAt),
    index("uploads_site_id_job_id_created_at_idx").on(
      table.companyId,
      table.siteId,
      table.jobId,
      table.createdAt,
      table.uploadId,
    ),
  ],
);

export const documentShares = portalSchema.table(
  "document_shares",
  {
    shareId: id("share_id"),
    companyId: companyId(),
    clientId: uuid("client_id").notNull(),
    siteId: uuid("site_id").notNull(),
    jobId: uuid("job_id"),
    kind: text("kind").notNull(),
    category: text("category").notNull(),
    title: text("title").notNull(),
    reportSubmissionId: uuid("report_submission_id"),
    sourceFileId: uuid("source_file_id"),
    uploadId: uuid("upload_id"),
    correctionNo: integer("correction_no"),
    workSummary: text("work_summary"),
    storageKey: text("storage_key"),
    contentType: text("content_type"),
    sizeBytes: integer("size_bytes"),
    status: text("status").notNull().default("active"),
    sharedBy: uuid("shared_by").notNull(),
    sharedAt: stamped("shared_at"),
    revokedBy: uuid("revoked_by"),
    revokedAt: at("revoked_at"),
    // A share's observation lines are written by the transaction that makes it, and never later.
    createdXact: xid8("created_xact").notNull().default(sql`pg_current_xact_id()`),
  },
  (table) => [
    primaryKey({ name: "document_shares_pkey", columns: [table.companyId, table.shareId] }),
    // A copy of its own for each photo share. Shares of one upload name its one kept file.
    uniqueIndex("document_shares_storage_key_idx")
      .on(table.companyId, table.storageKey)
      .where(sql`kind <> 'file'`),
    foreignKey({
      name: "document_shares_upload_id_fkey",
      columns: [table.companyId, table.uploadId],
      foreignColumns: [uploads.companyId, uploads.uploadId],
    }).onDelete("restrict"),
    check("document_shares_upload_check", sql`(kind = 'file') = (upload_id IS NOT NULL)`),
    check(
      "document_shares_file_check",
      sql`kind <> 'file' OR (report_submission_id IS NULL AND source_file_id IS NULL AND correction_no IS NULL AND work_summary IS NULL AND storage_key IS NOT NULL AND content_type IS NOT NULL AND content_type IN ('application/pdf','image/jpeg','image/png') AND size_bytes IS NOT NULL AND size_bytes > 0)`,
    ),
    check("document_shares_kind_check", sql`kind IN ('report_summary','report_photo','file')`),
    check(
      "document_shares_category_check",
      sql`category IN ('work_report','qa_summary','site_photo','risk_assessment','method_statement','certificate','other')`,
    ),
    check("document_shares_title_check", textRule(sql`title`, sql`150`)),
    check("document_shares_status_check", sql`status IN ('active','revoked')`),
    check(
      "document_shares_revoked_check",
      sql`(status = 'revoked') = (revoked_by IS NOT NULL) AND (revoked_by IS NULL) = (revoked_at IS NULL)`,
    ),
    check(
      "document_shares_report_summary_check",
      sql`kind <> 'report_summary' OR (job_id IS NOT NULL AND report_submission_id IS NOT NULL AND correction_no IS NOT NULL AND correction_no >= 0 AND work_summary IS NOT NULL AND length(work_summary) BETWEEN 1 AND 2000 AND source_file_id IS NULL AND storage_key IS NULL AND content_type IS NULL AND size_bytes IS NULL)`,
    ),
    check(
      "document_shares_report_photo_check",
      sql`kind <> 'report_photo' OR (job_id IS NOT NULL AND report_submission_id IS NOT NULL AND source_file_id IS NOT NULL AND storage_key IS NOT NULL AND content_type IS NOT NULL AND content_type IN ('image/jpeg','image/png') AND size_bytes IS NOT NULL AND size_bytes > 0 AND correction_no IS NULL AND work_summary IS NULL)`,
    ),
    index("document_shares_company_id_shared_at_share_id_idx").on(table.companyId, table.sharedAt, table.shareId),
    index("document_shares_client_id_shared_at_share_id_idx").on(
      table.companyId,
      table.clientId,
      table.sharedAt,
      table.shareId,
    ),
    index("document_shares_job_id_share_id_idx").on(table.companyId, table.jobId, table.shareId),
    index("document_shares_site_id_share_id_idx").on(table.companyId, table.siteId, table.shareId),
  ],
);

export const shareObservations = portalSchema.table(
  "share_observations",
  {
    companyId: companyId(),
    shareId: uuid("share_id").notNull(),
    lineNo: integer("line_no").notNull(),
    type: text("type").notNull(),
    description: text("description").notNull(),
  },
  (table) => [
    primaryKey({ name: "share_observations_pkey", columns: [table.companyId, table.shareId, table.lineNo] }),
    foreignKey({
      name: "share_observations_share_id_fkey",
      columns: [table.companyId, table.shareId],
      foreignColumns: [documentShares.companyId, documentShares.shareId],
    }).onDelete("restrict"),
    check(
      "share_observations_type_check",
      sql`type IN ('completed','incomplete','site_condition','client_asset','defect','safety')`,
    ),
    check("share_observations_line_no_check", sql`line_no >= 1`),
    check("share_observations_description_check", sql`length(description) BETWEEN 1 AND 500`),
  ],
);
