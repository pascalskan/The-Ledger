/**
 * G2-67, G2-95 to G2-97, G2-134: sessions after a suspension or termination, through the real worker. Spec: 4.6, 5.4,
 * 5.7 (UC2-20), 7, 8.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { pollUntil } from '../../support/latch.ts';
import { drainOutbox, putFirst, runUntilIdle } from '../../support/outbox-helpers.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { lifecycle } from '../../support/phase1/tenant-script.ts';
import { expectError, gateApp, refreshCookie, start, type Gate } from '../../support/phase2/http.ts';
import { identityWorker } from '../../support/phase2/identity-app.ts';
import { LOCK_SESSION } from '../../support/phase2/races.ts';
import { entriesOf, eventsOfType, liveSessions, newUser, sessionsOf } from '../../support/phase2/seed.ts';
import { aCeo, deliver } from '../../support/phase2/users-api.ts';
import { apiEnv } from '../../support/test-env.ts';
import { signInAs } from '../../support/users.ts';

describe('tenant events', () => {
  let h: Harness;
  let gate: Gate;
  let worker: TestWorker;

  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
    gate = await gateApp(h);
    worker = await identityWorker(h, gate.email);
  });
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await drainOutbox(h);
  });

  /** A company with a PM and a worker signed in, the PM twice. */
  const signedIn = async () => {
    const pm = await newUser(h, 'pm');
    const other = await newUser(h, 'worker', { companyId: pm.companyId });
    const sessions = [await signInAs(h, pm), await signInAs(h, pm), await signInAs(h, other)];
    return { companyId: pm.companyId, pm, other, sessions };
  };
  const reasons = async (userId: string) => (await sessionsOf(h, userId)).map((s) => s.revoke_reason);

  it.each([['suspend', 'tenant_suspended'], ['terminate', 'tenant_terminated']] as const)(
    'G2-95: after %s every live session of the company is revoked, with one entry and one event; another company keeps its own',
    async (command, reason) => {
      const mine = await signedIn();
      const theirs = await signedIn();
      await lifecycle(command, mine.companyId);
      await deliver(h, worker, mine.companyId);

      expect(await reasons(mine.pm.userId)).toEqual([reason, reason]);
      expect(await reasons(mine.other.userId)).toEqual([reason]);
      expect(await liveSessions(h, theirs.pm.userId)).toHaveLength(2);
      const entries = await entriesOf(h, mine.companyId, 'tenant_sessions_revoked');
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ actor_role: 'system', source_object_id: mine.companyId, metadata: { count: 3, lifecycleVersion: expect.any(Number) } });
      const events = await eventsOfType(h, mine.companyId, 'SessionRevoked');
      expect(events.map((e) => [e.source_object_type, e.source_object_id, e.payload])).toEqual([
        ['Company', mine.companyId, { userId: null, sessionId: null, reason, count: 3 }],
      ]);
    },
  );

  it('G2-96: delivered twice, and with no live session, nothing more is written', async () => {
    const mine = await signedIn();
    const empty = await newUser(h, 'pm');
    await lifecycle('suspend', mine.companyId);
    await lifecycle('suspend', empty.companyId);
    await deliver(h, worker, mine.companyId);
    await deliver(h, worker, empty.companyId);
    const read = async () => [
      await entriesOf(h, mine.companyId, 'tenant_sessions_revoked'), await entriesOf(h, empty.companyId, 'tenant_sessions_revoked'),
      await eventsOfType(h, mine.companyId, 'SessionRevoked'), await eventsOfType(h, empty.companyId, 'SessionRevoked'),
    ];
    const before = await read();
    expect(before.map((rows) => rows.length)).toEqual([1, 0, 1, 0]);

    await h.ownerQuery(
      `UPDATE intelligence.event_outbox SET status = 'pending', delivered_at = NULL, delivered_subscribers = '{}', next_attempt_at = now()
        WHERE company_id = $1 AND event_type = 'TenantSuspended'`,
      [mine.companyId],
    );
    await deliver(h, worker, mine.companyId);
    expect(await read()).toEqual(before);
  });

  it('G2-97: a TenantSuspended delivered after reactivation ends the older session and leaves the newer', async () => {
    const user = await newUser(h, 'pm');
    const older = await signInAs(h, user);
    await lifecycle('suspend', user.companyId);
    await lifecycle('reactivate', user.companyId);
    const newer = await signInAs(h, user);
    await deliver(h, worker, user.companyId);
    expect(await liveSessions(h, user.userId)).toEqual([newer.sessionId]);
    expect((await sessionsOf(h, user.userId)).find((s) => s.session_id === older.sessionId)!.revoke_reason).toBe('tenant_suspended');
  });

  // Not a row of 9: a worker of an earlier build, with the tenant module only, on a database Identity has written to.
  it('a worker with only the tenant module delivers Identity\'s events and logs no error', async () => {
    const actor = await aCeo(h);
    const email = `only.tenant.${randomUUID()}@gate.example.invalid`;
    expect((await gate.post('/users', { displayName: 'Gate Only Tenant', email, role: 'worker' }, { token: actor.token })).status).toBe(201);
    const identityEvents = async () =>
      (await h.ownerQuery<{ event_id: string; status: string; last_error: string | null }>(
        `SELECT event_id, status, last_error FROM intelligence.event_outbox WHERE company_id = $1 AND source_module = 'identity'`,
        [actor.companyId],
      )).rows;
    const before = await identityEvents();
    expect(before.length).toBeGreaterThanOrEqual(2);
    h.logs.clear();
    const only = await h.createTestWorker({ modules: [tenantModule] });
    try {
      await runUntilIdle([only], h, before.map((e) => e.event_id));
    } finally {
      await only.stop();
    }
    const after = await identityEvents();
    expect(after.map((e) => [e.status, e.last_error])).toEqual(before.map(() => ['delivered', null]));
    expect(h.logs.atLevel('ERROR')).toEqual([]);
  });

  it('G2-67: with the subscriber held, old access tokens are refused after the cache lifetime and old refresh tokens at once', async () => {
    const cached = await gateApp(h, { env: apiEnv({ TENANT_STATUS_CACHE_MS: '1000' }) });
    const user = await newUser(h, 'pm');
    const old = await signInAs(h, user);
    expect((await cached.me(old.accessToken)).status).toBe(200);
    await lifecycle('suspend', user.companyId);
    await lifecycle('reactivate', user.companyId);

    expectError(await cached.refresh(old.refreshToken), 'UNAUTHENTICATED', 'Your session has ended. Sign in again.');
    await pollUntil(async () => (await cached.me(old.accessToken)).status === 401, { label: 'the cached status to expire' });
    const renewed = await cached.signIn(user);
    expect((await cached.me(renewed.accessToken)).status).toBe(200);
  });

  it.each(['the subscriber first', 'the refresh first'])('G2-134: refresh and the tenant subscriber, %s: no token is usable afterwards', async (order) => {
    const user = await newUser(h, 'pm');
    const session = await signInAs(h, user);
    // In the second order the refresh is sent while the company is active and is suspended while it waits on its session:
    // it reads the tenant only after its locks, so it must see the suspension.
    if (order === 'the subscriber first') await lifecycle('suspend', user.companyId);
    const lock = await holdRowLock(h, LOCK_SESSION, [session.sessionId]);
    let run: Promise<unknown> | undefined;
    let refreshed: ReturnType<typeof start> | undefined;
    try {
      if (order === 'the subscriber first') {
        await putFirst(h, { companyId: user.companyId });
        run = worker.worker.runOnce();
        await waitForLockWaiters(h, 1);
        refreshed = start(gate.refresh(session.refreshToken));
        await waitForLockWaiters(h, 2);
      } else {
        refreshed = start(gate.refresh(session.refreshToken));
        await waitForLockWaiters(h, 1);
        await lifecycle('suspend', user.companyId);
        await putFirst(h, { companyId: user.companyId });
        run = worker.worker.runOnce();
        await waitForLockWaiters(h, 2);
      }
    } finally {
      await lock.release();
    }
    const answer = await refreshed!;
    await run;
    await deliver(h, worker, user.companyId);

    // the company was suspended before the refresh read it under its lock: nothing was rotated
    expect([401, 403]).toContain(answer.status);
    expect(refreshCookie(answer)?.value || undefined).toBeUndefined();
    expect(await liveSessions(h, user.userId)).toEqual([]);
    await lifecycle('reactivate', user.companyId);
    expect((await gate.refresh(session.refreshToken)).status).not.toBe(200);
  });
});
