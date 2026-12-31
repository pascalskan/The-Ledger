import type { Logger, UnitOfWork } from "../../../platform";
import type { CompanyStatus } from "../domain/company-status";
import { TenantNotActiveError, TenantNotFoundError } from "../domain/errors";
import type { CompanyContact, PlanInfo, TenantInfo } from "../domain/tenant-info";
import type { TenantRepository } from "../domain/tenant-repository";
import { requirePlatformAdministrator } from "./authority";

// UC-09 to UC-12 (Phase 1 spec §4.5, §5.3). Reads only: no lock, no audit entry, no event. The
// company is always the one in the unit's context, so none takes a company as input.

export interface TenantSummary {
  readonly companyId: string;
  readonly status: CompanyStatus;
  readonly isDemo: boolean;
  readonly planCode: string;
  readonly statusChangedAt: Date;
  readonly terminatedAt: Date | null;
  readonly lifecycleVersion: number;
}

interface QueryDependencies {
  readonly repository: TenantRepository<UnitOfWork>;
}

// Keyed by the unit's transaction: one per unit, shared by every module's view of that unit and
// by no other unit. The context would not do, as one context can run several units.
const memo = new WeakMap<UnitOfWork["tx"], Promise<TenantInfo>>();

/** Every caller of one unit gets the same object, so none may change it. */
function frozen(info: TenantInfo): TenantInfo {
  Object.freeze(info.plan.featureFlags);
  Object.freeze(info.plan.limits);
  Object.freeze(info.plan);
  Object.freeze(info.configuration);
  return Object.freeze(info);
}

async function readInfo({ repository }: QueryDependencies, uow: UnitOfWork): Promise<TenantInfo> {
  const info = await repository.readTenantInfo(uow);
  if (info === null) throw new TenantNotFoundError();
  return frozen(info);
}

export async function getTenantContext(dependencies: QueryDependencies, uow: UnitOfWork): Promise<TenantInfo> {
  const key = uow.tx;
  // A remembered answer would otherwise outlive its unit. This sends nothing: every member of a
  // closed unit's transaction refuses to be called, and no other check is offered.
  key.select();
  let info = memo.get(key);
  if (info === undefined) {
    info = readInfo(dependencies, uow);
    memo.set(key, info);
    // A failed read is not an answer: the next call reads again.
    info.catch(() => memo.delete(key));
  }
  return info;
}

export async function getPlan(dependencies: QueryDependencies, uow: UnitOfWork): Promise<PlanInfo> {
  return (await getTenantContext(dependencies, uow)).plan;
}

export async function getCompanyContact({ repository }: QueryDependencies, uow: UnitOfWork): Promise<CompanyContact> {
  const contact = await repository.readContact(uow);
  if (contact === null) throw new TenantNotFoundError();
  return contact;
}

/** Reads the status afresh every time. */
export async function assertTenantActive({ repository }: QueryDependencies, uow: UnitOfWork): Promise<void> {
  const status = await repository.readStatus(uow);
  if (status === null) throw new TenantNotFoundError();
  if (status !== "active") throw new TenantNotActiveError(status);
}

/** For the platform administrator. No name and no configuration detail. */
export async function showTenant(
  { logger, repository }: QueryDependencies & { readonly logger: Logger },
  uow: UnitOfWork,
): Promise<TenantSummary> {
  requirePlatformAdministrator(uow.context, "show", logger);
  const found = await repository.readSummary(uow);
  if (found === null) throw new TenantNotFoundError();
  const { company, planCode } = found;
  return {
    companyId: company.companyId,
    status: company.status,
    isDemo: company.isDemo,
    planCode,
    statusChangedAt: company.statusChangedAt,
    terminatedAt: company.terminatedAt,
    lifecycleVersion: company.lifecycleVersion,
  };
}
