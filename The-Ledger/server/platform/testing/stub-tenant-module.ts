import type { Registries } from "../registry/build-registries";
import { tenantStatusPort, type TenantStatus } from "../registry/platform-ports";
import { bind } from "../registry/ports";
import type { ModuleRegistration } from "../registry/types";

/**
 * Tests only: the binding of `platform.tenantStatus` that full mode requires, for the platform's own
 * tests that have no tenant module. Answers "active" unless the test says otherwise.
 */
export function stubTenantModule(
  getStatus: () => Promise<TenantStatus | null> = async () => "active",
): ModuleRegistration {
  return { name: "tenant_stub", providesPorts: [bind(tenantStatusPort, () => ({ getStatus }))] };
}

/**
 * Tests only, for apps whose pool is a fake: the same registries, with a status check that says
 * "active" without opening a unit of work.
 */
export function withoutStatusLookup(registries: Registries): Registries {
  return {
    ...registries,
    runner: { ...registries.runner, run: (_module, context, work) => work({ context } as never) },
    platformPorts: { tenantStatus: () => ({ getStatus: async () => "active" }), userAuthority: () => undefined },
  };
}
