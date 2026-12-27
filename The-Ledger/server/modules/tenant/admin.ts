import type { Logger, UnitOfWork } from "../../platform";
import {
  reactivateTenant,
  suspendTenant,
  terminateTenant,
  type LifecycleInput,
  type LifecycleResult,
  type TerminateTenantInput,
} from "./application/lifecycle-service";
import { changeTenantPlan, type ChangePlanInput, type ChangePlanResult } from "./application/plan-service";
import { showTenant, type TenantSummary } from "./application/tenant-queries";
import {
  provisionTenant,
  readProvisionValues,
  type ProvisionTenantInput,
  type ProvisionTenantResult,
  type ProvisionValuesInput,
} from "./application/provisioning-service";
import { tenantRepository } from "./infrastructure/tenant-repository";

// The platform administrator's side of the module (Phase 1 spec §4.5). Imported only by
// server/scripts/tenant.ts and test files, and never re-exported by index.ts (INV-11).

export function createTenantAdmin({
  logger,
}: {
  readonly logger: Logger;
  /** Accepted now, read from the commit that limits an instance to one company (Phase 1 §5.3). */
  readonly allowSecondCompany?: boolean;
}) {
  const dependencies = { logger, repository: tenantRepository };
  return {
    provisionTenant: (uow: UnitOfWork, input: ProvisionTenantInput): Promise<ProvisionTenantResult> =>
      provisionTenant(dependencies, uow, input),
    suspendTenant: (uow: UnitOfWork, input: LifecycleInput): Promise<LifecycleResult> =>
      suspendTenant(dependencies, uow, input),
    reactivateTenant: (uow: UnitOfWork, input: LifecycleInput): Promise<LifecycleResult> =>
      reactivateTenant(dependencies, uow, input),
    terminateTenant: (uow: UnitOfWork, input: TerminateTenantInput): Promise<LifecycleResult> =>
      terminateTenant(dependencies, uow, input),
    changeTenantPlan: (uow: UnitOfWork, input: ChangePlanInput): Promise<ChangePlanResult> =>
      changeTenantPlan(dependencies, uow, input),
    showTenant: (uow: UnitOfWork): Promise<TenantSummary> => showTenant(dependencies, uow),
  };
}

/** The script's check of `provision` arguments before it starts: no unit, no SQL, no log line. */
export function checkProvisionInput(input: ProvisionValuesInput): void {
  readProvisionValues(input);
}

export type { ChangePlanInput, ChangePlanResult, LifecycleInput, LifecycleResult, TerminateTenantInput };
export type { TenantSummary };
export type { ProvisionTenantInput, ProvisionTenantResult, ProvisionValuesInput };
export {
  ConfirmationMismatchError,
  InvalidTenantTransitionError,
  InvalidValueError,
  NotAuthorisedError,
  PlanNotAssignableError,
  PlanNotFoundError,
  SamePlanError,
  TenantNotActiveError,
  TenantNotFoundError,
} from "./domain/errors";
