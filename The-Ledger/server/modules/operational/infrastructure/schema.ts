import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// The operational schema (Phase 3 spec §3.1 to §3.7 and §3.13). Every constraint is named, and every key and
// reference holds company_id. The keys to tenant.companies and identity.users are in a custom
// migration: a module imports no other module's tables. Check expressions use plain column names,
// with backslashes doubled, as the tenant and identity schemas.

export const operationalSchema = pgSchema("operational");

// §3.1.5: the one set of forbidden characters. Multi-line columns also allow a line feed (U+000A).
const forbiddenCharacters = sql`'[\\u0001-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;
const forbiddenInLines = sql`'[\\u0001-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;

// `max` is a fragment such as sql`200`: module code may not use sql.raw.
const textRule = (column: SQL, max: SQL, forbidden: SQL = forbiddenCharacters): SQL =>
  sql`length(${column}) BETWEEN 1 AND ${max} AND ${column} = btrim(${column}) AND ${column} !~ ${forbidden}`;

// Phase 1's ContactEmail and ContactPhone checks, as tenant.configurations has them.
const emailRule = (column: SQL): SQL =>
  sql`length(${column}) <= 254 AND ${column} ~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'`;
const phoneRule = (column: SQL): SQL => sql`length(${column}) <= 40 AND ${column} ~ '^[0-9+()./ -]+$'`;

const at = (name: string) => timestamp(name, { withTimezone: true });
// A column default and never granted: it runs at the insert, so after the caller's lock (§3.10).
const stamped = (name: string) => at(name).notNull().default(sql`clock_timestamp()`);
const companyId = () => uuid("company_id").notNull();

/** T3-1. */
export const clients = operationalSchema.table(
  "clients",
  {
    clientId: uuid("client_id").notNull(),
    companyId: companyId(),
    name: text("name").notNull(),
    status: text("status").notNull().default("active"),
    email: text("email"),
    phone: text("phone"),
    billingAddress: text("billing_address"),
    paymentTermsDays: integer("payment_terms_days"),
    // Phase 6a §4.3: raised by the database alone, each time the client becomes inactive. No role is
    // granted the column.
    switchOffs: integer("switch_offs").notNull().default(0),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "clients_pkey", columns: [table.companyId, table.clientId] }),
    check("clients_name_check", textRule(sql`name`, sql`200`)),
    check("clients_status_check", sql`status IN ('active','inactive')`),
    check("clients_email_check", emailRule(sql`email`)),
    check("clients_phone_check", phoneRule(sql`phone`)),
    check("clients_billing_address_check", textRule(sql`billing_address`, sql`500`)),
    check("clients_payment_terms_days_check", sql`payment_terms_days BETWEEN 0 AND 365`),
    check("clients_switch_offs_check", sql`switch_offs >= 0`),
    index("clients_company_id_status_client_id_idx").on(table.companyId, table.status, table.clientId),
  ],
);

/** T3-2. */
export const sites = operationalSchema.table(
  "sites",
  {
    siteId: uuid("site_id").notNull(),
    companyId: companyId(),
    clientId: uuid("client_id").notNull(),
    name: text("name").notNull(),
    addressStreet: text("address_street").notNull(),
    addressCity: text("address_city").notNull(),
    addressPostcode: text("address_postcode").notNull(),
    addressCountry: text("address_country").notNull(),
    siteType: text("site_type").notNull(),
    status: text("status").notNull().default("active"),
    assignedPmId: uuid("assigned_pm_id"),
    accessNotes: text("access_notes"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    archivedAt: at("archived_at"),
    archivedBy: uuid("archived_by"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "sites_pkey", columns: [table.companyId, table.siteId] }),
    // For the job's three-column key (part 3.2).
    unique("sites_site_id_client_id_key").on(table.companyId, table.siteId, table.clientId),
    foreignKey({
      name: "sites_client_id_fkey",
      columns: [table.companyId, table.clientId],
      foreignColumns: [clients.companyId, clients.clientId],
    }).onDelete("restrict"),
    check("sites_name_check", textRule(sql`name`, sql`200`)),
    check(
      "sites_address_check",
      sql`${textRule(sql`address_street`, sql`200`)} AND ${textRule(sql`address_city`, sql`100`)} AND ${textRule(sql`address_postcode`, sql`20`)} AND address_country ~ '^[A-Z]{2}$'`,
    ),
    check(
      "sites_site_type_check",
      sql`site_type IN ('office','retail','industrial','residential','healthcare','educational','hospitality','outdoor','mixed_use','other')`,
    ),
    check("sites_status_check", sql`status IN ('active','inactive','archived')`),
    check("sites_access_notes_check", textRule(sql`access_notes`, sql`4000`, forbiddenInLines)),
    check(
      "sites_coordinates_check",
      sql`(latitude IS NULL) = (longitude IS NULL) AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180`,
    ),
    check(
      "sites_archived_check",
      sql`(status = 'archived') = (archived_at IS NOT NULL) AND (archived_at IS NULL) = (archived_by IS NULL)`,
    ),
    index("sites_company_id_client_id_site_id_idx").on(table.companyId, table.clientId, table.siteId),
    index("sites_company_id_assigned_pm_id_site_id_idx").on(table.companyId, table.assignedPmId, table.siteId),
  ],
);

