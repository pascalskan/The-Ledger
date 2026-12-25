import { InvalidTenantTransitionError, InvalidValueError } from "./errors";

// The company lifecycle (Phase 1 spec §4.2). Provisioning creates a company as `active`; these
// three commands are the only other way a status changes, and `terminated` has none.

export const COMPANY_STATUSES = ["active", "suspended", "terminated"] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export const INITIAL_COMPANY_STATUS: CompanyStatus = "active";

export type LifecycleCommand = "suspend" | "reactivate" | "terminate";

const TRANSITIONS: Readonly<
  Record<LifecycleCommand, { readonly from: readonly CompanyStatus[]; readonly to: CompanyStatus }>
> = {
  suspend: { from: ["active"], to: "suspended" },
  reactivate: { from: ["suspended"], to: "active" },
  terminate: { from: ["active", "suspended"], to: "terminated" },
};

/** The status after the command; refuses every other pair, including a repeated state. */
export function nextCompanyStatus(current: CompanyStatus, command: LifecycleCommand): CompanyStatus {
  const { from, to } = TRANSITIONS[command];
  if (!from.includes(current)) throw new InvalidTenantTransitionError(current);
  return to;
}

export function parseCompanyStatus(raw: unknown): CompanyStatus {
  const status = COMPANY_STATUSES.find((candidate) => candidate === raw);
  if (status === undefined) throw new InvalidValueError("status", "format", "Enter a valid status.");
  return status;
}
