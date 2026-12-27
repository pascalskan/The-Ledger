import { createExecutionContext, toCompanyId } from "../context/execution-context";
import type { UnitOfWork } from "../db/unit-of-work";
import type { Registries } from "../registry/build-registries";
import type { TenantStatus, TenantStatusAndVersion, TenantStatusPort } from "../registry/platform-ports";
import type { TenantStatusLookup } from "./tenant-status-cache";

// PA-02, Phase 1 spec section 5.6 (2): one cache miss is one minimal unit on the process's own pool,
// under a system context for that company, with a 2 s statement timeout set in the unit's opening
// statement. It calls the port through the platform-only accessor and closes.

export const TENANT_STATUS_COMPONENT = "platform.tenantStatus";
export const TENANT_STATUS_STATEMENT_TIMEOUT_MS = 2000;

const STATUSES: readonly string[] = ["active", "suspended", "terminated"];

type LookupRegistries = Pick<Registries, "runner" | "platformPorts">;

function readInUnit<T>(
  registries: LookupRegistries,
  companyId: string,
  read: (port: TenantStatusPort, uow: UnitOfWork) => Promise<T>,
): Promise<T> {
  const port = registries.platformPorts.tenantStatus();
  const context = createExecutionContext({
    companyId: toCompanyId(companyId),
    actor: { kind: "system", component: TENANT_STATUS_COMPONENT },
  });
  return registries.runner.run("platform", context, (uow) => read(port, uow), {
    statementTimeoutMs: TENANT_STATUS_STATEMENT_TIMEOUT_MS,
  });
}

export function createTenantStatusLookup(registries: LookupRegistries): TenantStatusLookup {
  return async (companyId) => {
    const status = await readInUnit(registries, companyId, (port, uow) => port.getStatus(uow));
    // Anything but the three statuses or null is a broken port: fail closed, cache nothing.
    if (status !== null && !STATUSES.includes(status)) throw new Error("platform.tenantStatus returned an unknown status");
    return status as TenantStatus | null;
  };
}

/**
 * The API's lookup: status and lifecycle version from one row (Phase 0 §4.11.5). The version is not
 * judged here: the user authority check does that, after the checks that come before it.
 */
export function createTenantStandingLookup(registries: LookupRegistries): TenantStatusLookup<TenantStatusAndVersion | null> {
  return async (companyId) => {
    const standing = await readInUnit(registries, companyId, (port, uow) => port.getStatusAndVersion(uow));
    if (standing !== null && !STATUSES.includes(standing.status)) {
      throw new Error("platform.tenantStatus returned an unknown status");
    }
    return standing;
  };
}
