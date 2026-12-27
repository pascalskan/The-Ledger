/**
 * G2-130 to G2-133, G2-135, G2-136, G2-138, G2-141 to G2-143: the races of the routes. Spec: 5.4, 9.11.
 * An order is forced with an owner-held row lock: a request is seen waiting before the next is started, and a row
 * lock is granted in the order it was asked for. Then 20 seeded interleavings.
 */
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { holdRowLock, seededRuns, waitForLockWaiters } from '../../support/phase1/race.ts';
import { expectError, gateApp, sessionOf, start, type Gate } from '../../support/phase2/http.ts';
import {
  challengesOf, holdThenCommit, liveSessions, LOCK_USER, newUser, rotatedAgo, seedChallenge, seedLinkToken,
} from '../../support/phase2/seed.ts';
import { LOCK_SESSION, queued, type Act } from '../../support/phase2/races.ts';
import { aCeo, type Ceo } from '../../support/phase2/users-api.ts';
import { FIXTURE_PASSWORD, signInAs, type SeededUser, type SignedIn } from '../../support/users.ts';

describe('races', () => {
  let h: Harness;
  let gate: Gate;

  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
    gate = await gateApp(h);
  });
  afterAll(async () => {
    await h?.close();
  });

  const P = FIXTURE_PASSWORD;

  /** No request answered 500, which is what a deadlock (40P01) would be. */
  const noDeadlock = (...answers: Response[]) => expect(answers.filter((r) => r.status >= 500)).toEqual([]);

  const usable = async (cookie: string) => (await gate.refresh(cookie)).status === 200;

  interface Setup {
    readonly user: SeededUser;
    readonly session: SignedIn;
    readonly revoke: Act;
    /** What holds after both, whatever the order. */
    readonly after: () => Promise<void>;
  }
  const base = async (role: 'pm' = 'pm') => {
    const actor = await aCeo(h);
    const user = await newUser(h, role, { companyId: actor.user.companyId });
    return { actor, user, session: await signInAs(h, user) };
  };
  const REVOCATIONS: Array<[string, string, () => Promise<Setup>]> = [
    ['G2-130', 'revoke-all', async () => {
      const { user, session } = await base();
      return { user, session, revoke: () => gate.post('/sessions/revoke-all', undefined, { token: session.accessToken }), after: async () => undefined };
    }],
    ['G2-131', 'a deactivation', async () => {
      const { actor, user, session } = await base();
      return {
        user, session,
        revoke: () => gate.post(`/users/${user.userId}/deactivate`, undefined, { token: actor.token }),
        after: async () => expect((await h.ownerQuery('SELECT status FROM identity.users WHERE user_id = $1', [user.userId])).rows).toEqual([{ status: 'deactivated' }]),
      };
    }],
    ['G2-132', 'a password reset', async () => {
      const { user, session } = await base();
      const token = await seedLinkToken(h, user, { purpose: 'reset' });
      return {
        user, session,
        revoke: () => gate.post('/password-reset/confirm', { token, password: 'another fixture password' }),
        after: async () => void (await gate.challenge(user, 'another fixture password')),
      };
    }],
    ['G2-133', 'a role change', async () => {
      const { actor, user, session } = await base();
      const proof = { role: 'worker', currentPassword: P, code: gate.code() };
      gate.clock.advanceSteps();
      return {
        user, session,
        revoke: () => gate.post(`/users/${user.userId}/role`, proof, { token: actor.token }),
        after: async () => expect((await gate.login(user.email)).body.data.next).toBe('email_code'),
      };
    }],
  ];

  const settled = async (setup: Setup, refresh: Response, revoke: Response) => {
    noDeadlock(refresh, revoke);
    expect(revoke.status).toBeLessThan(300);
    expect(await liveSessions(h, setup.user.userId)).toEqual([]);
    // the successor first: replaying the rotated cookie could itself end a session that had survived
    if (refresh.status === 200) expect(await usable(sessionOf(refresh).cookie)).toBe(false);
    else expectError(refresh, 'UNAUTHENTICATED');
    expect(await usable(setup.session.refreshToken)).toBe(false);
    await setup.after();
  };

  it.each(REVOCATIONS)('%s: refresh first, then %s', async (_id, _name, make) => {
    const setup = await make();
    const [refresh, revoke] = await queued(h, LOCK_USER, setup.user.userId, () => gate.refresh(setup.session.refreshToken), setup.revoke);
    // the refresh committed first, so there is a successor whose death the next lines prove
    expect(refresh.status).toBe(200);
    await settled(setup, refresh, revoke);
  });

  it.each(REVOCATIONS)('%s: %s first, then refresh', async (_id, _name, make) => {
    const setup = await make();
    const [revoke, refresh] = await queued(h, LOCK_USER, setup.user.userId, setup.revoke, () => gate.refresh(setup.session.refreshToken));
    await settled(setup, refresh, revoke);
  });

  it.each(REVOCATIONS)('%s: refresh and %s, 20 interleavings', async (id, _name, make) => {
    await seededRuns(id, 20, async (prng) => {
      const setup = await make();
      const refreshFirst = prng.next() < 0.5;
      const refresh = () => start(gate.refresh(setup.session.refreshToken));
      const revoke = () => start(setup.revoke() as never);
      const sent = refreshFirst ? [refresh(), revoke()] : [revoke(), refresh()];
      const [a, b] = await Promise.all(sent);
      await settled(setup, refreshFirst ? a! : b!, refreshFirst ? b! : a!);
    });
  }, 120_000);

  it('G2-135: the hash replaced while a right sign-in waits on the user: 401, no session and no challenge', async () => {
    const ceo = await newUser(h, 'ceo');
    const lock = await holdThenCommit(h, LOCK_USER, [ceo.userId]);
    let answer;
    try {
      answer = start(gate.login(ceo.email));
      await waitForLockWaiters(h, 1);
      await lock.commit([
        "UPDATE identity.credentials SET password_hash = '$2b$12$' || repeat('a', 53), password_set_at = clock_timestamp() WHERE user_id = $1",
        [ceo.userId],
      ]);
    } finally {
      await lock.release();
    }
    expectError(await answer, 'INVALID_CREDENTIALS');
    expect(await challengesOf(h, ceo.userId)).toEqual([]);
    expect(await liveSessions(h, ceo.userId)).toEqual([]);
  });

  it.each(REVOCATIONS.filter(([id]) => id !== 'G2-133'))('G2-135 (%s): a challenge made before %s makes no session, and the second step first is revoked', async (id, _name, make) => {
    const before = await make();
    const early = await seedChallenge(h, before.user);
    expect((await before.revoke()).status).toBeLessThan(300);
    expectError(await gate.post('/login/code', { challenge: early.token, code: gate.code() }), 'INVALID_CHALLENGE');
    expect(await liveSessions(h, before.user.userId)).toEqual([]);
    if (id !== 'G2-130') expectError(await gate.login(before.user.email), 'INVALID_CREDENTIALS');

    const race = await make();
    const challenge = await seedChallenge(h, race.user);
    const [step, revoke] = await queued(
      h, LOCK_USER, race.user.userId, () => gate.post('/login/code', { challenge: challenge.token, code: gate.code() }), race.revoke,
    );
    noDeadlock(step, revoke);
    expect([step.status, revoke.status < 300]).toEqual([200, true]);
    expect(await liveSessions(h, race.user.userId)).toEqual([]);
    gate.clock.advanceSteps();

    const late = await make();
    const waiting = await seedChallenge(h, late.user);
    const [revoked, refused] = await queued(
      h, LOCK_USER, late.user.userId, late.revoke, () => gate.post('/login/code', { challenge: waiting.token, code: gate.code() }),
    );
    expect(revoked.status).toBeLessThan(300);
    expectError(refused, 'INVALID_CHALLENGE');
    expect(await liveSessions(h, late.user.userId)).toEqual([]);
    gate.clock.advanceSteps();
  });

  it('G2-135: the account archived while a right sign-in waits on the user: 401, no session and no challenge', async () => {
    const pm = await newUser(h, 'pm');
    const lock = await holdThenCommit(h, LOCK_USER, [pm.userId]);
    let answer;
    try {
      answer = start(gate.login(pm.email));
      await waitForLockWaiters(h, 1);
      // as the owner: the route would also remove the password, and hide a status that is not read again
      await lock.commit(["UPDATE identity.users SET status = 'deactivated', deactivated_at = clock_timestamp() WHERE user_id = $1", [pm.userId]]);
    } finally {
      await lock.release();
    }
    expectError(await answer, 'INVALID_CREDENTIALS');
    expect(await challengesOf(h, pm.userId)).toEqual([]);
    expect(await liveSessions(h, pm.userId)).toEqual([]);
  });

  it.each(['the lower id first', 'the higher id first'])('G2-136: two CEOs revoke each other at the same moment, %s: both succeed', async (order) => {
    const one = await aCeo(h);
    const two = await aCeo(h, one.companyId);
    const [low, high] = [one, two].sort((a, b) => a.user.userId.localeCompare(b.user.userId));
    const revoke = (actor: Ceo, target: Ceo) => () => gate.post(`/users/${target.user.userId}/sessions/revoke`, undefined, { token: actor.token });
    const byLow = revoke(low!, high!);
    const byHigh = revoke(high!, low!);
    const answers = await queued(h, LOCK_USER, low!.user.userId, ...(order === 'the lower id first' ? [byLow, byHigh] : [byHigh, byLow]) as [Act, Act]);
    expect(answers.map((r) => r.status)).toEqual([204, 204]);
    expect([await liveSessions(h, low!.user.userId), await liveSessions(h, high!.user.userId)]).toEqual([[], []]);
  });

  it('G2-138: two self-actions of one CEO at once, both past authentication, both succeed', async () => {
    const ceo = await aCeo(h);
    const answers = await queued(
      h, LOCK_USER, ceo.user.userId,
      () => gate.post('/sessions/revoke-all', undefined, { token: ceo.token }),
      () => gate.post(`/users/${ceo.user.userId}/sessions/revoke`, undefined, { token: ceo.token }),
    );
    expect(answers.map((r) => r.status)).toEqual([204, 204]);
    expect(await liveSessions(h, ceo.user.userId)).toEqual([]);
  });

  it.each([
    ['the refresh first', 'the current cookie'],
    ['the refresh first', 'the old cookie'],
    ['the sign-out first', 'the current cookie'],
    ['the sign-out first', 'the old cookie'],
  ])('G2-141: refresh and sign-out, %s, sign-out sending %s: the session ends revoked and no token works', async (order, which) => {
    const pm = await newUser(h, 'pm');
    const session = await rotatedAgo(h, pm, 60);
    const refresh: Act = () => gate.refresh(session.refreshToken);
    const logout: Act = () => gate.post('/refresh/logout', undefined, { cookie: which === 'the old cookie' ? session.old : session.refreshToken });
    const [a, b] = await queued(h, LOCK_SESSION, session.sessionId, ...(order === 'the refresh first' ? [refresh, logout] : [logout, refresh]) as [Act, Act]);
    const [refreshed, out] = order === 'the refresh first' ? [a, b] : [b, a];
    noDeadlock(refreshed, out);
    expect(out.status).toBe(204);
    expect(await liveSessions(h, pm.userId)).toEqual([]);
    if (refreshed.status === 200) expect(await usable(sessionOf(refreshed).cookie)).toBe(false);
    else expectError(refreshed, 'UNAUTHENTICATED');
  });

  it('G2-142: a role change that commits first decides the password step, and ends an earlier challenge', async () => {
    const pm = await newUser(h, 'pm');
    const early = await seedChallenge(h, pm);
    const lock = await holdThenCommit(h, LOCK_USER, [pm.userId]);
    let answer;
    try {
      answer = start(gate.login(pm.email));
      await waitForLockWaiters(h, 1);
      await lock.commit(["UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1", [pm.userId]]);
    } finally {
      await lock.release();
    }
    expect((await answer).body.data.next).toBe('email_code');
    expectError(await gate.post('/login/code', { challenge: early.token, code: gate.code() }), 'INVALID_CHALLENGE');
  });

  it.each(['the role change first', 'the second step first'])('G2-142: the second step against a role change, %s, both held', async (order) => {
    const actor = await aCeo(h);
    const pm = await newUser(h, 'pm', { companyId: actor.companyId });
    const early = await seedChallenge(h, pm);
    const step: Act = () => gate.post('/login/code', { challenge: early.token, code: gate.code() });
    const change: Act = () => gate.post(`/users/${pm.userId}/role`, { role: 'worker', currentPassword: P, code: gate.code() }, { token: actor.token });
    const [a, b] = await queued(h, LOCK_USER, pm.userId, ...(order === 'the role change first' ? [change, step] : [step, change]) as [Act, Act]);
    const [stepped, changed] = order === 'the role change first' ? [b, a] : [a, b];
    expect(changed.status).toBe(200);
    if (order === 'the role change first') expectError(stepped, 'INVALID_CHALLENGE');
    else expect(stepped.status).toBe(200);
    expect(await liveSessions(h, pm.userId)).toEqual([]);
    gate.clock.advanceSteps();
  });

  it("G2-143: a user's own refreshes cannot hold off their deactivation", async () => {
    const actor = await aCeo(h);
    const pm = await newUser(h, 'pm', { companyId: actor.user.companyId });
    const a = await signInAs(h, pm);
    const b = await signInAs(h, pm);
    const lock = await holdRowLock(h, LOCK_SESSION, [a.sessionId]);
    const sent: Array<Promise<Response>> = [];
    try {
      sent.push(start(gate.refresh(a.refreshToken)));
      await waitForLockWaiters(h, 1);
      sent.push(start(gate.post(`/users/${pm.userId}/deactivate`, undefined, { token: actor.token })));
      await waitForLockWaiters(h, 2);
      sent.push(start(gate.refresh(b.refreshToken)));
      await waitForLockWaiters(h, 3);
    } finally {
      await lock.release();
    }
    const [first, deactivate, second] = await Promise.all(sent);
    expect([first!.status, deactivate!.status, second!.status]).toEqual([200, 200, 401]);
  });
});
