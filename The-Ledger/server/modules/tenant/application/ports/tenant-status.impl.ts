import type { TenantStatusPort, UnitOfWork } from "../../../../platform";
import type { TenantRepository } from "../../domain/tenant-repository";

// UC-08 ResolveTenantStatus (Phase 1 spec §5.3, §5.6), behind the platform's token check. One read
// of the company in the unit's context: no lock, no audit entry, no event. A failed read rejects,
// so it can never pass for a status.

export function createTenantStatus(repository: TenantRepository<UnitOfWork>): TenantStatusPort {
  return {
    getStatus: (uow) => repository.readStatus(uow),
    getStatusAndVersion: (uow) => repository.readStatusAndVersion(uow),
  };
}
