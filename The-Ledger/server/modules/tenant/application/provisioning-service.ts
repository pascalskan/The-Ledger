import type { Logger, UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { INITIAL_COMPANY_STATUS, type CompanyStatus } from "../domain/company-status";
import {
  CompanyAlreadyExistsError,
  InvalidValueError,
  PlanNotAssignableError,
  PlanNotFoundError,
  SecondCompanyNotAllowedError,
} from "../domain/errors";
import type { TenantRepository } from "../domain/tenant-repository";
import { CompanyName, CurrencyCode, LegalName, PlanCode } from "../domain/values";
import { requirePlatformAdministrator } from "./authority";
import { platformAdmin, readOperator, type OperatorInput } from "./operator";

// UC-01 ProvisionTenant (Phase 1 spec §5.3, §7.1, §8).

export interface ProvisionValuesInput {
  readonly operator: OperatorInput;
  readonly name: string;
  readonly planCode: string;
  readonly defaultCurrency: string;
}

export interface ProvisionTenantInput extends ProvisionValuesInput {
  readonly isDemo?: boolean;
}

export interface ProvisionTenantResult {
  readonly companyId: string;
  readonly status: CompanyStatus;
  readonly planCode: string;
  readonly isDemo: boolean;
}

/**
 * The flag can never be corrected after provisioning, so a wrong type must not quietly make a real
 * company. Missing means real.
 */
function readDemoFlag(isDemo: unknown = false): boolean {
  if (typeof isDemo !== "boolean") throw new InvalidValueError("isDemo", "type", "Enter true or false.");
  return isDemo;
}

/**
 * The values of UC-01, read in the order of its inputs, so the first bad value is reported.
 * `checkProvisionInput` takes no demo flag.
 */
export function readProvisionValues(input: ProvisionValuesInput, demoFlag?: unknown) {
  const name = new CompanyName(input.name);
  const planCode = new PlanCode(input.planCode);
  const defaultCurrency = new CurrencyCode(input.defaultCurrency);
  const isDemo = readDemoFlag(demoFlag);
  const operator = readOperator(input.operator, "provision");
  // The legal name starts as the company name, which the same rule has just accepted.
  return { name, legalName: new LegalName(name.value), planCode, defaultCurrency, isDemo, operator };
}

interface ProvisioningDependencies {
  readonly logger: Logger;
  readonly repository: TenantRepository<UnitOfWork>;
  /** For tests only, and honoured only against a database whose name ends in `_test`. */
  readonly allowSecondCompany?: boolean;
}

/** One company per instance (D-18). The lock comes first, so two runs at once cannot both count none. */
async function requireNoCompany({ repository, allowSecondCompany }: ProvisioningDependencies, uow: UnitOfWork) {
  if (allowSecondCompany) {
    // Refused on any other database even when it holds no company, so a misplaced setting is found at once.
    if (!(await repository.currentDatabaseName(uow)).endsWith("_test")) throw new SecondCompanyNotAllowedError();
    return;
  }
  await repository.lockInstanceProvisioning(uow);
  if ((await repository.countCompanies(uow)) > 0) throw new CompanyAlreadyExistsError();
}

export async function provisionTenant(
  dependencies: ProvisioningDependencies,
  uow: UnitOfWork,
  input: ProvisionTenantInput,
): Promise<ProvisionTenantResult> {
  const { logger, repository } = dependencies;
  requirePlatformAdministrator(uow.context, "provision", logger);
  const { name, legalName, planCode, defaultCurrency, isDemo, operator } = readProvisionValues(input, input.isDemo);

  await requireNoCompany(dependencies, uow);
  const plan = await repository.findPlanByCode(uow, planCode);
  if (plan === null) throw new PlanNotFoundError();
  if (!plan.isActive) throw new PlanNotAssignableError();

  // In this order: the foreign keys are checked immediately.
  await repository.insertCompany(uow, { name, isDemo });
  await repository.insertConfiguration(uow, { legalName, defaultCurrency });
  await repository.insertSubscription(uow, { planId: plan.planId });

  const { companyId } = uow.context;
  const status = INITIAL_COMPANY_STATUS;
  const lifecycleVersion = 1;
  await uow.audit.append({
    entryType: AUDIT_TYPES.provisioned,
    sourceObjectType: "Company",
    sourceObjectId: companyId,
    newValue: {
      name: name.value,
      status,
      lifecycleVersion,
      isDemo,
      planCode: plan.code,
      defaultCurrency: defaultCurrency.value,
    },
    metadata: platformAdmin(operator),
  });
  // No name and nothing about the operator: the payload is copied into the permanent event log.
  await uow.events.record({
    eventType: EVENT_TYPES.provisioned,
    sourceObjectType: "Company",
    sourceObjectId: companyId,
    payload: { companyId, isDemo, planCode: plan.code, lifecycleVersion },
  });

  return { companyId, status, planCode: plan.code, isDemo };
}
