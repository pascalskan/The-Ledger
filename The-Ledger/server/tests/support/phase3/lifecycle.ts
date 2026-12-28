/**
 * Archiving and returning a person through Identity's own routes (9.1: a reactivated account is `invited` until a new
 * password is set, and the old session is gone).
 */
import { expect } from 'vitest';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import type { Harness, TestWorker } from '../harness.ts';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { base32Decode } from '../phase2/totp.ts';
import { again, deliver } from '../phase2/users-api.ts';
import type { SeededUser } from '../users.ts';
import { call, expectStatus } from './api.ts';
import type { Gate32 } from './api-2.ts';
import { loadOperational, providesArchivedWork, requiresCeoReentry } from './part-1.ts';
import { portFakes } from './ports.ts';

export const NEW_PASSWORD = 'a password chosen after the return';

export interface Lifecycle {
  /** `proof` is the actor's own password and code, which archiving a CEO asks for. */
  archive(userId: string, proof?: object): Promise<void>;
  reactivate(userId: string, role: 'worker' | 'pm'): Promise<void>;
  /** Sets the password from the e-mailed link (and an authenticator for a PM) and signs in: the new access token. */
  comeBack(user: SeededUser, role: 'worker' | 'pm'): Promise<string>;
  runOutbox(): Promise<void>;
}

/** `modules`: the worker's, for a later phase whose subscribers must run too. */
export function lifecycle(
  h: Harness, g: Gate32, companyId: string, ceoToken: string, modules?: () => Promise<ModuleRegistration[]>,
): Lifecycle {
  let outbox: Promise<TestWorker> | undefined;
  // With the Operational module, so that a subscriber of its own would run.
  const build = async (): Promise<TestWorker> => {
    if (modules !== undefined) return h.createTestWorker({ modules: await modules(), emailTransport: g.email.transport });
    const module = (await loadOperational()).createOperationalModule(portFakes());
    return h.createTestWorker({
      modules: [
        createIdentityModule({ requireArchivedWork: providesArchivedWork(module), provideCeoReentry: requiresCeoReentry(module), clock: g.clock.now }),
        tenantModule,
        module,
      ],
      emailTransport: g.email.transport,
    });
  };
  const runOutbox = async (): Promise<void> =>
    deliver(h, await (outbox ??= build()), companyId).catch(async (error) => {
      const left = await h.ownerQuery(`SELECT * FROM intelligence.event_outbox WHERE company_id = $1 AND status <> 'delivered'`, [companyId]);
      throw new Error(`${String(error)}: ${JSON.stringify(left.rows).slice(0, 1500)}`);
    });
  return {
    runOutbox,
    async archive(userId, proof) {
      expectStatus(await call(g, 'post', `/auth/users/${userId}/deactivate`, ceoToken, proof), 200, 'deactivate');
    },
    async reactivate(userId, role) {
      // One link to an address in five minutes by the database's clock (Phase 2 §5.6): as if they had passed.
      await h.ownerQuery(`DELETE FROM identity.sign_in_attempts WHERE purpose = 'invitation'`);
      g.clock.advanceSteps();
      const res = await call(g, 'post', `/auth/users/${userId}/reactivate`, ceoToken, { role, ...again(g) });
      expect(res.status, `reactivate ${JSON.stringify(res.body.error)}`).toBe(200);
      g.clock.advanceSteps();
    },
    async comeBack(user, role) {
      await runOutbox();
      const set = await g.post('/password-reset/confirm', { token: g.email.linkToken(user.email), password: NEW_PASSWORD });
      // A role with a second factor to set up gets a token for it; a worker gets no body.
      expect([set.status, set.body.error]).toEqual([role === 'pm' ? 200 : 204, undefined]);
      let secret: Buffer | undefined;
      if (role === 'pm') {
        const setupToken = set.body.data.setupToken as string;
        const begun = await g.post('/two-factor/setup', { setupToken, password: NEW_PASSWORD });
        expect(begun.status).toBe(200);
        secret = base32Decode(begun.body.data.secret as string);
        const done = await g.post('/two-factor/setup/confirm', { setupToken, password: NEW_PASSWORD, code: g.code(secret) });
        expect(done.status).toBe(200);
        g.clock.advanceSteps();
      }
      const session = await g.signIn({ ...user, role }, NEW_PASSWORD, secret);
      g.clock.advanceSteps();
      return session.accessToken;
    },
  };
}