/** T3-3. */
export const siteContacts = operationalSchema.table(
  "site_contacts",
  {
    contactId: uuid("contact_id").notNull(),
    companyId: companyId(),
    siteId: uuid("site_id").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    role: text("role"),
    phone: text("phone"),
    email: text("email"),
    removedAt: at("removed_at"),
    removedBy: uuid("removed_by"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "site_contacts_pkey", columns: [table.companyId, table.contactId] }),
    foreignKey({
      name: "site_contacts_site_id_fkey",
      columns: [table.companyId, table.siteId],
      foreignColumns: [sites.companyId, sites.siteId],
    }).onDelete("restrict"),
    check("site_contacts_kind_check", sql`kind IN ('site','emergency')`),
    check("site_contacts_name_check", textRule(sql`name`, sql`200`)),
    check("site_contacts_role_check", textRule(sql`role`, sql`100`)),
    check("site_contacts_phone_check", phoneRule(sql`phone`)),
    check("site_contacts_email_check", emailRule(sql`email`)),
    check("site_contacts_removed_check", sql`(removed_at IS NULL) = (removed_by IS NULL)`),
    index("site_contacts_company_id_site_id_contact_id_idx").on(table.companyId, table.siteId, table.contactId),
  ],
);

/**
 * T3-13: the old value of a client's billing address or of a site's address, in a list that can be
 * erased, not in the audit log (D-29). Rows are only ever added; the lengths are those of the columns
 * they are copied from.
 */
export const previousAddresses = operationalSchema.table(
  "previous_addresses",
  {
    addressId: uuid("address_id").notNull().defaultRandom(),
    companyId: companyId(),
    clientId: uuid("client_id"),
    siteId: uuid("site_id"),
    billingAddress: text("billing_address"),
    addressStreet: text("address_street"),
    addressCity: text("address_city"),
    addressPostcode: text("address_postcode"),
    addressCountry: text("address_country"),
    replacedBy: uuid("replaced_by").notNull(),
    replacedAt: stamped("replaced_at"),
  },
  (table) => [
    primaryKey({ name: "previous_addresses_pkey", columns: [table.companyId, table.addressId] }),
    foreignKey({
      name: "previous_addresses_client_id_fkey",
      columns: [table.companyId, table.clientId],
      foreignColumns: [clients.companyId, clients.clientId],
    }).onDelete("restrict"),
    foreignKey({
      name: "previous_addresses_site_id_fkey",
      columns: [table.companyId, table.siteId],
      foreignColumns: [sites.companyId, sites.siteId],
    }).onDelete("restrict"),
    check(
      "previous_addresses_target_check",
      sql`num_nonnulls(client_id, site_id) = 1 AND (client_id IS NULL OR num_nonnulls(address_street, address_city, address_postcode, address_country) = 0) AND (site_id IS NULL OR billing_address IS NULL)`,
    ),
    // Which columns a row holds goes by its one target; with none or two, only the target check speaks.
    // A null column passes its length rule.
    check(
      "previous_addresses_address_check",
      sql`CASE WHEN client_id IS NOT NULL AND site_id IS NULL THEN billing_address IS NOT NULL AND num_nonnulls(address_street, address_city, address_postcode, address_country) = 0 WHEN site_id IS NOT NULL AND client_id IS NULL THEN billing_address IS NULL AND num_nonnulls(address_street, address_city, address_postcode, address_country) = 4 ELSE true END AND ${textRule(sql`billing_address`, sql`500`)} AND ${textRule(sql`address_street`, sql`200`)} AND ${textRule(sql`address_city`, sql`100`)} AND ${textRule(sql`address_postcode`, sql`20`)} AND address_country ~ '^[A-Z]{2}$'`,
    ),
    index("previous_addresses_company_id_client_id_replaced_at_idx").on(
      table.companyId,
      table.clientId,
      table.replacedAt,
      table.addressId,
    ),
    index("previous_addresses_company_id_site_id_replaced_at_idx").on(
      table.companyId,
      table.siteId,
      table.replacedAt,
      table.addressId,
    ),
  ],
);

