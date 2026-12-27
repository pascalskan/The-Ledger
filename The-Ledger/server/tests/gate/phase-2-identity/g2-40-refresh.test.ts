/** G2-40 to G2-45: refresh. Spec: 4.6, 5.5 (UC2-02), 6, 9.4. */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { COOKIE, expectCleared, expectError, gateApp, refreshCookie, sessionOf, start, type Gate, type Sent } from '../../support/phase2/http.ts';
import { entriesOf, eventsOfType, LOCK_USER, newUser, rotatedAgo, secretToken, sessionsOf, writesNothing } from '../../support/phase2/seed.ts';
import { identityState } from '../../support/phase2/state.ts';
import { signInAs, type SeededUser, type SessionOptions, type SignedIn } from '../../support/users.ts';

describe('refresh', () => {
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

  const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>;
  const ended = async (sent: Sent) => {
    const res = await gate.post('/refresh', undefined, sent);
    expectError(res, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.');
    expectCleared(res);
  };

  it('G2-40: refresh gives a new cookie and token with the current role, rotates the old one and writes no entry or event', async () => {
    const pm = await newUser(h, 'pm');
    const session = await signInAs(h, pm);
    await h.ownerQuery("UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1", [pm.userId]);
    const before = await identityState(h, pm.companyId);
    const next = sessionOf(await gate.refresh(session.refreshToken));
    expect(next.cookie).not.toBe(session.refreshToken);
    expect(next.res.body.data.user).toMatchObject({ userId: pm.userId, role: 'worker' });
    expect(claims(next.accessToken)).toMatchObject({ role: 'worker', sid: session.sessionId });
    expect((await sessionsOf(h, pm.userId))[0]).toMatchObject({ revoked: false, tokens: 2, unrotated: 1 });
    expect((await identityState(h, pm.companyId)).counts).toEqual(before.counts);
  });

  /** Each way a session has ended: what is sent. The user is fresh, so "nothing written" covers the company. */
  type Case = [string, () => Promise<{ user: SeededUser; sent: Sent }>];
  const withSession = async (options: SessionOptions = {}, user?: SeededUser) => {
    const who = user ?? (await newUser(h, 'pm'));
    return { user: who, session: await signInAs(h, who, options) };
  };
  const cookieOf = (user: SeededUser, session: SignedIn) => ({ user, sent: { cookie: session.refreshToken } });
  const after = async (sql: string) => {
    const { user, session } = await withSession();
    await h.ownerQuery(sql, [session.sessionId]);
    return cookieOf(user, session);
  };
  const CASES: Case[] = [
    ['no cookie', async () => ({ user: (await withSession()).user, sent: {} })],
    ['a malformed cookie', async () => ({ user: (await withSession()).user, sent: { cookie: 'not-a-token' } })],
    ['an unknown token', async () => {
      const { user } = await withSession();
      return { user, sent: { cookie: secretToken(user.companyId).token } };
    }],
    ['an unknown company id in the token', async () => {
      const { user, session } = await withSession();
      return { user, sent: { cookie: `00000000-0000-4000-8000-000000000000.${session.refreshToken.split('.')[1]}` } };
    }],
    ["A's token with B's company id in front", async () => {
      const { user, session } = await withSession();
      const other = await freshCompany(h);
      return { user, sent: { cookie: `${other}.${session.refreshToken.split('.')[1]}` } };
    }],
    ['a revoked session', () => after("UPDATE identity.sessions SET revoked_at = now(), revoke_reason = 'logout' WHERE session_id = $1")],
    ['an expired token', async () => {
      const { user, session } = await withSession({ ageSeconds: 100, tokenExpiresInSeconds: -1 });
      return cookieOf(user, session);
    }],
    ['a session past 30 days', async () => {
      const { user, session } = await withSession({ ageSeconds: 30 * 86_400 + 60, sessionExpiresInSeconds: -60 });
      return cookieOf(user, session);
    }],
    ['an invited user', async () => {
      const { user, session } = await withSession({}, await newUser(h, 'pm', { status: 'invited' }));
      return cookieOf(user, session);
    }],
    ['an archived user', async () => {
      const { user, session } = await withSession({}, await newUser(h, 'pm', { status: 'deactivated' }));
      return cookieOf(user, session);
    }],
    ['a lower lifecycle version', async () => {
      const { user, session } = await withSession({ lifecycleVersion: 0 });
      return cookieOf(user, session);
    }],
    ['two cookies each holding a valid token', async () => {
      const { user, session } = await withSession();
      const second = await signInAs(h, user);
      return { user, sent: { cookieHeader: `${COOKIE}=${session.refreshToken}; ${COOKIE}=${second.refreshToken}` } };
    }],
  ];

  it.each(CASES)('G2-41: %s is refused as ended, and nothing is written', async (_name, make) => {
    const { user, sent } = await make();
    await writesNothing(h, [user.companyId], () => ended(sent));
    const twin = await withSession();
    sessionOf(await gate.refresh(twin.session.refreshToken));
  });

  it('G2-42: a token rotated under 10 seconds ago is superseded: the cookie is left and the newer token works', async () => {
    const pm = await newUser(h, 'pm');
    const session = await rotatedAgo(h, pm, 5);
    await writesNothing(h, [pm.companyId], async () => {
      const res = await gate.refresh(session.old);
      expectError(res, 'REFRESH_SUPERSEDED');
      expect(refreshCookie(res)).toBeUndefined();
    });
    sessionOf(await gate.refresh(session.refreshToken));
  });

  it('G2-43: a token rotated 11 seconds ago ends the session, committed, and everything of it is refused (G2-36: the line)', async () => {
    const pm = await newUser(h, 'pm');
    const session = await rotatedAgo(h, pm, 11);
    h.logs.clear();
    await ended({ cookie: session.old });
    expect((await sessionsOf(h, pm.userId))[0]).toMatchObject({ revoked: true, revoke_reason: 'token_reuse' });
    expect(await entriesOf(h, pm.companyId, 'session_token_reused')).toMatchObject([
      { actor_id: null, actor_role: 'system', source_object_type: 'Session', source_object_id: session.sessionId, metadata: { userId: pm.userId } },
    ]);
    expect(await eventsOfType(h, pm.companyId, 'SessionRevoked')).toMatchObject([
      { actor_id: null, payload: { userId: pm.userId, sessionId: session.sessionId, reason: 'token_reuse', count: 1 } },
    ]);
    await ended({ cookie: session.refreshToken });
    expect((await gate.me(session.accessToken)).status).toBe(401);
    expect(h.logs.atLevel('WARN').filter((l) => l.message === 'refresh_token_reused')).toMatchObject([
      { companyId: pm.companyId, userId: pm.userId, sessionId: session.sessionId },
    ]);
  });

  it('G2-44: twenty refreshes of one token at once give one 200, nineteen 409 and one unrotated token', async () => {
    const pm = await newUser(h, 'pm');
    const session = await signInAs(h, pm);
    const lock = await holdRowLock(h, LOCK_USER, [pm.userId]);
    let sent;
    try {
      sent = Array.from({ length: 20 }, () => start(gate.refresh(session.refreshToken)));
      await waitForLockWaiters(h, 2); // at least two are inside at once; the pool bounds the rest
    } finally {
      await lock.release();
    }
    const answers = await Promise.all(sent);
    expect(answers.map((r) => r.status).sort()).toEqual([200, ...Array(19).fill(409)]);
    expect((await sessionsOf(h, pm.userId))[0]).toMatchObject({ revoked: false, tokens: 2, unrotated: 1 });
  });

  it('G2-45: near the 30 days the new token ends with the session', async () => {
    const pm = await newUser(h, 'pm');
    const session = await signInAs(h, pm, { ageSeconds: 29 * 86_400, sessionExpiresInSeconds: 86_400, tokenExpiresInSeconds: 3600 });
    const next = sessionOf(await gate.refresh(session.refreshToken));
    const hash = createHash('sha256').update(Buffer.from(next.cookie.split('.')[1]!, 'base64url')).digest();
    const found = await h.ownerQuery<{ equal: boolean }>(
      'SELECT t.expires_at = s.absolute_expires_at AS equal FROM identity.refresh_tokens t JOIN identity.sessions s USING (session_id) WHERE t.token_hash = $1',
      [hash],
    );
    expect(found.rows).toEqual([{ equal: true }]);
    expect(Math.abs(Number(refreshCookie(next.res)!.attributes['max-age']) - 86_400)).toBeLessThanOrEqual(10);
  });
});
