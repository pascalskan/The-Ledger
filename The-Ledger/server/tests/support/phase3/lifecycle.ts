/**
 * Archiving and returning a person through Identity's own routes (9.1: a reactivated account is `invited` until a new
 * password is set, and the old session is gone).
 */
import { expect } from 'vitest';
import type { Harness, TestWorker } from '../harness.ts';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { base32Decode } from '../phase2/totp.ts';
import { again, deliver } from '../phase2/users-api.ts';
import type { SeededUser } from '../users.ts';
import { call, expectStatus } from './api.ts';
import type { Gate32 } from './api-2.ts';
import { loadOperational, providesArchivedWork } from './part-1.ts';

export const NEW_PASSWORD = 'a password chosen after the return';

export interface Lifecycle {
  archive(userId: string): Promise<void>;
  reactivate(userId: string, role: 'worker' | 'pm'): Promise<void>;
  /** Sets the password from the e-mailed link (and an authenticator for a PM) and signs in: the new access token. */
  comeBack(user: SeededUser, role: 'worker' | 'pm'): Promise<string>;
  runOutbox(): Promise<void>;
}

export function lifecycle(h: Harness, g: Gate32, companyId: string, ceoToken: string): Lifecycle {
  let outbox: Promise<TestWorker> | undefined;
  // With the Operational module, so that a subscriber of its own would run.
  const build = async (): Promise<TestWorker> => {
    const module = (await loadOperational()).createOperationalModule();
    return h.createTestWorker({
      modules: [createIdentityModule({ requireArchivedWork: providesArchivedWork(module) }), tenantModule, module],
      emailTransport: g.email.transport,
    });
  };
  const runOutbox = async (): Promise<void> => deliver(h, await (outbox ??= build()), companyId);
  return {
    runOutbox,
    async archive(userId) {
      expectStatus(await call(g, 'post', `/users/${userId}/deactivate`, ceoToken), 200, 'deactivate');
    },
    async reactivate(userId, role) {
      g.clock.advanceSteps();
      expectStatus(await call(g, 'post', `/users/${userId}/reactivate`, ceoToken, { role, ...again(g) }), 200, 'reactivate');
      g.clock.advanceSteps();
    },
    async comeBack(user, role) {
      await runOutbox();
      const set = await g.post('/password-reset/confirm', { token: g.email.linkToken(user.email), password: NEW_PASSWORD });
      expect([set.status, set.body.error]).toEqual([200, undefined]);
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
