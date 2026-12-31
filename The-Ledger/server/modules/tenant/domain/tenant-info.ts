import type { CompanyStatus } from "./company-status";

// The read-only views other modules receive (Phase 1 spec §4.5). `TenantInfo`, because the
// platform already exports a type named TenantContext.

export interface PlanInfo {
  readonly code: string;
  readonly name: string;
  readonly featureFlags: Readonly<Record<string, boolean>>;
  readonly limits: Readonly<Record<string, number>>;
}

/** Who a client of the company rings (Phase 6a §4.4). */
export interface CompanyContact {
  readonly name: string;
  readonly contactEmail: string | null;
  readonly contactPhone: string | null;
}

export interface TenantInfo {
  readonly companyId: string;
  readonly status: CompanyStatus;
  readonly lifecycleVersion: number;
  readonly isDemo: boolean;
  readonly plan: PlanInfo;
  readonly configuration: { readonly legalName: string; readonly defaultCurrency: string };
}
