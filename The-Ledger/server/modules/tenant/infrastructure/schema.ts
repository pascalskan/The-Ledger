import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

// The tenant schema (Phase 1 spec §3.1 to §3.4). Every constraint is named (§3.1.10).
//
// Check expressions use plain column names: drizzle-kit would otherwise qualify them with the
// table name. Backslashes are doubled so that the SQL receives the escape itself, not the
// character JavaScript would turn it into.

export const tenantSchema = pgSchema("tenant");

// The one set of forbidden characters for free text (§3.1.9). Not [[:cntrl:]], whose result
// depends on the database locale.
const forbiddenCharacters = sql`'[\\u0001-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** T1-1. The platform's plan catalogue: the one tenant table without company_id (INV-12). */
export const plans = tenantSchema.table(
  "plans",
  {
    planId: uuid("plan_id").notNull().defaultRandom(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    featureFlags: jsonb("feature_flags").notNull().default({}),
    limits: jsonb("limits").notNull().default({}),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: "plans_pkey", columns: [table.planId] }),
    unique("plans_code_key").on(table.code),
    check("plans_code_check", sql`code ~ '^[a-z][a-z0-9_]{1,49}$'`),
    check(
      "plans_name_check",
      sql`length(name) BETWEEN 1 AND 100 AND name = btrim(name) AND name !~ ${forbiddenCharacters}`,
    ),
    check("plans_feature_flags_check", sql`jsonb_typeof(feature_flags) = 'object'`),
    check("plans_limits_check", sql`jsonb_typeof(limits) = 'object'`),
  ],
);

/** T1-2. One row per tenant. company_id is the key every other schema references. */
export const companies = tenantSchema.table(
  "companies",
  {
    companyId: uuid("company_id").notNull().defaultRandom(),
    name: text("name").notNull(),
    status: text("status").notNull().default("active"),
    isDemo: boolean("is_demo").notNull().default(false),
    lifecycleVersion: integer("lifecycle_version").notNull().default(1),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
    terminatedAt: timestamp("terminated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: "companies_pkey", columns: [table.companyId] }),
    check(
      "companies_name_check",
      sql`length(name) BETWEEN 1 AND 200 AND name = btrim(name) AND name !~ ${forbiddenCharacters}`,
    ),
    check("companies_status_check", sql`status IN ('active','suspended','terminated')`),
    check("companies_lifecycle_version_check", sql`lifecycle_version >= 1`),
    check("companies_terminated_at_check", sql`(status = 'terminated') = (terminated_at IS NOT NULL)`),
  ],
);

/** T1-3. Exactly one subscription per company (INV-6). */
export const subscriptions = tenantSchema.table(
  "subscriptions",
  {
    subscriptionId: uuid("subscription_id").notNull().defaultRandom(),
    companyId: uuid("company_id").notNull(),
    planId: uuid("plan_id").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "subscriptions_pkey", columns: [table.subscriptionId] }),
    unique("subscriptions_company_id_key").on(table.companyId),
    foreignKey({
      name: "subscriptions_company_id_fkey",
      columns: [table.companyId],
      foreignColumns: [companies.companyId],
    }).onDelete("restrict"),
    foreignKey({
      name: "subscriptions_plan_id_fkey",
      columns: [table.planId],
      foreignColumns: [plans.planId],
    }).onDelete("restrict"),
  ],
);

/** T1-4. The CEO-editable company details and the fixed default currency. */
export const configurations = tenantSchema.table(
  "configurations",
  {
    companyId: uuid("company_id").notNull(),
    legalName: text("legal_name").notNull(),
    address: text("address"),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    website: text("website"),
    defaultCurrency: text("default_currency").notNull(),
    // Its foreign key to identity.users, with company_id, is in migration 0012.
    updatedBy: uuid("updated_by"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "configurations_pkey", columns: [table.companyId] }),
    foreignKey({
      name: "configurations_company_id_fkey",
      columns: [table.companyId],
      foreignColumns: [companies.companyId],
    }).onDelete("restrict"),
    check(
      "configurations_legal_name_check",
      sql`length(legal_name) BETWEEN 1 AND 200 AND legal_name = btrim(legal_name) AND legal_name !~ ${forbiddenCharacters}`,
    ),
    check(
      "configurations_address_check",
      sql`length(address) BETWEEN 1 AND 500 AND address = btrim(address) AND address !~ ${forbiddenCharacters}`,
    ),
    check(
      "configurations_contact_email_check",
      sql`length(contact_email) <= 254 AND contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'`,
    ),
    check(
      "configurations_contact_phone_check",
      sql`length(contact_phone) <= 40 AND contact_phone ~ '^[0-9+()./ -]+$'`,
    ),
    check(
      "configurations_website_check",
      sql`length(website) <= 300 AND website ~ '^https?://[^[:space:]]+$'`,
    ),
    check("configurations_default_currency_check", sql`default_currency ~ '^[A-Z]{3}$'`),
  ],
);
