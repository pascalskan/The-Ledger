import { eq, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import { parseCompanyStatus, type CompanyStatus } from "../domain/company-status";
import { InvalidValueError } from "../domain/errors";
import { PlanFlags, PlanLimits } from "../domain/plan";
import type { Company, Configuration, Plan } from "../domain/records";
import type { TenantRepository } from "../domain/tenant-repository";
import { companies, configurations, plans, subscriptions } from "./schema";

// Every read, update and lock of a tenant table goes through tenantWhere and every insert
// through tenantValues. `plans` belongs to no company and is the one exception (INV-12).
//
// Inserts are SQL templates because the grants are column by column: Drizzle's insert names
// every column of the table, which PostgreSQL refuses (spec §3.5).

const companyColumns = {
  companyId: companies.companyId,
  status: companies.status,
  isDemo: companies.isDemo,
  lifecycleVersion: companies.lifecycleVersion,
  statusChangedAt: companies.statusChangedAt,
  terminatedAt: companies.terminatedAt,
};

const planColumns = { planId: plans.planId, code: plans.code, isActive: plans.isActive };

const configurationColumns = {
  companyId: configurations.companyId,
  legalName: configurations.legalName,
  address: configurations.address,
  contactEmail: configurations.contactEmail,
  contactPhone: configurations.contactPhone,
  website: configurations.website,
  defaultCurrency: configurations.defaultCurrency,
  updatedAt: configurations.updatedAt,
};

// The time a row is changed, not the time its transaction began: a unit that waited for a lock
// began before the change it waited for.
const now = sql`clock_timestamp()`;

/**
 * A stored value the domain refuses is our fault, not the caller's. InvalidValueError would
 * reach them as their own input error (exit 1, HTTP 400), so it becomes an ordinary Error.
 */
function fromStored<T>(what: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof InvalidValueError) throw new Error(`A stored ${what} is not valid`);
    throw error;
  }
}

export const storedStatus = (raw: unknown): CompanyStatus => fromStored("company status", () => parseCompanyStatus(raw));

const toCompany = (row: Omit<Company, "status"> & { status: string }): Company => ({
  ...row,
  status: storedStatus(row.status),
});

/** An update that changes anything but one row is a fault, never a quiet success. */
function onlyRow<T>(rows: readonly T[]): T {
  if (rows.length !== 1) throw new Error(`Expected to update one tenant row, updated ${rows.length}`);
  return rows[0];
}

/** A company is created with its configuration and subscription (INV-6). */
function required<T>(row: T | undefined): T {
  if (row === undefined) throw new Error("A company is missing its configuration or subscription");
  return row;
}

async function selectCompany(uow: UnitOfWork, lock?: "share" | "no key update"): Promise<Company | null> {
  const query = uow.tx.select(companyColumns).from(companies).where(tenantWhere(companies, uow.context));
  const [row] = await (lock === undefined ? query : query.for(lock));
  return row === undefined ? null : toCompany(row);
}

async function selectPlan(uow: UnitOfWork, condition: ReturnType<typeof eq>): Promise<Plan | null> {
  const [row] = await uow.tx.select(planColumns).from(plans).where(condition);
  return row ?? null;
}

