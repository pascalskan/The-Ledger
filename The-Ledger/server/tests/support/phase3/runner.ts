/**
 * A unit-of-work runner over the registry that holds Operational, for the public functions of 4.9 and for a probe
 * module: what another module's code would be handed. No route is called.
 */
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createExecutionContext, toCompanyId, type ModuleRegistration, type UnitOfWork, type UnitOfWorkRunner } from '../../../platform/testing/index.ts';
import type { Harness } from '../harness.ts';
import { recordingEmail } from '../phase2/email.ts';
import { passwordEngine } from '../phase2/password-engine.ts';
import { apiEnv } from '../test-env.ts';
import type { SeededUser } from '../users.ts';
import { loadOperational, providesArchivedWork, requiresCeoReentry, type OperationalIndex } from './part-1.ts';
import { portFakes } from './ports.ts';

export interface OperationalRunner {
  readonly index: OperationalIndex;
  readonly runner: UnitOfWorkRunner;
  /** Runs `work` for `actor`'s company, in a unit bound to `module`. */
  unit<T>(module: string, actor: SeededUser, work: (uow: UnitOfWork) => Promise<T>): Promise<T>;
}

export async function operationalRunner(h: Harness, extraModules: readonly ModuleRegistration[] = []): Promise<OperationalRunner> {
  const index = await loadOperational();
  const operational = index.createOperationalModule(portFakes());
  const built = await h.buildApp({
    env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }),
    modules: [
      createIdentityModule({ requireArchivedWork: providesArchivedWork(operational), provideCeoReentry: requiresCeoReentry(operational) }),
      tenantModule,
      operational,
      ...extraModules,
    ],
    emailTransport: recordingEmail().transport,
    passwordEngine: passwordEngine(),
  });
  const runner = built.registries!.runner;
  return {
    index,
    runner,
    unit: (module, actor, work) =>
      runner.run(
        module,
        createExecutionContext({ companyId: toCompanyId(actor.companyId), actor: { kind: 'user', userId: actor.userId, role: actor.role } }),
        work,
      ),
  };
}
