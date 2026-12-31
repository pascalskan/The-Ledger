import type { CompanyStatus } from "./company-status";
import type { Company, Configuration, Plan, Subscription } from "./records";
import type { CompanyContact, TenantInfo } from "./tenant-info";
import type { Address, CompanyName, ContactEmail, ContactPhone, CurrencyCode, LegalName, PlanCode, WebsiteUrl } from "./values";

/** The fields to change; a missing field is left alone and null clears it. */
export interface ConfigurationChanges {
  readonly legalName?: LegalName;
  readonly address?: Address | null;
  readonly contactEmail?: ContactEmail | null;
  readonly contactPhone?: ContactPhone | null;
  readonly website?: WebsiteUrl | null;
}

/**
 * The tenant module's data access. `Unit` is the caller's unit of work (domain code cannot name
 * the platform's type). No method takes a company: it is always the one in the unit's context.
 *
 * The `lockFor…` methods hold their row locks until the unit ends, and a `save…` method must
 * follow the matching one in the same unit: that is what orders writes against lifecycle
 * commands, and what makes the recorded time later than any change it waited for.
 */
export interface TenantRepository<Unit> {
  findPlanByCode(unit: Unit, code: PlanCode): Promise<Plan | null>;
  findPlanById(unit: Unit, planId: string): Promise<Plan | null>;

  /** Makes provisioning runs queue, to the end of the unit. */
  lockInstanceProvisioning(unit: Unit): Promise<void>;
  /** Every company of the instance, whatever its status: about the instance, not one company. */
  countCompanies(unit: Unit): Promise<number>;
  /** The name the server gives the database. */
  currentDatabaseName(unit: Unit): Promise<string>;

  insertCompany(unit: Unit, company: { readonly name: CompanyName; readonly isDemo: boolean }): Promise<void>;
  insertConfiguration(
    unit: Unit,
    configuration: { readonly legalName: LegalName; readonly defaultCurrency: CurrencyCode },
  ): Promise<void>;
  insertSubscription(unit: Unit, subscription: { readonly planId: string }): Promise<void>;

  /** Locks the company against other lifecycle commands and writers, not against child inserts. */
  lockCompanyForLifecycle(unit: Unit): Promise<Company | null>;
  saveTransition(unit: Unit, status: CompanyStatus): Promise<Company>;

  /** Locks the company (shared), then its subscription. */
  lockForPlanChange(unit: Unit): Promise<{ company: Company; subscription: Subscription } | null>;
  saveSubscriptionPlan(unit: Unit, planId: string): Promise<void>;

  /** Locks the configuration, then the company (shared). */
  lockForConfigurationUpdate(unit: Unit): Promise<{ company: Company; configuration: Configuration } | null>;
  saveConfiguration(unit: Unit, changes: ConfigurationChanges, updatedBy: string): Promise<Configuration>;

  readConfiguration(unit: Unit): Promise<{ company: Company; configuration: Configuration } | null>;
  readStatus(unit: Unit): Promise<CompanyStatus | null>;
  /** The status and lifecycle version from one row. */
  readStatusAndVersion(unit: Unit): Promise<{ status: CompanyStatus; lifecycleVersion: number } | null>;
  /** One statement, reading only what ledger_worker may read. */
  readTenantInfo(unit: Unit): Promise<TenantInfo | null>;
  /** One statement: the name and the two contacts, and nothing else of the company. */
  readContact(unit: Unit): Promise<CompanyContact | null>;
  readSummary(unit: Unit): Promise<{ company: Company; planCode: string } | null>;
}
