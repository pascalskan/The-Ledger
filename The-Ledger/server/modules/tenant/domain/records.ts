import type { CompanyStatus } from "./company-status";

// What the repository returns: plain values, no driver types. Timestamps are JavaScript Dates
// (milliseconds; the database keeps microseconds). Nothing orders lifecycle changes by them:
// lifecycleVersion does (Phase 1 spec §3.3, §7.3).

export interface Company {
  readonly companyId: string;
  readonly status: CompanyStatus;
  readonly isDemo: boolean;
  readonly lifecycleVersion: number;
  readonly statusChangedAt: Date;
  readonly terminatedAt: Date | null;
}

export interface Plan {
  readonly planId: string;
  readonly code: string;
  readonly name: string;
  readonly isActive: boolean;
}

export interface Subscription {
  readonly subscriptionId: string;
  readonly planId: string;
}

export interface Configuration {
  readonly companyId: string;
  readonly legalName: string;
  readonly address: string | null;
  readonly contactEmail: string | null;
  readonly contactPhone: string | null;
  readonly website: string | null;
  readonly defaultCurrency: string;
  readonly updatedAt: Date;
}
