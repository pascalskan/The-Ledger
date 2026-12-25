import type { Logger, UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import type { CompanyStatus } from "../domain/company-status";
import {
  PlanNotAssignableError,
  PlanNotFoundError,
  SamePlanError,
  TenantNotActiveError,
  TenantNotFoundError,
} from "../domain/errors";
import type { TenantRepository } from "../domain/tenant-repository";
import { LifecycleReason, PlanCode } from "../domain/values";
import { requirePlatformAdministrator } from "./authority";
import { platformAdmin, readOperator, type OperatorInput } from "./operator";

// UC-05 ChangeTenantPlan (Phase 1 spec §5.3, §7.1, §8.1). A suspended company's plan may change.

export interface ChangePlanInput {
  readonly planCode: string;
  readonly reason: string;
  readonly operator: OperatorInput;
}

export interface ChangePlanResult {
  readonly companyId: string;
  readonly status: CompanyStatus;
  readonly planCode: string;
}

export interface PlanDependencies {
  readonly logger: Logger;
  readonly repository: TenantRepository<UnitOfWork>;
}

export async function changeTenantPlan(
  { logger, repository }: PlanDependencies,
  uow: UnitOfWork,
  input: ChangePlanInput,
): Promise<ChangePlanResult> {
  requirePlatformAdministrator(uow.context, "change-plan", logger);
  const planCode = new PlanCode(input.planCode);
  const reason = new LifecycleReason(input.reason);
  const operator = readOperator(input.operator, "change-plan");

  const locked = await repository.lockForPlanChange(uow);
  if (locked === null) throw new TenantNotFoundError();
  const { company, subscription } = locked;
  if (company.status === "terminated") throw new TenantNotActiveError("terminated");

  const plan = await repository.findPlanByCode(uow, planCode);
  if (plan === null) throw new PlanNotFoundError();
  if (!plan.isActive) throw new PlanNotAssignableError();
  if (plan.planId === subscription.planId) throw new SamePlanError();
  const previous = await repository.findPlanById(uow, subscription.planId);
  if (previous === null) throw new Error("A subscription names a plan that does not exist");

  await repository.saveSubscriptionPlan(uow, plan.planId);
  await uow.audit.append({
    entryType: AUDIT_TYPES.planChanged,
    sourceObjectType: "Subscription",
    sourceObjectId: subscription.subscriptionId,
    previousValue: { planCode: previous.code },
    newValue: { planCode: plan.code },
    metadata: platformAdmin(operator, reason.value),
  });
  await uow.events.record({
    eventType: EVENT_TYPES.planChanged,
    sourceObjectType: "Subscription",
    sourceObjectId: subscription.subscriptionId,
    payload: { companyId: uow.context.companyId, previousPlanCode: previous.code, newPlanCode: plan.code },
  });

  return { companyId: uow.context.companyId, status: company.status, planCode: plan.code };
}
