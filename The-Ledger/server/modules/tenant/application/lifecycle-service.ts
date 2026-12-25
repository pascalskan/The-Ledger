import type { Logger, UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { nextCompanyStatus, type CompanyStatus, type LifecycleCommand } from "../domain/company-status";
import { ConfirmationMismatchError, TenantNotFoundError } from "../domain/errors";
import type { TenantRepository } from "../domain/tenant-repository";
import { LifecycleReason } from "../domain/values";
import { requirePlatformAdministrator } from "./authority";
import { platformAdmin, readOperator, type OperatorInput } from "./operator";

// UC-02 SuspendTenant, UC-03 ReactivateTenant and UC-04 TerminateTenant (Phase 1 spec §4.2, §5.3,
// §7.1, §8.1). The order of the checks is the specification's.

export interface LifecycleInput {
  readonly reason: string;
  readonly operator: OperatorInput;
}

export interface TerminateTenantInput extends LifecycleInput {
  /** Must repeat the id of the company being terminated. */
  readonly confirmCompanyId: string;
}

export interface LifecycleResult {
  readonly companyId: string;
  readonly previousStatus: CompanyStatus;
  readonly status: CompanyStatus;
}

export interface LifecycleDependencies {
  readonly logger: Logger;
  readonly repository: TenantRepository<UnitOfWork>;
}

const RECORDS = {
  suspend: { entryType: AUDIT_TYPES.suspended, eventType: EVENT_TYPES.suspended },
  reactivate: { entryType: AUDIT_TYPES.reactivated, eventType: EVENT_TYPES.reactivated },
  terminate: { entryType: AUDIT_TYPES.terminated, eventType: EVENT_TYPES.terminated },
} as const;

async function transition(
  { logger, repository }: LifecycleDependencies,
  uow: UnitOfWork,
  input: LifecycleInput,
  command: LifecycleCommand,
  confirmation?: { readonly given: string },
): Promise<LifecycleResult> {
  requirePlatformAdministrator(uow.context, command, logger);
  const reason = new LifecycleReason(input.reason);
  const operator = readOperator(input.operator, command);
  const { companyId } = uow.context;
  // Before the lock: a command that was not confirmed must not hold anything.
  if (confirmation !== undefined && confirmation.given !== companyId) throw new ConfirmationMismatchError();

  // The guard reads the locked row, and so do the previous values.
  const company = await repository.lockCompanyForLifecycle(uow);
  if (company === null) throw new TenantNotFoundError();
  const saved = await repository.saveTransition(uow, nextCompanyStatus(company.status, command));

  const { entryType, eventType } = RECORDS[command];
  await uow.audit.append({
    entryType,
    sourceObjectType: "Company",
    sourceObjectId: companyId,
    previousValue: { status: company.status, lifecycleVersion: company.lifecycleVersion },
    newValue: { status: saved.status, lifecycleVersion: saved.lifecycleVersion },
    metadata: platformAdmin(operator, reason.value),
  });
  // Never the reason or the operator: the payload is copied into the permanent event log.
  await uow.events.record({
    eventType,
    sourceObjectType: "Company",
    sourceObjectId: companyId,
    payload: {
      companyId,
      previousStatus: company.status,
      lifecycleVersion: saved.lifecycleVersion,
      statusChangedAt: saved.statusChangedAt.toISOString(),
    },
  });

  return { companyId, previousStatus: company.status, status: saved.status };
}

export const suspendTenant = (dependencies: LifecycleDependencies, uow: UnitOfWork, input: LifecycleInput) =>
  transition(dependencies, uow, input, "suspend");

export const reactivateTenant = (dependencies: LifecycleDependencies, uow: UnitOfWork, input: LifecycleInput) =>
  transition(dependencies, uow, input, "reactivate");

export const terminateTenant = (dependencies: LifecycleDependencies, uow: UnitOfWork, input: TerminateTenantInput) =>
  transition(dependencies, uow, input, "terminate", { given: input.confirmCompanyId });
