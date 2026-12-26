/**
 * A test-side binding of `platform.tenantStatus` that really reads `tenant.companies`, so a revoke or a lock on that
 * table bites. For tests of PLATFORM behaviour that run before the tenant module exists (G1-77). The other G1 tests
 * use the real `tenantModule`, and G1-77 should be run with it too once it is there.
 */
import { sql } from 'drizzle-orm';
import { bind, tenantStatusPort, type ModuleRegistration, type TenantStatus } from '../../../platform/index.ts';

export const statusBinding: ModuleRegistration = Object.freeze({
  name: 'gate_status',
  providesPorts: [
    bind(tenantStatusPort, () => ({
      async getStatus(uow) {
        const found = await uow.tx.execute(sql`SELECT status FROM tenant.companies WHERE company_id = ${uow.context.companyId}`);
        return ((found.rows[0] as { status?: TenantStatus } | undefined)?.status ?? null) as TenantStatus | null;
      },
      async getStatusAndVersion(uow) {
        const found = await uow.tx.execute(
          sql`SELECT status, lifecycle_version FROM tenant.companies WHERE company_id = ${uow.context.companyId}`,
        );
        const row = found.rows[0] as { status: TenantStatus; lifecycle_version: number } | undefined;
        return row === undefined ? null : { status: row.status, lifecycleVersion: Number(row.lifecycle_version) };
      },
    })),
  ],
});
