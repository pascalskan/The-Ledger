/**
 * The test app of the Phase 2 gate (9.1, "Test seams"): the real `identityModule` and `tenantModule`, a recording
 * e-mail transport, the in-process password engine and a clock a test moves.
 */
import type { Express } from 'express';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import type { BuildAppOptions, Harness, TestWorker } from '../harness.ts';
import { apiEnv } from '../test-env.ts';
import { gateClock, type GateClock } from './clock.ts';
import { recordingEmail, type RecordingEmail } from './email.ts';
import { passwordEngine, type GatePasswordEngine } from './password-engine.ts';

export const identityModules = (clock?: GateClock): ModuleRegistration[] => [
  createIdentityModule(clock === undefined ? {} : { clock: clock.now }),
  tenantModule,
];

export interface IdentityApp {
  readonly app: Express;
  readonly email: RecordingEmail;
  readonly engine: GatePasswordEngine;
  readonly clock: GateClock;
}

export interface IdentityAppOptions {
  readonly env?: Record<string, string | undefined>;
  readonly db?: BuildAppOptions['db'];
  readonly email?: RecordingEmail;
  readonly engine?: GatePasswordEngine;
  /** Phase 4's file store; left out, the harness's default. */
  readonly fileStorage?: object;
  readonly clock?: GateClock;
  /** Changes the module list: a wrapped binding, a probe or a fake provider. */
  readonly modules?: (modules: ModuleRegistration[]) => ModuleRegistration[];
}

export async function identityApp(h: Harness, options: IdentityAppOptions = {}): Promise<IdentityApp> {
  const email = options.email ?? recordingEmail();
  const engine = options.engine ?? passwordEngine();
  const clock = options.clock ?? gateClock();
  const built = await h.buildApp({
    env: options.env ?? apiEnv({ TENANT_STATUS_CACHE_MS: '0' }),
    ...(options.db === undefined ? {} : { db: options.db }),
    modules: (options.modules ?? ((m) => m))(identityModules(clock)),
    emailTransport: email.transport,
    passwordEngine: engine,
    ...(options.fileStorage === undefined ? {} : { fileStorage: options.fileStorage }),
  });
  return { app: built.app, email, engine, clock };
}

/** A worker with the two modules' subscribers, sending through the app's transport. */
export const identityWorker = (h: Harness, email: RecordingEmail): Promise<TestWorker> =>
  h.createTestWorker({ modules: identityModules(), emailTransport: email.transport });
