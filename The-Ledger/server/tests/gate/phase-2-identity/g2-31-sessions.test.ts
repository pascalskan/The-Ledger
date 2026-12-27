/** G2-31, G2-48: the session cap and revoking sessions. Spec: 4.6, 5.5, 7.1, 8, 9.3, 9.4. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { expectCleared, expectError, gateApp, sessionOf, start, type Gate } from '../../support/phase2/http.ts';
import { entriesOf, eventsOfType, liveSessions, LOCK_USER, newUser, seedChallenge, sessionsOf, writesNothing } from '../../support/phase2/seed.ts';
import { signInAs, type SeededUser, type SignedIn } from '../../support/users.ts';

describe('sessions', () => {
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

  /** `count` live sessions, the first the oldest. */
  const sessions = async (user: SeededUser, count: number): Promise<SignedIn[]> => {
    const made: SignedIn[] = [];
    for (let i = 0; i < count; i += 1) made.push(await signInAs(h, user, { ageSeconds: (count - i) * 60 }));
    return made;
  };
  const endedOf = async (user: SeededUser) => (await sessionsOf(h, user.userId)).filter((s) => s.revoked).map((s) => [s.session_id, s.revoke_reason]);

  it('G2-31: with 19 live sessions a sign-in ends none', async () => {
    const pm = await newUser(h, 'pm');
    await sessions(pm, 19);
    await gate.signIn(pm);
    expect(await liveSessions(h, pm.userId)).toHaveLength(20);
    expect(await endedOf(pm)).toEqual([]);
    expect((await entriesOf(h, pm.companyId, 'session_started'))[0]!.metadata).not.toHaveProperty('endedSessionId');
  });

  it('G2-31: the twenty-first sign-in ends the session least recently refreshed, not the refreshed oldest one', async () => {
    const pm = await newUser(h, 'pm');
    const [first, second] = await sessions(pm, 20);
    sessionOf(await gate.refresh(first!.refreshToken));
    await gate.signIn(pm);
    expect(await endedOf(pm)).toEqual([[second!.sessionId, 'session_limit']]);
    expect(await liveSessions(h, pm.userId)).toHaveLength(20);
    expect((await entriesOf(h, pm.companyId, 'session_started'))[0]!.metadata).toMatchObject({ endedSessionId: second!.sessionId });
    expect((await eventsOfType(h, pm.companyId, 'SessionRevoked')).map((e) => e.payload)).toEqual([
      { userId: pm.userId, sessionId: second!.sessionId, reason: 'session_limit', count: 1 },
    ]);
  });

  it('G2-31: two second steps at once with 19 live sessions leave exactly 20', async () => {
    const worker = await newUser(h, 'worker');
    await sessions(worker, 19);
    const challenges = [await seedChallenge(h, worker, { code: '111111' }), await seedChallenge(h, worker, { code: '222222' })];
    // Both held on the user's row and seen waiting there: run one after the other they would prove nothing.
    const lock = await holdRowLock(h, LOCK_USER, [worker.userId]);
    let sent;
    try {
      sent = challenges.map((c) => start(gate.post('/login/code', { challenge: c.token, code: c.code })));
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    const answers = await Promise.all(sent);
    expect(answers.map((r) => r.status)).toEqual([200, 200]);
    expect(await liveSessions(h, worker.userId)).toHaveLength(20);
  });

  it("G2-48: revoke-all ends every session of the caller and their challenges, with one entry and one event", async () => {
    const pm = await newUser(h, 'pm');
    const [first] = await sessions(pm, 3);
    const challenge = await seedChallenge(h, pm);
    const res = await gate.post('/sessions/revoke-all', undefined, { token: first!.accessToken });
    expect(res.status).toBe(204);
    expectCleared(res);
    expect((await endedOf(pm)).map((s) => s[1])).toEqual(['revoke_all', 'revoke_all', 'revoke_all']);
    expectError(await gate.post('/login/code', { challenge: challenge.token, code: gate.code() }), 'INVALID_CHALLENGE');
    expect(await entriesOf(h, pm.companyId, 'session_revoked')).toMatchObject([
      { actor_id: pm.userId, source_object_type: 'User', source_object_id: pm.userId, metadata: { reason: 'revoke_all', count: 3 } },
    ]);
    expect((await eventsOfType(h, pm.companyId, 'SessionRevoked')).map((e) => e.payload)).toEqual([
      { userId: pm.userId, sessionId: null, reason: 'revoke_all', count: 3 },
    ]);
  });

  const revokeByCeo = async (prepare: (target: SeededUser) => Promise<void>) => {
    const ceo = await newUser(h, 'ceo');
    const target = await newUser(h, 'pm', { companyId: ceo.companyId });
    const { accessToken } = await signInAs(h, ceo);
    await prepare(target);
    const call = () => gate.post(`/users/${target.userId}/sessions/revoke`, undefined, { token: accessToken });
    return { ceo, target, call };
  };

  it("G2-48: a CEO's revoke ends the user's sessions and writes the CEO's entry", async () => {
    const { ceo, target, call } = await revokeByCeo(async (t) => void (await sessions(t, 2)));
    expect((await call()).status).toBe(204);
    expect(await liveSessions(h, target.userId)).toEqual([]);
    expect(await liveSessions(h, ceo.userId)).toHaveLength(1);
    expect(await entriesOf(h, ceo.companyId, 'session_revoked')).toMatchObject([
      { actor_id: ceo.userId, actor_role: 'ceo', source_object_id: target.userId, metadata: { reason: 'revoke_all', count: 2 } },
    ]);
    expect((await eventsOfType(h, ceo.companyId, 'SessionRevoked')).map((e) => e.payload)).toEqual([
      { userId: target.userId, sessionId: null, reason: 'revoke_all', count: 2 },
    ]);
  });

  it("G2-48: a CEO's revoke with no session and no challenge writes nothing", async () => {
    const { ceo, call } = await revokeByCeo(async () => undefined);
    await writesNothing(h, [ceo.companyId], async () => expect((await call()).status).toBe(204));
  });

  it("G2-48: a CEO's revoke that ends only a challenge writes the entry with count 0 and no event", async () => {
    let token = '';
    const { ceo, call } = await revokeByCeo(async (t) => void (token = (await seedChallenge(h, t)).token));
    expect((await call()).status).toBe(204);
    expect(await entriesOf(h, ceo.companyId, 'session_revoked')).toMatchObject([{ metadata: { count: 0 } }]);
    expect(await eventsOfType(h, ceo.companyId, 'SessionRevoked')).toEqual([]);
    expectError(await gate.post('/login/code', { challenge: token, code: gate.code() }), 'INVALID_CHALLENGE');
  });
});