/** T3-4. */
export const workerProfiles = operationalSchema.table(
  "worker_profiles",
  {
    userId: uuid("user_id").notNull(),
    companyId: companyId(),
    classification: text("classification").notNull(),
    profileLabel: text("profile_label"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "worker_profiles_pkey", columns: [table.companyId, table.userId] }),
    check("worker_profiles_classification_check", sql`classification IN ('employee','contractor')`),
    check("worker_profiles_profile_label_check", textRule(sql`profile_label`, sql`50`)),
  ],
);

/** T3-5. */
export const pmProfiles = operationalSchema.table(
  "pm_profiles",
  {
    userId: uuid("user_id").notNull(),
    companyId: companyId(),
    profileLabel: text("profile_label"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "pm_profiles_pkey", columns: [table.companyId, table.userId] }),
    check("pm_profiles_profile_label_check", textRule(sql`profile_label`, sql`50`)),
  ],
);

/** T3-6. Money. Rows are only ever added (INV3-04). */
export const workerRates = operationalSchema.table(
  "worker_rates",
  {
    rateId: uuid("rate_id").notNull().defaultRandom(),
    companyId: companyId(),
    workerId: uuid("worker_id").notNull(),
    rate: numeric("rate", { precision: 10, scale: 2 }).notNull(),
    rateCurrency: text("rate_currency").notNull(),
    setBy: uuid("set_by").notNull(),
    setAt: stamped("set_at"),
    seq: bigint("seq", { mode: "bigint" }).notNull().generatedAlwaysAsIdentity(),
  },
  (table) => [
    primaryKey({ name: "worker_rates_pkey", columns: [table.companyId, table.rateId] }),
    foreignKey({
      name: "worker_rates_worker_id_fkey",
      columns: [table.companyId, table.workerId],
      foreignColumns: [workerProfiles.companyId, workerProfiles.userId],
    }).onDelete("restrict"),
    // numeric holds 'NaN', which compares above every number.
    check("worker_rates_rate_check", sql`rate > 0 AND rate <> 'NaN'`),
    check("worker_rates_rate_currency_check", sql`rate_currency = 'GBP'`),
    index("worker_rates_company_id_worker_id_set_at_idx").on(table.companyId, table.workerId, table.setAt),
  ],
);

const day = (name: string) => date(name, { mode: "string" });

