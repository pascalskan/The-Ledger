/** G2-20 to G2-24, G2-28: signing in. Spec: docs/backend/phases/PHASE-2-identity.md 4.4, 4.5, 6, 9.3. */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { AUTH, expectError, gateApp, refreshCookie, sessionOf, type Gate } from '../../support/phase2/http.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { entriesOf, eventsOfType, newUser, seedLinkToken, sessionsOf, writesNothing } from '../../support/phase2/seed.ts';
import { FIXTURE_PASSWORD, signInAs } from '../../support/users.ts';

describe('signing in', () => {
  let h: Harness;
  let gate: Gate;

  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
    gate = await gateApp(h);
    // the engine also makes the decoy hash: warm the app before a test counts
    const warm = await newUser(h, 'ceo');
    await gate.challenge(warm);
  });
  afterAll(async () => {
    await h?.close();
  });

  const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>;

  it('G2-20: a worker signs in by both steps: the body, the cookie, the claims and what is written', async () => {
    const worker = await newUser(h, 'worker');
    const { res, accessToken, cookie } = await gate.signIn(worker);
    expect(res.body).toEqual({
      data: {
        accessToken,
        expiresIn: 900,
        user: { userId: worker.userId, companyId: worker.companyId, role: 'worker', displayName: worker.displayName },
      },
    });
    expect(res.headers['cache-control']).toBe('no-store');
    const sent = refreshCookie(res)!;
    expect(sent.attributes).toMatchObject({ httponly: '', secure: '', samesite: 'Strict', path: `${AUTH}/refresh` });
    expect(sent.attributes).not.toHaveProperty('domain');
    expect(Math.abs(Number(sent.attributes['max-age']) - 7 * 86_400)).toBeLessThanOrEqual(5);

    const [session, ...more] = await sessionsOf(h, worker.userId);
    expect(more).toEqual([]);
    expect(session).toMatchObject({ revoked: false, tokens: 1, unrotated: 1 });
    expect(claims(accessToken)).toMatchObject({ sub: worker.userId, company_id: worker.companyId, role: 'worker', sid: session!.session_id });
    const [companyId, random] = cookie.split('.');
    expect(companyId).toBe(worker.companyId);
    const stored = await h.ownerQuery<{ token_hash: Buffer }>('SELECT token_hash FROM identity.refresh_tokens WHERE session_id = $1', [session!.session_id]);
    expect(stored.rows[0]!.token_hash.equals(createHash('sha256').update(Buffer.from(random!, 'base64url')).digest())).toBe(true);

    expect(await entriesOf(h, worker.companyId, 'session_started')).toMatchObject([
      { actor_id: worker.userId, actor_role: 'worker', source_object_type: 'Session', source_object_id: session!.session_id, metadata: { userId: worker.userId, method: 'email_code' } },
    ]);
    expect((await eventsOfType(h, worker.companyId, 'SessionStarted')).map((e) => e.payload)).toEqual([{ userId: worker.userId, sessionId: session!.session_id }]);
  });

  it('G2-21: an unknown address, a wrong password, an invited user and an archived user get one answer and one comparison each', async () => {
    const active = await newUser(h, 'ceo');
    const invited = await newUser(h, 'ceo', { status: 'invited' });
    const archived = await newUser(h, 'pm', { status: 'deactivated' });
    const cases: Array<[string, string, string]> = [
      ['unknown', 'nobody.g2.21@gate.example.invalid', FIXTURE_PASSWORD],
      ['wrong', active.email, 'not the fixture password'],
      ['invited', invited.email, FIXTURE_PASSWORD],
      ['archived', archived.email, FIXTURE_PASSWORD],
    ];
    const bodies: unknown[] = [];
    for (const [name, email, password] of cases) {
      gate.engine.clear();
      const res = await gate.login(email, password);
      expectError(res, 'INVALID_CREDENTIALS');
      // the request id is the only thing that may differ
      bodies.push({ ...res.body.error, requestId: undefined });
      expect([name, gate.engine.compared.length]).toEqual([name, 1]);
      if (name !== 'wrong') expect(gate.engine.compared[0]).toMatch(/^\$2[aby]\$12\$/);
    }
    for (const body of bodies) expect(JSON.stringify(body)).toBe(JSON.stringify(bodies[0]));
    for (const user of [active, invited, archived]) expect(await sessionsOf(h, user.userId)).toEqual([]);
    await gate.challenge(active); // twin
  });

  it.each([['suspended', 'TENANT_SUSPENDED'], ['terminated', 'TENANT_TERMINATED']] as const)(
    'G2-22: a %s company: the right password is told, a wrong one is not',
    async (status, code) => {
      const companyId = await freshCompany(h, { status, users: false });
      const ceo = await newUser(h, 'ceo', { companyId });
      await writesNothing(h, [companyId], async () => {
        expectError(await gate.login(ceo.email), code);
        expectError(await gate.login(ceo.email, 'not the fixture password'), 'INVALID_CREDENTIALS');
      }, { counted: true });
      expect(await sessionsOf(h, ceo.userId)).toEqual([]);
      await gate.challenge(await newUser(h, 'ceo'));
    },
  );

  const setPassword = async (password: string) => {
    const user = await newUser(h, 'ceo');
    const token = await seedLinkToken(h, user, { purpose: 'reset' });
    return { user, res: await gate.post('/password-reset/confirm', { token, password }) };
  };

  it('G2-23: a right 72-byte password with one byte more is refused, though bcrypt would not see the byte', async () => {
    const engine = passwordEngine();
    // As bcrypt does: only the first 72 bytes are compared.
    const cutting = { ...engine, compare: (password: string, hash: string) => engine.compare(Buffer.from(password).subarray(0, 72).toString(), hash) };
    const app = await gateApp(h, { engine: cutting });
    const user = await newUser(h, 'ceo');
    const long = 'é'.repeat(36); // 72 bytes
    const token = await seedLinkToken(h, user, { purpose: 'reset' });
    expect((await app.post('/password-reset/confirm', { token, password: long })).status).toBeLessThan(300);
    expectError(await app.login(user.email, `${long}x`), 'INVALID_CREDENTIALS');
    await app.challenge(user, long); // twin
  });

  it('G2-23: over 72 bytes is refused at sign-in as a wrong password; 72 bytes set by link signs in; over 256 characters is 400', async () => {
    const ceo = await newUser(h, 'ceo');
    expectError(await gate.login(ceo.email, `${FIXTURE_PASSWORD}${'x'.repeat(72)}`), 'INVALID_CREDENTIALS');
    const long = 'é'.repeat(36); // 72 bytes
    const { user, res } = await setPassword(long);
    expect(res.status).toBeLessThan(300);
    await gate.challenge(user, long);
    gate.engine.clear();
    expectError(await gate.login(ceo.email, 'a'.repeat(257)), 'VALIDATION_ERROR');
    expect(gate.engine.compared).toEqual([]);
  });

  it.each([
    ['11 code points', 'a'.repeat(11), 'Enter a password of at least 12 characters.'],
    ['11 code points of two units each', '\u{1F600}'.repeat(11), 'Enter a password of at least 12 characters.'],
    ['73 bytes', 'a'.repeat(73), 'This password is too long.'],
    ['a NUL', 'abcdefghijkl\u0000', 'This text contains characters that are not allowed.'],
    ['an unpaired surrogate', 'abcdefghijkl\ud800', 'This text contains characters that are not allowed.'],
  ])('G2-24: a password of %s is refused with its field sentence', async (_name, password, sentence) => {
    const { res } = await setPassword(password);
    expectError(res, 'VALIDATION_ERROR');
    expect(res.body.error.details.password).toContain(sentence);
  });

  it('G2-24: 12 code points and 72 bytes are accepted', async () => {
    for (const password of ['a'.repeat(12), 'a'.repeat(72)]) expect((await setPassword(password)).res.status).toBeLessThan(300);
  });

  it('G2-24: the composed and the decomposed form of one password both sign in', async () => {
    const composed = 'pass phrase \u00e9t\u00e9'.normalize('NFC');
    const { user, res } = await setPassword(composed.normalize('NFD'));
    expect(res.status).toBeLessThan(300);
    for (const form of [composed, composed.normalize('NFD')]) await gate.challenge(user, form);
  });

  it('G2-28: a blocked address cannot sign in, and its session still refreshes and reads /me', async () => {
    const pm = await newUser(h, 'pm');
    const session = await signInAs(h, pm);
    for (let i = 0; i < 5; i += 1) expectError(await gate.login(pm.email, 'not the fixture password'), 'INVALID_CREDENTIALS');
    expect((await gate.login(pm.email)).status).toBe(429);
    const refreshed = sessionOf(await gate.refresh(session.refreshToken));
    expect((await gate.me(refreshed.accessToken)).status).toBe(200);
  });
});