export const tenantRepository: TenantRepository<UnitOfWork> = {
  findPlanByCode: (uow, code) => selectPlan(uow, eq(plans.code, code.value)),
  findPlanById: (uow, planId) => selectPlan(uow, eq(plans.planId, planId)),

  async lockInstanceProvisioning(uow) {
    await uow.tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('tenant.one_company', 0))`);
  },

  // A statement of its own: one that also took the lock would not see what was committed while it waited.
  async countCompanies(uow) {
    const [row] = await uow.tx.select({ total: sql<number>`count(*)::int` }).from(companies);
    return row.total;
  },

  async currentDatabaseName(uow) {
    const result = await uow.tx.execute(sql`SELECT current_database() AS name`);
    return String(result.rows[0].name);
  },

  async insertCompany(uow, { name, isDemo }) {
    const row = tenantValues(companies, uow.context, { name: name.value, isDemo });
    await uow.tx.execute(
      sql`INSERT INTO ${companies} (company_id, name, is_demo) VALUES (${row.companyId}, ${row.name}, ${row.isDemo})`,
    );
  },

  async insertConfiguration(uow, { legalName, defaultCurrency }) {
    const row = tenantValues(configurations, uow.context, {
      legalName: legalName.value,
      defaultCurrency: defaultCurrency.value,
    });
    // The optional fields start empty, so they are not named.
    await uow.tx.execute(
      sql`INSERT INTO ${configurations} (company_id, legal_name, default_currency) VALUES (${row.companyId}, ${row.legalName}, ${row.defaultCurrency})`,
    );
  },

  async insertSubscription(uow, { planId }) {
    const row = tenantValues(subscriptions, uow.context, { planId });
    await uow.tx.execute(
      sql`INSERT INTO ${subscriptions} (company_id, plan_id) VALUES (${row.companyId}, ${row.planId})`,
    );
  },

  lockCompanyForLifecycle: (uow) => selectCompany(uow, "no key update"),

  async saveTransition(uow, status) {
    const rows = await uow.tx
      .update(companies)
      .set({
        status,
        lifecycleVersion: sql`${companies.lifecycleVersion} + 1`,
        statusChangedAt: now,
        terminatedAt: status === "terminated" ? now : null,
      })
      .where(tenantWhere(companies, uow.context))
      .returning(companyColumns);
    return toCompany(onlyRow(rows));
  },

  async lockForPlanChange(uow) {
    const company = await selectCompany(uow, "share");
    if (company === null) return null;
    const [subscription] = await uow.tx
      .select({ subscriptionId: subscriptions.subscriptionId, planId: subscriptions.planId })
      .from(subscriptions)
      .where(tenantWhere(subscriptions, uow.context))
      .for("no key update");
    return { company, subscription: required(subscription) };
  },

  async saveSubscriptionPlan(uow, planId) {
    const rows = await uow.tx
      .update(subscriptions)
      .set({ planId, updatedAt: now })
      .where(tenantWhere(subscriptions, uow.context))
      .returning({ subscriptionId: subscriptions.subscriptionId });
    onlyRow(rows);
  },

  async lockForConfigurationUpdate(uow) {
    // The configuration first: updates queue here holding nothing on the company, so only one of
    // them at a time has the shared lock. Waiting here while holding it would let each new update
    // overtake a waiting suspension or termination. Nothing locks the two the other way round.
    const [configuration] = await uow.tx
      .select(configurationColumns)
      .from(configurations)
      .where(tenantWhere(configurations, uow.context))
      .for("no key update");
    const company = await selectCompany(uow, "share");
    if (company === null) return null;
    return { company, configuration: required(configuration) };
  },

  async saveConfiguration(uow, changes, updatedBy) {
    // Drizzle leaves out a column whose value is undefined.
    const rows = await uow.tx
      .update(configurations)
      .set({
        legalName: changes.legalName?.value,
        address: changes.address === null ? null : changes.address?.value,
        contactEmail: changes.contactEmail === null ? null : changes.contactEmail?.value,
        contactPhone: changes.contactPhone === null ? null : changes.contactPhone?.value,
        website: changes.website === null ? null : changes.website?.value,
        updatedBy,
        updatedAt: now,
      })
      .where(tenantWhere(configurations, uow.context))
      .returning(configurationColumns);
    return onlyRow(rows);
  },

  async readConfiguration(uow) {
    const [row] = await uow.tx
      .select({ company: companyColumns, configuration: configurationColumns })
      .from(companies)
      .innerJoin(configurations, eq(configurations.companyId, companies.companyId))
      .where(tenantWhere(companies, uow.context, tenantWhere(configurations, uow.context)));
    return row === undefined ? null : { company: toCompany(row.company), configuration: row.configuration };
  },

  async readStatus(uow) {
    const [row] = await uow.tx
      .select({ status: companies.status })
      .from(companies)
      .where(tenantWhere(companies, uow.context));
    return row === undefined ? null : storedStatus(row.status);
  },

  async readStatusAndVersion(uow) {
    const [row] = await uow.tx
      .select({ status: companies.status, lifecycleVersion: companies.lifecycleVersion })
      .from(companies)
      .where(tenantWhere(companies, uow.context));
    return row === undefined ? null : { status: storedStatus(row.status), lifecycleVersion: row.lifecycleVersion };
  },

  async readTenantInfo(uow) {
    const [row] = await uow.tx
      .select({
        companyId: companies.companyId,
        status: companies.status,
        lifecycleVersion: companies.lifecycleVersion,
        isDemo: companies.isDemo,
        planCode: plans.code,
        planName: plans.name,
        featureFlags: plans.featureFlags,
        limits: plans.limits,
        legalName: configurations.legalName,
        defaultCurrency: configurations.defaultCurrency,
      })
      .from(companies)
      .innerJoin(configurations, eq(configurations.companyId, companies.companyId))
      .innerJoin(subscriptions, eq(subscriptions.companyId, companies.companyId))
      .innerJoin(plans, eq(plans.planId, subscriptions.planId))
      .where(
        tenantWhere(
          companies,
          uow.context,
          tenantWhere(configurations, uow.context),
          tenantWhere(subscriptions, uow.context),
        ),
      );
    if (row === undefined) return null;
    return {
      companyId: row.companyId,
      status: storedStatus(row.status),
      lifecycleVersion: row.lifecycleVersion,
      isDemo: row.isDemo,
      plan: {
        code: row.planCode,
        name: row.planName,
        featureFlags: fromStored("plan setting", () => new PlanFlags(row.featureFlags).values),
        limits: fromStored("plan setting", () => new PlanLimits(row.limits).values),
      },
      configuration: { legalName: row.legalName, defaultCurrency: row.defaultCurrency },
    };
  },

  async readContact(uow) {
    const [row] = await uow.tx
      .select({
        name: companies.name,
        contactEmail: configurations.contactEmail,
        contactPhone: configurations.contactPhone,
      })
      .from(companies)
      .innerJoin(configurations, eq(configurations.companyId, companies.companyId))
      .where(tenantWhere(companies, uow.context, tenantWhere(configurations, uow.context)));
    return row ?? null;
  },

  async readSummary(uow) {
    const [row] = await uow.tx
      .select({ company: companyColumns, planCode: plans.code })
      .from(companies)
      .innerJoin(subscriptions, eq(subscriptions.companyId, companies.companyId))
      .innerJoin(plans, eq(plans.planId, subscriptions.planId))
      .where(tenantWhere(companies, uow.context, tenantWhere(subscriptions, uow.context)));
    return row === undefined ? null : { company: toCompany(row.company), planCode: row.planCode };
  },
};