/** T3-8. No money column (Approval Doctrine). */
export const jobs = operationalSchema.table(
  "jobs",
  {
    jobId: uuid("job_id").notNull(),
    companyId: companyId(),
    clientId: uuid("client_id").notNull(),
    siteId: uuid("site_id").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull().default("draft"),
    assignedPmId: uuid("assigned_pm_id").notNull(),
    scheduledDate: day("scheduled_date").notNull(),
    scheduledEndDate: day("scheduled_end_date"),
    completedAt: at("completed_at"),
    closedAt: at("closed_at"),
    closedBy: uuid("closed_by"),
    closureNotes: text("closure_notes"),
    cancelledAt: at("cancelled_at"),
    cancelledBy: uuid("cancelled_by"),
    cancellationReason: text("cancellation_reason"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "jobs_pkey", columns: [table.companyId, table.jobId] }),
    // For the portal's share key (Phase 6a §3.3): a share's site and client are its job's.
    unique("jobs_job_id_site_id_client_id_key").on(table.companyId, table.jobId, table.siteId, table.clientId),
    // Three columns, so that the client is always the site's (invariant 13).
    foreignKey({
      name: "jobs_site_id_fkey",
      columns: [table.companyId, table.siteId, table.clientId],
      foreignColumns: [sites.companyId, sites.siteId, sites.clientId],
    }).onDelete("restrict"),
    check("jobs_title_check", textRule(sql`title`, sql`200`)),
    check("jobs_description_check", textRule(sql`description`, sql`4000`, forbiddenInLines)),
    check(
      "jobs_status_check",
      sql`status IN ('draft','scheduled','active','pending_closure','closed','cancelled')`,
    ),
    // Both ends counted, at most 1,096 days. A null end passes.
    check(
      "jobs_end_date_check",
      sql`scheduled_end_date >= scheduled_date AND scheduled_end_date - scheduled_date <= 1095`,
    ),
    check("jobs_completed_at_check", sql`(status IN ('pending_closure','closed')) = (completed_at IS NOT NULL)`),
    check(
      "jobs_closed_check",
      sql`(status = 'closed') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL)`,
    ),
    check(
      "jobs_closure_notes_check",
      sql`(closure_notes IS NULL OR status = 'closed') AND ${textRule(sql`closure_notes`, sql`4000`, forbiddenInLines)}`,
    ),
    // That an active job's cancellation has a reason is the trigger's rule: it goes by the old status.
    check(
      "jobs_cancelled_check",
      sql`(status = 'cancelled') = (cancelled_at IS NOT NULL) AND (cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancellation_reason IS NULL OR status = 'cancelled') AND ${textRule(sql`cancellation_reason`, sql`1000`, forbiddenInLines)}`,
    ),
    index("jobs_company_id_scheduled_date_job_id_idx").on(table.companyId, table.scheduledDate, table.jobId),
    index("jobs_company_id_assigned_pm_id_scheduled_date_idx").on(
      table.companyId,
      table.assignedPmId,
      table.scheduledDate,
      table.jobId,
    ),
    index("jobs_company_id_site_id_scheduled_date_idx").on(
      table.companyId,
      table.siteId,
      table.scheduledDate,
      table.jobId,
    ),
    index("jobs_company_id_client_id_scheduled_date_idx").on(
      table.companyId,
      table.clientId,
      table.scheduledDate,
      table.jobId,
    ),
    index("jobs_company_id_status_scheduled_date_idx").on(
      table.companyId,
      table.status,
      table.scheduledDate,
      table.jobId,
    ),
    index("jobs_company_id_assigned_pm_id_status_job_id_idx").on(
      table.companyId,
      table.assignedPmId,
      table.status,
      table.jobId,
    ),
  ],
);

/** T3-9. Rows are history: a removal and assigning again make two rows. */
export const jobAssignments = operationalSchema.table(
  "job_assignments",
  {
    assignmentId: uuid("assignment_id").notNull().defaultRandom(),
    companyId: companyId(),
    jobId: uuid("job_id").notNull(),
    workerId: uuid("worker_id").notNull(),
    assignedBy: uuid("assigned_by").notNull(),
    assignedAt: stamped("assigned_at"),
    removedBy: uuid("removed_by"),
    removedAt: at("removed_at"),
    itemsUntil: at("items_until"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "job_assignments_pkey", columns: [table.companyId, table.assignmentId] }),
    uniqueIndex("job_assignments_current_key")
      .on(table.companyId, table.jobId, table.workerId)
      .where(sql`removed_at IS NULL`),
    // For a shift's key (part 3.3).
    unique("job_assignments_shift_key").on(table.companyId, table.assignmentId, table.jobId, table.workerId),
    foreignKey({
      name: "job_assignments_job_id_fkey",
      columns: [table.companyId, table.jobId],
      foreignColumns: [jobs.companyId, jobs.jobId],
    }).onDelete("restrict"),
    foreignKey({
      name: "job_assignments_worker_id_fkey",
      columns: [table.companyId, table.workerId],
      foreignColumns: [workerProfiles.companyId, workerProfiles.userId],
    }).onDelete("restrict"),
    check(
      "job_assignments_removed_check",
      sql`(removed_at IS NULL) = (removed_by IS NULL) AND removed_at >= assigned_at`,
    ),
    // D-34: the grace period ends from 0 to 30 days of 24 hours after the removal.
    check(
      "job_assignments_items_until_check",
      sql`(removed_at IS NULL) = (items_until IS NULL) AND items_until >= removed_at
          AND items_until <= removed_at + interval '720 hours'`,
    ),
    index("job_assignments_company_id_worker_id_items_until_job_id_idx")
      .on(table.companyId, table.workerId, table.itemsUntil, table.jobId)
      .where(sql`removed_at IS NOT NULL`),
    index("job_assignments_company_id_worker_id_idx")
      .on(table.companyId, table.workerId)
      .where(sql`removed_at IS NULL`),
    index("job_assignments_company_id_job_id_worker_id_idx").on(table.companyId, table.jobId, table.workerId),
  ],
);

