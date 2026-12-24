import { createExecutionContext, toCompanyId } from "../context/execution-context";
import type { Registries } from "../registry/build-registries";
import type { TenantStatus } from "../registry/platform-ports";
import type { TenantStatusLookup } from "./tenant-status-cache";

// PA-02, Phase 1 spec section 5.6 (2): one cache miss is one minimal unit on the process's own pool,
// under a system context for that company, with a 2 s statement timeout set in the unit's opening
// statement. It calls the port through the platform-only accessor and closes.

export const TENANT_STATUS_COMPONENT = "platform.tenantStatus";
export const TENANT_STATUS_STATEMENT_TIMEOUT_MS = 2000;

const STATUSES: readonly string[] = ["active", "suspended", "terminated"];

export function createTenantStatusLookup(registries: Pick<Registries, "runner" | "platformPorts">): TenantStatusLookup {
  return async (companyId) => {
    const port = registries.platformPorts.tenantStatus();
    // Unbound: the start-up refusal (A4c) makes this unreachable; fail closed all the same.
    if (port === undefined) throw new Error("No module provides platform.tenantStatus");
    const context = createExecutionContext({
      companyId: toCompanyId(companyId),
      actor: { kind: "system", component: TENANT_STATUS_COMPONENT },
    });
    const status = await registries.runner.run("platform", context, (uow) => port.getStatus(uow), {
      statementTimeoutMs: TENANT_STATUS_STATEMENT_TIMEOUT_MS,
    });
    // Anything but the three statuses or null is a broken port: fail closed, cache nothing.
    if (status !== null && !STATUSES.includes(status)) throw new Error("platform.tenantStatus returned an unknown status");
    return status as TenantStatus | null;
  };
}
