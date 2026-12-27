/** G2-46, G2-47, G2-49 to G2-51: sign-out, `Origin`, bodies, and refresh of a blocked company. Spec: 5.5, 6.2, 6.3, 9.4. */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { nowSeconds, platformToken, TEST_APP_ORIGIN } from '../../support/keys.ts';
import { AUTH, COOKIE, expectCleared, expectError, gateApp, sessionOf, type Gate, type Sent } from '../../support/phase2/http.ts';
import { entriesOf, eventsOfType, newUser, rotatedAgo, secretToken, seedChallenge, seedLinkToken, sessionsOf, writesNothing } from '../../support/phase2/seed.ts';
import { FIXTURE_PASSWORD, signInAs } from '../../support/users.ts';

describe('sign-out, Origin and bodies', () => {
  let h: Harness;
  let gate: Gate;

  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
    gate = await gateApp(h);
    await gate.challenge(await newUser(h, 'ceo'));
  });
  afterAll(async () => {
    await h?.close();
  });

  const logout = async (sent: Sent) => {
    const res = await gate.post('/refresh/logout', undefined, sent);
    expect(res.status).toBe(204);
    expectCleared(res);
  };

  it('G2-46: sign-out revokes that session only and audits it', async () => {
    const pm = await newUser(h, 'pm');
    const mine = await signInAs(h, pm);
    const other = await signInAs(h, pm);
    await logout({ cookie: mine.refreshToken });
    const rows = await sessionsOf(h, pm.userId);
    expect(rows.find((s) => s.session_id === mine.sessionId)).toMatchObject({ revoked: true, revoke_reason: 'logout' });
    expect(rows.find((s) => s.session_id === other.sessionId)).toMatchObject({ revoked: false });
    expect(await entriesOf(h, pm.companyId, 'session_revoked')).toMatchObject([
      { actor_id: pm.userId, source_object_type: 'Session', source_object_id: mine.sessionId, metadata: { reason: 'logout', count: 1 } },
    ]);
    expect((await eventsOfType(h, pm.companyId, 'SessionRevoked')).map((e) => e.payload)).toEqual([
      { userId: pm.userId, sessionId: mine.sessionId, reason: 'logout', count: 1 },
    ]);
    await writesNothing(h, [pm.companyId], () => logout({ cookie: mine.refreshToken })); // repeated
  });

  it.each(['rotated', 'expired'] as const)('G2-46: with a %s cookie it revokes too, as system', async (kind) => {
    const pm = await newUser(h, 'pm');
    const session =
      kind === 'rotated' ? await rotatedAgo(h, pm, 60) : { ...(await signInAs(h, pm, { ageSeconds: 100, tokenExpiresInSeconds: -1 })), old: '' };
    await logout({ cookie: kind === 'rotated' ? session.old : session.refreshToken });
    expect((await sessionsOf(h, pm.userId))[0]).toMatchObject({ revoked: true, revoke_reason: 'logout' });
    expect(await entriesOf(h, pm.companyId, 'session_revoked')).toMatchObject([
      { actor_id: null, actor_role: 'system', metadata: { reason: 'logout', count: 1, userId: pm.userId } },
    ]);
    expectError(await gate.refresh(session.refreshToken), 'UNAUTHENTICATED');
  });

  it('G2-46: with no, an unknown, a foreign or a doubled cookie the answer is the same and nothing is written', async () => {
    const pm = await newUser(h, 'pm');
    const one = await signInAs(h, pm);
    const two = await signInAs(h, pm);
    // A company that exists, with this session's secret behind its id.
    const other = await newUser(h, 'pm');
    const foreign = `${other.companyId}.${one.refreshToken.split('.')[1]}`;
    await writesNothing(h, [pm.companyId, other.companyId], async () => {
      await logout({});
      await logout({ cookie: secretToken(pm.companyId).token });
      await logout({ cookie: foreign });
      await logout({ cookieHeader: `${COOKIE}=${one.refreshToken}; ${COOKIE}=${two.refreshToken}` });
    });
  });

  it.each([['an expired access token', true], ['no access token', false]])('G2-47: sign-out works with %s', async (_name, expired) => {
    const pm = await newUser(h, 'pm');
    const session = await signInAs(h, pm);
    const claimsOf = { userId: pm.userId, companyId: pm.companyId, role: pm.role, email: pm.email };
    const token = expired ? platformToken(claimsOf, { exp: nowSeconds() - 60, set: { sid: session.sessionId } }) : undefined;
    await logout({ cookie: session.refreshToken, ...(token === undefined ? {} : { token }) });
    expect((await sessionsOf(h, pm.userId)).find((s) => s.session_id === session.sessionId)).toMatchObject({ revoked: true });
  });

  /** Every public route that requires `Origin`, with a request that would otherwise succeed or write. */
  const REQUIRED: Array<[string, [number, string | undefined], () => Promise<{ companyId: string; send: (sent: Sent) => ReturnType<Gate['post']> }>]> = [
    ['/login', [200, undefined], async () => {
      const user = await newUser(h, 'ceo');
      return { companyId: user.companyId, send: (s) => gate.post('/login', { email: user.email, password: FIXTURE_PASSWORD }, s) };
    }],
    ['/login/code', [200, undefined], async () => {
      const user = await newUser(h, 'worker');
      const c = await seedChallenge(h, user);
      return { companyId: user.companyId, send: (s) => gate.post('/login/code', { challenge: c.token, code: c.code }, s) };
    }],
    ['/login/code/resend', [200, undefined], async () => {
      const user = await newUser(h, 'worker');
      const c = await seedChallenge(h, user);
      return { companyId: user.companyId, send: (s) => gate.post('/login/code/resend', { challenge: c.token }, s) };
    }],
    ['/two-factor/setup', [200, undefined], async () => {
      const user = await newUser(h, 'ceo', { authenticator: false });
      const token = await seedLinkToken(h, user);
      return { companyId: user.companyId, send: (s) => gate.post('/two-factor/setup', { setupToken: token, password: FIXTURE_PASSWORD }, s) };
    }],
    ['/two-factor/setup/confirm', [403, 'CODE_INCORRECT'], async () => {
      const user = await newUser(h, 'ceo', { authenticator: false });
      const token = await seedLinkToken(h, user);
      return { companyId: user.companyId, send: (s) => gate.post('/two-factor/setup/confirm', { setupToken: token, password: FIXTURE_PASSWORD, code: '000000' }, s) };
    }],
    ['/refresh', [200, undefined], async () => {
      const user = await newUser(h, 'pm');
      const { refreshToken } = await signInAs(h, user);
      return { companyId: user.companyId, send: (s) => gate.post('/refresh', undefined, { cookie: refreshToken, ...s }) };
    }],
    ['/refresh/logout', [204, undefined], async () => {
      const user = await newUser(h, 'pm');
      const { refreshToken } = await signInAs(h, user);
      return { companyId: user.companyId, send: (s) => gate.post('/refresh/logout', undefined, { cookie: refreshToken, ...s }) };
    }],
  ];

  it.each(REQUIRED)('G2-49: %s refuses a missing and a different Origin with nothing written or counted', async (_path, want, make) => {
    const { companyId, send } = await make();
    await writesNothing(h, [companyId], async () => {
      for (const origin of [null, 'https://evil.gate.example.invalid', `${TEST_APP_ORIGIN}.evil.invalid`]) expectError(await send({ origin }), 'FORBIDDEN');
    });
    const twin = await send({});
    // (a set-up confirm with no pending secret is itself 403 CODE_INCORRECT)
    expect([twin.status, twin.body?.error?.code]).toEqual(want);
  });

  it.each([
    ['/password-reset', { email: 'reset.g2.49@gate.example.invalid' }],
    ['/password-reset/confirm', { token: 'x', password: 'a'.repeat(12) }],
  ])('G2-49: %s accepts no Origin and refuses a different one', async (path, body) => {
    expectError(await gate.post(path, body, { origin: 'https://evil.gate.example.invalid' }), 'FORBIDDEN');
    expect((await gate.post(path, body, { origin: null })).status).not.toBe(403);
  });

  const SENTENCE = 'Send the request details as JSON.';
  const BODIES: Array<[string, string | undefined, string | undefined]> = [
    ['no body', undefined, undefined],
    ['an empty body', '', 'application/json'],
    ['{}', '{}', 'application/json'],
    ['a content type that is not JSON', 'email=a%40b.invalid', 'application/x-www-form-urlencoded'],
    ['an array', '[]', 'application/json'],
  ];
  const raw = (path: string, body: string | undefined, type: string | undefined) => {
    const test = request(gate.app).post(`${AUTH}${path}`).set('Origin', TEST_APP_ORIGIN);
    if (type !== undefined) test.set('Content-Type', type);
    return body === undefined ? test : test.send(body);
  };
  const WITH_BODY = ['/login', '/login/code/resend', '/password-reset', '/password-reset/confirm'];

  it.each(WITH_BODY)('G2-50: %s answers each missing or wrong body with the fixed sentence, and does nothing', async (path) => {
    gate.engine.clear();
    await writesNothing(h, [], async () => {
      for (const [name, body, type] of BODIES) {
        const res = await raw(path, body, type);
        expectError(res, 'VALIDATION_ERROR');
        expect([name, res.body.error.details.body]).toEqual([name, expect.arrayContaining([SENTENCE])]);
      }
      expectError(await raw(path, '{"unknown":1}', 'application/json'), 'VALIDATION_ERROR');
    });
    expect(gate.engine.compared).toEqual([]);
    expect(gate.engine.hashed()).toBe(0);
  });

  it.each(['/refresh', '/refresh/logout'])('G2-50: %s behaves with a well-formed body as with none', async (path) => {
    const user = await newUser(h, 'pm');
    const { refreshToken } = await signInAs(h, user);
    const res = await gate.post(path, { anything: [1] }, { cookie: refreshToken });
    expect(res.status).toBe(path === '/refresh' ? 200 : 204);
  });

  it.each([...WITH_BODY, '/refresh', '/refresh/logout', '/login/code', '/two-factor/setup', '/two-factor/setup/confirm'])(
    'G2-50: %s: malformed JSON is 400 and an oversized body 413',
    async (path) => {
      expect((await raw(path, '{', 'application/json')).status).toBe(400);
      expect((await raw(path, JSON.stringify({ x: 'a'.repeat(1_100_000) }), 'application/json')).status).toBe(413);
    },
  );

  it.each([['suspended', 'TENANT_SUSPENDED'], ['terminated', 'TENANT_TERMINATED']] as const)(
    'G2-51: refresh of a %s company, with no worker running, is refused and writes nothing',
    async (status, code) => {
      const pm = await newUser(h, 'pm');
      const session = await signInAs(h, pm);
      await h.ownerQuery(
        `UPDATE tenant.companies SET status = $2, lifecycle_version = lifecycle_version + 1, status_changed_at = now(),
                terminated_at = CASE WHEN $2 = 'terminated' THEN now() END WHERE company_id = $1`,
        [pm.companyId, status],
      );
      await writesNothing(h, [pm.companyId], async () => expectError(await gate.refresh(session.refreshToken), code));
      const twin = await newUser(h, 'pm');
      sessionOf(await gate.refresh((await signInAs(h, twin)).refreshToken));
    },
  );
});