/** T3-7. Money: the special rate of a job and worker. A null rate removes it. Rows are only added. */
export const jobWorkerRates = operationalSchema.table(
  "job_worker_rates",
  {
    jobRateId: uuid("job_rate_id").notNull().defaultRandom(),
    companyId: companyId(),
    jobId: uuid("job_id").notNull(),
    workerId: uuid("worker_id").notNull(),
    rate: numeric("rate", { precision: 10, scale: 2 }),
    rateCurrency: text("rate_currency").notNull(),
    setBy: uuid("set_by").notNull(),
    setAt: stamped("set_at"),
    seq: bigint("seq", { mode: "bigint" }).notNull().generatedAlwaysAsIdentity(),
  },
  (table) => [
    primaryKey({ name: "job_worker_rates_pkey", columns: [table.companyId, table.jobRateId] }),
    foreignKey({
      name: "job_worker_rates_job_id_fkey",
      columns: [table.companyId, table.jobId],
      foreignColumns: [jobs.companyId, jobs.jobId],
    }).onDelete("restrict"),
    foreignKey({
      name: "job_worker_rates_worker_id_fkey",
      columns: [table.companyId, table.workerId],
      foreignColumns: [workerProfiles.companyId, workerProfiles.userId],
    }).onDelete("restrict"),
    check("job_worker_rates_rate_check", sql`rate > 0 AND rate <> 'NaN'`),
    check("job_worker_rates_rate_currency_check", sql`rate_currency = 'GBP'`),
    index("job_worker_rates_company_id_job_id_worker_id_set_at_idx").on(
      table.companyId,
      table.jobId,
      table.workerId,
      table.setAt,
    ),
  ],
);

// The decision columns of both request tables: set exactly when not pending.
const decisionRule = sql`(status = 'pending') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL) AND (decision_note IS NULL OR status <> 'pending') AND ${textRule(sql`decision_note`, sql`1000`, forbiddenInLines)}`;

/** T3-14. Money (§4.4). */
export const rateRequests = operationalSchema.table(
  "rate_requests",
  {
    requestId: uuid("request_id").notNull(),
    companyId: companyId(),
    kind: text("kind").notNull(),
    jobId: uuid("job_id").notNull(),
    workerId: uuid("worker_id").notNull(),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
    currency: text("currency").notNull(),
    note: text("note"),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: stamped("requested_at"),
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by"),
    decidedAt: at("decided_at"),
    decisionNote: text("decision_note"),
    rateId: uuid("rate_id"),
    jobRateId: uuid("job_rate_id"),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "rate_requests_pkey", columns: [table.companyId, table.requestId] }),
    foreignKey({
      name: "rate_requests_job_id_fkey",
      columns: [table.companyId, table.jobId],
      foreignColumns: [jobs.companyId, jobs.jobId],
    }).onDelete("restrict"),
    foreignKey({
      name: "rate_requests_worker_id_fkey",
      columns: [table.companyId, table.workerId],
      foreignColumns: [workerProfiles.companyId, workerProfiles.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "rate_requests_rate_id_fkey",
      columns: [table.companyId, table.rateId],
      foreignColumns: [workerRates.companyId, workerRates.rateId],
    }).onDelete("restrict"),
    foreignKey({
      name: "rate_requests_job_rate_id_fkey",
      columns: [table.companyId, table.jobRateId],
      foreignColumns: [jobWorkerRates.companyId, jobWorkerRates.jobRateId],
    }).onDelete("restrict"),
    uniqueIndex("rate_requests_pending_normal_key")
      .on(table.companyId, table.requestedBy, table.workerId)
      .where(sql`status = 'pending' AND kind = 'normal'`),
    uniqueIndex("rate_requests_pending_special_key")
      .on(table.companyId, table.requestedBy, table.jobId, table.workerId)
      .where(sql`status = 'pending' AND kind = 'special'`),
    check("rate_requests_kind_check", sql`kind IN ('normal','special')`),
    check("rate_requests_amount_check", sql`amount > 0 AND amount <> 'NaN'`),
    check("rate_requests_currency_check", sql`currency = 'GBP'`),
    check("rate_requests_note_check", textRule(sql`note`, sql`1000`, forbiddenInLines)),
    check("rate_requests_status_check", sql`status IN ('pending','approved','declined','withdrawn')`),
    // An approval links the rate row of its kind, and nothing else links one.
    check(
      "rate_requests_decision_check",
      sql`${decisionRule} AND (rate_id IS NOT NULL) = (status = 'approved' AND kind = 'normal') AND (job_rate_id IS NOT NULL) = (status = 'approved' AND kind = 'special')`,
    ),
    index("rate_requests_company_id_requested_at_request_id_idx").on(
      table.companyId,
      table.requestedAt,
      table.requestId,
    ),
    index("rate_requests_company_id_requested_by_requested_at_idx").on(
      table.companyId,
      table.requestedBy,
      table.requestedAt,
      table.requestId,
    ),
    index("rate_requests_company_id_job_id_pending_idx")
      .on(table.companyId, table.jobId)
      .where(sql`status = 'pending'`),
    index("rate_requests_pending_queue_idx")
      .on(table.companyId, table.requestedAt, table.requestId)
      .where(sql`status = 'pending'`),
  ],
);

