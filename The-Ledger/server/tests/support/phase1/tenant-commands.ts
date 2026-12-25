/** UC-01 … UC-05 and UC-12 called directly, with inputs that would be accepted unless a test says otherwise. */
import type { UnitOfWork } from '../../../platform/testing/index.ts';
import { operator, type openAdmin, type ScriptCommand } from './tenant-db.ts';

export const COMMANDS: readonly ScriptCommand[] = ['provision', 'suspend', 'reactivate', 'terminate', 'change-plan', 'show'];

export interface CommandInput {
  readonly reason?: string;
  readonly planCode?: string;
}

export function callCommand(
  session: Awaited<ReturnType<typeof openAdmin>>,
  command: ScriptCommand,
  uow: UnitOfWork,
  companyId: string,
  { reason = 'gate reason', planCode = 'gate_plan_alt' }: CommandInput = {},
): Promise<unknown> {
  const { admin } = session;
  const base = { reason, operator: operator(command) };
  switch (command) {
    case 'provision':
      return admin.provisionTenant(uow, { name: 'Gate Refused Ltd', planCode: 'standard', defaultCurrency: 'GBP', isDemo: false, operator: base.operator });
    case 'suspend':
      return admin.suspendTenant(uow, base);
    case 'reactivate':
      return admin.reactivateTenant(uow, base);
    case 'terminate':
      return admin.terminateTenant(uow, { ...base, confirmCompanyId: companyId });
    case 'change-plan':
      return admin.changeTenantPlan(uow, { ...base, planCode });
    case 'show':
      return admin.showTenant(uow);
  }
}