/** T3-15. */
export const cancellationRequests = operationalSchema.table(
  "cancellation_requests",
  {
    requestId: uuid("request_id").notNull(),
    companyId: companyId(),
    jobId: uuid("job_id").notNull(),
    reason: text("reason").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: stamped("requested_at"),
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by"),
    decidedAt: at("decided_at"),
    decisionNote: text("decision_note"),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "cancellation_requests_pkey", columns: [table.companyId, table.requestId] }),
    foreignKey({
      name: "cancellation_requests_job_id_fkey",
      columns: [table.companyId, table.jobId],
      foreignColumns: [jobs.companyId, jobs.jobId],
    }).onDelete("restrict"),
    uniqueIndex("cancellation_requests_pending_key")
      .on(table.companyId, table.requestedBy, table.jobId)
      .where(sql`status = 'pending'`),
    check("cancellation_requests_reason_check", textRule(sql`reason`, sql`1000`, forbiddenInLines)),
    check(
      "cancellation_requests_status_check",
      sql`status IN ('pending','approved','declined','withdrawn')`,
    ),
    check("cancellation_requests_decision_check", decisionRule),
    index("cancellation_requests_company_id_requested_at_request_id_idx").on(
      table.companyId,
      table.requestedAt,
      table.requestId,
    ),
    index("cancellation_requests_company_id_requested_by_requested_at_idx").on(
      table.companyId,
      table.requestedBy,
      table.requestedAt,
      table.requestId,
    ),
    index("cancellation_requests_company_id_job_id_pending_idx")
      .on(table.companyId, table.jobId)
      .where(sql`status = 'pending'`),
    index("cancellation_requests_pending_queue_idx")
      .on(table.companyId, table.requestedAt, table.requestId)
      .where(sql`status = 'pending'`),
  ],
);

// The rules a shift and a held record share (§3.8, §3.13). A check on a null value passes.
const breakRule = sql`break_minutes >= 0 AND (ended_at IS NULL OR ended_at <= started_at OR break_minutes < extract(epoch FROM ended_at - started_at) / 60)`;
const shiftNotesRule = textRule(sql`notes`, sql`2000`, forbiddenInLines);
const deviceIdRule = textRule(sql`device_id`, sql`100`);

/** T3-16. One row for each shift id ever stored, whether it names a shift or a held record. */
export const shiftKeys = operationalSchema.table(
  "shift_keys",
  { companyId: companyId(), shiftId: uuid("shift_id").notNull() },
  (table) => [primaryKey({ name: "shift_keys_pkey", columns: [table.companyId, table.shiftId] })],
);

/** T3-10. The worker has no key of its own: the one to the assignment covers it (§3.1). */
export const shifts = operationalSchema.table(
  "shifts",
  {
    shiftId: uuid("shift_id").notNull(),
    companyId: companyId(),
    assignmentId: uuid("assignment_id").notNull(),
    jobId: uuid("job_id").notNull(),
    workerId: uuid("worker_id").notNull(),
    status: text("status").notNull(),
    startedAt: at("started_at").notNull(),
    endedAt: at("ended_at"),
    breakMinutes: integer("break_minutes").notNull().default(0),
    notes: text("notes"),
    deviceId: text("device_id"),
    offlineQueued: boolean("offline_queued").notNull(),
    startReceivedAt: stamped("start_received_at"),
    endReceivedAt: at("end_received_at"),
    pmClosed: boolean("pm_closed").notNull().default(false),
    pmClosedBy: uuid("pm_closed_by"),
    pmCloseReason: text("pm_close_reason"),
    recordedBy: uuid("recorded_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "shifts_pkey", columns: [table.companyId, table.shiftId] }),
    foreignKey({
      name: "shifts_shift_id_fkey",
      columns: [table.companyId, table.shiftId],
      foreignColumns: [shiftKeys.companyId, shiftKeys.shiftId],
    }).onDelete("restrict"),
    foreignKey({
      name: "shifts_assignment_id_fkey",
      columns: [table.companyId, table.assignmentId, table.jobId, table.workerId],
      foreignColumns: [
        jobAssignments.companyId,
        jobAssignments.assignmentId,
        jobAssignments.jobId,
        jobAssignments.workerId,
      ],
    }).onDelete("restrict"),
    // For another module's reference to a shift with its job and worker.
    unique("shifts_shift_id_job_id_worker_id_key").on(table.companyId, table.shiftId, table.jobId, table.workerId),
    // One open shift for a worker (invariant 18).
    uniqueIndex("shifts_one_open_key")
      .on(table.companyId, table.workerId)
      .where(sql`status = 'in_progress'`),
    check("shifts_status_check", sql`status IN ('in_progress','ended')`),
    check(
      "shifts_ended_check",
      sql`(status = 'in_progress') = (ended_at IS NULL) AND (status = 'in_progress') = (end_received_at IS NULL)`,
    ),
    check("shifts_interval_check", sql`ended_at > started_at`),
    check("shifts_break_check", breakRule),
    check("shifts_notes_check", shiftNotesRule),
    check("shifts_device_id_check", deviceIdRule),
    check(
      "shifts_pm_closed_check",
      sql`pm_closed = (pm_closed_by IS NOT NULL) AND pm_closed = (pm_close_reason IS NOT NULL) AND pm_closed_by <> worker_id AND ${textRule(sql`pm_close_reason`, sql`1000`, forbiddenInLines)}`,
    ),
    index("shifts_company_id_job_id_started_at_idx").on(table.companyId, table.jobId, table.startedAt, table.shiftId),
    index("shifts_company_id_worker_id_started_at_idx").on(
      table.companyId,
      table.workerId,
      table.startedAt,
      table.shiftId,
    ),
    // The limits of §4.6: a worker's own records, and the hand entries of one account.
    index("shifts_company_id_worker_id_start_received_at_idx").on(
      table.companyId,
      table.workerId,
      table.startReceivedAt,
    ),
    index("shifts_company_id_recorded_by_start_received_at_idx")
      .on(table.companyId, table.recordedBy, table.startReceivedAt)
      .where(sql`recorded_by <> worker_id`),
  ],
);

/** T3-17. Hours that arrived for a closed or cancelled job (§4.14). */
export const heldShifts = operationalSchema.table(
  "held_shifts",
  {
    shiftId: uuid("shift_id").notNull(),
    companyId: companyId(),
    assignmentId: uuid("assignment_id").notNull(),
    jobId: uuid("job_id").notNull(),
    workerId: uuid("worker_id").notNull(),
    startedAt: at("started_at").notNull(),
    endedAt: at("ended_at").notNull(),
    breakMinutes: integer("break_minutes").notNull().default(0),
    notes: text("notes"),
    deviceId: text("device_id"),
    offlineQueued: boolean("offline_queued").notNull(),
    receivedAt: stamped("received_at"),
    recordedBy: uuid("recorded_by").notNull(),
    entryReason: text("entry_reason"),
    status: text("status").notNull().default("held"),
    decidedBy: uuid("decided_by"),
    decidedAt: at("decided_at"),
    decisionReason: text("decision_reason"),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "held_shifts_pkey", columns: [table.companyId, table.shiftId] }),
    foreignKey({
      name: "held_shifts_shift_id_fkey",
      columns: [table.companyId, table.shiftId],
      foreignColumns: [shiftKeys.companyId, shiftKeys.shiftId],
    }).onDelete("restrict"),
    foreignKey({
      name: "held_shifts_assignment_id_fkey",
      columns: [table.companyId, table.assignmentId, table.jobId, table.workerId],
      foreignColumns: [
        jobAssignments.companyId,
        jobAssignments.assignmentId,
        jobAssignments.jobId,
        jobAssignments.workerId,
      ],
    }).onDelete("restrict"),
    check("held_shifts_interval_check", sql`ended_at > started_at`),
    check("held_shifts_break_check", breakRule),
    check("held_shifts_notes_check", shiftNotesRule),
    check("held_shifts_device_id_check", deviceIdRule),
    // Set exactly for a hand entry.
    check(
      "held_shifts_entry_reason_check",
      sql`(entry_reason IS NOT NULL) = (recorded_by <> worker_id) AND ${textRule(sql`entry_reason`, sql`1000`, forbiddenInLines)}`,
    ),
    check("held_shifts_status_check", sql`status IN ('held','accepted','declined')`),
    check(
      "held_shifts_decision_check",
      sql`(status = 'held') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NULL) = (decision_reason IS NULL) AND decided_by <> worker_id AND ${textRule(sql`decision_reason`, sql`1000`, forbiddenInLines)}`,
    ),
    index("held_shifts_company_id_received_at_shift_id_idx").on(table.companyId, table.receivedAt, table.shiftId),
    index("held_shifts_company_id_job_id_received_at_idx").on(
      table.companyId,
      table.jobId,
      table.receivedAt,
      table.shiftId,
    ),
    index("held_shifts_company_id_worker_id_started_at_idx").on(
      table.companyId,
      table.workerId,
      table.startedAt,
      table.shiftId,
    ),
    index("held_shifts_company_id_worker_id_received_at_idx").on(table.companyId, table.workerId, table.receivedAt),
    index("held_shifts_company_id_recorded_by_received_at_idx")
      .on(table.companyId, table.recordedBy, table.receivedAt)
      .where(sql`recorded_by <> worker_id`),
    index("held_shifts_queue_idx")
      .on(table.companyId, table.receivedAt, table.shiftId)
      .where(sql`status = 'held'`),
  ],
);

/** T3-11 (D-08). Both tables may be shown to a client later, so neither is for internal notes. */
export const jobMilestones = operationalSchema.table(
  "job_milestones",
  {
    itemId: uuid("milestone_id").notNull(),
    companyId: companyId(),
    jobId: uuid("job_id").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull(),
    targetDate: date("target_date"),
    completedDate: date("completed_date"),
    removedAt: at("removed_at"),
    removedBy: uuid("removed_by"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "job_milestones_pkey", columns: [table.companyId, table.itemId] }),
    foreignKey({
      name: "job_milestones_job_id_fkey",
      columns: [table.companyId, table.jobId],
      foreignColumns: [jobs.companyId, jobs.jobId],
    }).onDelete("restrict"),
    check("job_milestones_title_check", textRule(sql`title`, sql`200`)),
    check("job_milestones_description_check", textRule(sql`description`, sql`4000`, forbiddenInLines)),
    check("job_milestones_status_check", sql`status IN ('upcoming','in_progress','completed','delayed')`),
    check("job_milestones_removed_check", sql`(removed_at IS NULL) = (removed_by IS NULL)`),
    index("job_milestones_company_id_job_id_milestone_id_idx").on(table.companyId, table.jobId, table.itemId),
  ],
);

/** T3-12 (D-08). "Approved" is a label: no approval in the doctrine's sense (OQ3-25). */
export const jobDeliverables = operationalSchema.table(
  "job_deliverables",
  {
    itemId: uuid("deliverable_id").notNull(),
    companyId: companyId(),
    jobId: uuid("job_id").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull(),
    issuedDate: date("issued_date"),
    removedAt: at("removed_at"),
    removedBy: uuid("removed_by"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "job_deliverables_pkey", columns: [table.companyId, table.itemId] }),
    foreignKey({
      name: "job_deliverables_job_id_fkey",
      columns: [table.companyId, table.jobId],
      foreignColumns: [jobs.companyId, jobs.jobId],
    }).onDelete("restrict"),
    check("job_deliverables_title_check", textRule(sql`title`, sql`200`)),
    check("job_deliverables_description_check", textRule(sql`description`, sql`4000`, forbiddenInLines)),
    check("job_deliverables_status_check", sql`status IN ('pending','submitted','approved')`),
    check("job_deliverables_removed_check", sql`(removed_at IS NULL) = (removed_by IS NULL)`),
    index("job_deliverables_company_id_job_id_deliverable_id_idx").on(table.companyId, table.jobId, table.itemId),
  ],
);

/** T3-18 (D-41). Append-only: a lift of one account's limits. */
export const limitLifts = operationalSchema.table(
  "limit_lifts",
  {
    liftId: uuid("lift_id").notNull(),
    companyId: companyId(),
    userId: uuid("user_id").notNull(),
    liftedBy: uuid("lifted_by").notNull(),
    liftedAt: stamped("lifted_at"),
  },
  (table) => [
    primaryKey({ name: "limit_lifts_pkey", columns: [table.companyId, table.liftId] }),
    index("limit_lifts_company_id_user_id_lifted_at_idx").on(table.companyId, table.userId, table.liftedAt),
  ],
);
