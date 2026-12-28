/** G2-161, G2-162, G2-182, G2-183, G2-187, G2-193 (set-up half), G2-194, G2-220: set-up. Spec: 4.5, 4.13, 5.11. */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { TEST_APP_ORIGIN } from '../../support/keys.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { drainOutbox, putFirst } from '../../support/outbox-helpers.ts';
import { expectError, gateApp, sessionOf, start, type Gate } from '../../support/phase2/http.ts';
import { identityWorker } from '../../support/phase2/identity-app.ts';
import {
  authenticatorRow, ceoActor, entriesOf, eventsOfType, holdThenCommit, LOCK_USER, newUser, seedChallenge, seedLinkToken, sessionsOf, writesNothing,
} from '../../support/phase2/seed.ts';
import { addressHash, attemptRow, setAttemptRow } from '../../support/phase2/state.ts';
import { base32Decode } from '../../support/phase2/totp.ts';
import { identityArgs, ok } from '../../support/phase2/identity-script.ts';
import { FIXTURE_PASSWORD, signInAs, type SeededUser } from '../../support/users.ts';

describe('two-factor set-up', () => {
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

  const WRONG = 'not the fixture password';
  const unset = (role: 'ceo' | 'pm' = 'ceo') => newUser(h, role, { authenticator: false });
  const setup = (setupToken: string, password = FIXTURE_PASSWORD) => gate.post('/two-factor/setup', { setupToken, password });
  const confirm = (setupToken: string, code: string, password = FIXTURE_PASSWORD) =>
    gate.post('/two-factor/setup/confirm', { setupToken, password, code });
  const begin = async (user: SeededUser) => {
    const token = await seedLinkToken(h, user);
    const res = await setup(token);
    expect(res.status).toBe(200);
    return { token, secret: base32Decode(res.body.data.secret as string), res };
  };
  const setUpEvents = async (user: SeededUser) =>
    (await eventsOfType(h, user.companyId, 'PasswordLinkRequested')).filter((e) => e.payload.userId === user.userId && e.payload.purpose === 'two_factor');

  it.each([
    ['a project manager promoted', () => unset('pm')],
    ['a CEO with no authenticator', () => unset('ceo')],
    ['an interrupted set-up', async () => {
      const user = await unset();
      await begin(user);
      return user;
    }],
  ])('G2-161: %s gets a link by e-mail and no session, and no secret without a token', async (_name, make) => {
    const user = await make();
    const res = await gate.login(user.email);
    expect([res.status, res.body.data]).toEqual([200, { next: 'set_up_by_email' }]);
    expect(await sessionsOf(h, user.userId)).toEqual([]);
    expect(await setUpEvents(user)).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toMatch(/secret|otpauth|Token/i);
    await begin(user); // twin: with a token
  });

  it('G2-162: the link of an invitation sets the password, set-up confirms, and the session and ten codes come with it', async () => {
    const ceo = await newUser(h, 'ceo', { status: 'invited' });
    const link = await seedLinkToken(h, ceo, { purpose: 'invitation' });
    const set = await gate.post('/password-reset/confirm', { token: link, password: FIXTURE_PASSWORD });
    expect([set.status, set.body.data.next]).toEqual([200, 'two_factor_setup']);
    const token = set.body.data.setupToken as string;

    const first = await setup(token);
    const second = await setup(token);
    expect(second.body.data.secret).not.toBe(first.body.data.secret);
    expect(second.body.data.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(second.body.data.otpauthUri).toContain(`secret=${second.body.data.secret}`);
    expect(second.body.data.otpauthUri).toMatch(/^otpauth:\/\/totp\/The%20Ledger:.*issuer=The%20Ledger&algorithm=SHA1&digits=6&period=30$/);
    expectError(await confirm(token, gate.code(base32Decode(first.body.data.secret))), 'CODE_INCORRECT');

    const res = await confirm(token, gate.code(base32Decode(second.body.data.secret)));
    const session = sessionOf(res);
    expect(res.body.data.recoveryCodes).toHaveLength(10);
    for (const code of res.body.data.recoveryCodes) expect(code).toMatch(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
    expect(await sessionsOf(h, ceo.userId)).toHaveLength(1);
    expect((await gate.me(session.accessToken)).status).toBe(200);
    expect(await entriesOf(h, ceo.companyId, 'two_factor_enabled')).toMatchObject([{ actor_id: ceo.userId }]);
    expect((await entriesOf(h, ceo.companyId, 'session_started'))[0]!.metadata).toMatchObject({ method: 'setup' });
    expect((await eventsOfType(h, ceo.companyId, 'TwoFactorChanged')).map((e) => e.payload)).toEqual([{ userId: ceo.userId, change: 'enabled' }]);
    gate.clock.advanceSteps();
    expect((await h.ownerQuery(`SELECT used_at IS NOT NULL AS used FROM identity.password_tokens WHERE user_id = $1 AND purpose = 'two_factor'`, [ceo.userId])).rows)
      .toEqual([{ used: true }]);
    expectError(await setup(token), 'INVALID_LINK'); // used
  });

  it('G2-162: a wrong password at the confirm is refused, and nothing is enrolled', async () => {
    const user = await unset();
    const { token, secret } = await begin(user);
    expectError(await confirm(token, gate.code(secret), WRONG), 'INVALID_CREDENTIALS');
    expect(await authenticatorRow(h, user.userId)).toMatchObject({ confirmed: false, pending: true });
    expect(await sessionsOf(h, user.userId)).toEqual([]);
    sessionOf(await confirm(token, gate.code(secret))); // twin
    gate.clock.advanceSteps();
  });

  it('G2-161: without a set-up token no route answers a secret', async () => {
    const user = await unset();
    const challenge = await seedChallenge(h, await newUser(h, 'ceo'));
    for (const setupToken of [undefined, `${user.companyId}.${randomBytes(32).toString('base64url')}`, challenge.token]) {
      const res = await gate.post('/two-factor/setup', { setupToken, password: FIXTURE_PASSWORD });
      expect([res.status >= 400 && res.status < 500, res.body.data]).toEqual([true, undefined]);
      expect(JSON.stringify(res.body)).not.toMatch(/otpauth|"secret"/);
    }
    expect((await authenticatorRow(h, user.userId))?.pending ?? false).toBe(false);
  });

  it.each(['a promotion', 'a reset'] as const)('G2-161: after %s through its route, sign-in sends one link and gives no session', async (cause) => {
    const actor = await ceoActor(h);
    const companyId = actor.user.companyId;
    const user = await newUser(h, cause === 'a promotion' ? 'worker' : 'pm', { companyId, ...(cause === 'a promotion' ? { authenticator: false } : {}) });
    const proof = { currentPassword: FIXTURE_PASSWORD, code: gate.code() };
    const res = cause === 'a promotion'
      ? await gate.post(`/users/${user.userId}/role`, { role: 'pm', ...proof }, { token: actor.token })
      : await gate.post(`/users/${user.userId}/two-factor/reset`, proof, { token: actor.token });
    expect(res.status).toBeLessThan(300);
    gate.clock.advanceSteps();
    await signInAgain(user);
    expect(await setUpEvents(user)).toHaveLength(1);
    expect(await sessionsOf(h, user.userId)).toEqual([]);
  });

  it('G2-162: a wrong password, another purpose, an expired token and an enrolled user are refused', async () => {
    const user = await unset();
    const good = await seedLinkToken(h, user);
    const expired = await seedLinkToken(h, user, { ageSeconds: 3601, expiresInSeconds: -1 });
    const reset = await seedLinkToken(h, user, { purpose: 'reset' });
    const enrolled = await newUser(h, 'ceo');
    const theirs = await seedLinkToken(h, enrolled);
    await writesNothing(h, [user.companyId, enrolled.companyId], async () => {
      expectError(await setup(expired), 'INVALID_LINK');
      expectError(await setup(reset), 'INVALID_LINK');
      expectError(await setup(theirs), 'INVALID_LINK');
    });
    expectError(await setup(good, WRONG), 'INVALID_CREDENTIALS');
    expect((await authenticatorRow(h, user.userId))?.pending ?? false).toBe(false);
    expect((await setup(good)).status).toBe(200);
  });

  const reentry = async (userId: string) =>
    (await h.ownerQuery<{ count: number; blocked: boolean }>(
      'SELECT reentry_count AS count, reentry_blocked_until IS NOT NULL AS blocked FROM identity.credentials WHERE user_id = $1',
      [userId],
    )).rows[0]!;

  it('G2-182: a start and four wrong codes leave the password count as it was, and a wrong password stays counted', async () => {
    const user = await unset();
    const { token } = await begin(user);
    for (let i = 0; i < 4; i += 1) expectError(await confirm(token, gate.wrong()), 'CODE_INCORRECT');
    expect((await setup(token)).status).toBe(200);
    expect(await reentry(user.userId)).toEqual({ count: 0, blocked: false });
    expect(await attemptRow(h, user.email)).toBeUndefined();
    expectError(await setup(token, WRONG), 'INVALID_CREDENTIALS');
    expect((await reentry(user.userId)).count).toBe(1);
  });

  it('G2-36: a blocked reentry count answers the seconds left, and the blocking attempt is logged once', async () => {
    const user = await unset();
    const token = await seedLinkToken(h, user);
    h.logs.clear();
    for (let i = 0; i < 5; i += 1) expectError(await setup(token, WRONG), 'INVALID_CREDENTIALS');
    expect(h.logs.atLevel('WARN').filter((l) => l.message === 'reentry_blocked')).toMatchObject([{ companyId: user.companyId, userId: user.userId }]);
    await h.ownerQuery("UPDATE identity.credentials SET reentry_blocked_until = now() + interval '600 seconds' WHERE user_id = $1", [user.userId]);
    const res = await setup(token);
    expectError(res, 'TOO_MANY_ATTEMPTS');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(590);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(600);
  });

  const signInAgain = async (user: SeededUser) => {
    const res = await gate.login(user.email);
    expect([res.status, res.body.data]).toEqual([200, { next: 'set_up_by_email' }]);
  };

  it('G2-183: a second set-up link within 5 minutes and a sixth in a day answer the same and send nothing', async () => {
    const user = await unset();
    await signInAgain(user);
    await signInAgain(user);
    expect(await setUpEvents(user)).toHaveLength(1);
    await setAttemptRow(h, user.email, 'two_factor', { count: 5, windowStartedSecondsAgo: 3600, blockedForSeconds: -1 });
    await signInAgain(user);
    expect(await setUpEvents(user)).toHaveLength(1);
    expect(await attemptRow(h, user.email, 'reset')).toBeUndefined();
    await setAttemptRow(h, user.email, 'two_factor', { count: 1, windowStartedSecondsAgo: 3600, blockedForSeconds: -1 });
    await signInAgain(user); // twin: after the time
    expect(await setUpEvents(user)).toHaveLength(2);
  });

  it("G2-183: a CEO's two-factor reset clears the limit, for a user with no authenticator too", async () => {
    const actor = await ceoActor(h);
    const pm = await newUser(h, 'pm', { companyId: actor.user.companyId, authenticator: false });
    await signInAgain(pm);
    const res = await gate.post(`/users/${pm.userId}/two-factor/reset`, { currentPassword: FIXTURE_PASSWORD, code: gate.code() }, { token: actor.token });
    expect(res.status).toBe(204);
    gate.clock.advanceSteps();
    await signInAgain(pm);
    expect(await setUpEvents(pm)).toHaveLength(2);
  });

  it('G2-183: clear-block clears the set-up link limit', async () => {
    const user = await unset('pm');
    await signInAgain(user);
    await signInAgain(user);
    expect(await setUpEvents(user)).toHaveLength(1);
    await ok(identityArgs('clear-block', { company: user.companyId, user: user.userId }));
    await signInAgain(user);
    expect(await setUpEvents(user)).toHaveLength(2);
  });

  it('G2-187: the set-up link is <APP_ORIGIN>/two-factor#token=…, whatever the request headers say', async () => {
    const user = await unset();
    await drainOutbox(h);
    const res = await gate
      .login(user.email)
      .set('Host', 'evil.gate.example.invalid')
      .set('X-Forwarded-Host', 'evil.gate.example.invalid')
      .set('X-Forwarded-Proto', 'http');
    expect(res.body.data).toEqual({ next: 'set_up_by_email' });
    const worker = await identityWorker(h, gate.email);
    await putFirst(h, { companyId: user.companyId });
    for (let i = 0; i < 30 && !gate.email.sent.some((m) => m.to === user.email); i += 1) await worker.worker.runOnce();
    await worker.stop();
    const sent = gate.email.sent.find((m) => m.to === user.email);
    expect(sent).toMatchObject({ kind: 'two_factor' });
    expect(sent && sent.kind !== 'sign_in_code' ? sent.link : '').toMatch(new RegExp(`^${TEST_APP_ORIGIN}/two-factor#token=`));
  });

  it.each([
    ['an archived user', () => newUser(h, 'ceo', { status: 'deactivated' }), undefined],
    ['an address the user no longer has', () => unset(), 'former.address@gate.example.invalid'],
    ['a role that needs no two-factor', () => newUser(h, 'worker'), undefined],
  ])('G2-194: a live set-up token planted for %s is an invalid link at both calls', async (_name, make, address) => {
    const user = await make();
    const token = await seedLinkToken(h, user, address === undefined ? {} : { address });
    await writesNothing(h, [user.companyId], async () => {
      expectError(await setup(token), 'INVALID_LINK');
      expectError(await confirm(token, gate.code()), 'INVALID_LINK');
    });
    await begin(await unset()); // twin
  });

  it.each([
    ['the user is made a worker', 'G2-220', (user: SeededUser): [string, unknown[]] => ["UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1", [user.userId]]],
    ['the token is superseded', 'G2-193', (user: SeededUser): [string, unknown[]] => [
      "UPDATE identity.password_tokens SET superseded_at = now() WHERE user_id = $1 AND purpose = 'two_factor'", [user.userId],
    ]],
  ])('a confirm held after its password check while %s is an invalid link (%s)', async (_name, _id, change) => {
    // a project manager: making the only CEO a worker would break the last-CEO rule at the held commit
    const user = await unset('pm');
    const { token, secret } = await begin(user);
    const lock = await holdThenCommit(h, LOCK_USER, [user.userId]);
    let answer;
    try {
      answer = start(confirm(token, gate.code(secret)));
      await waitForLockWaiters(h, 1);
      await lock.commit(change(user));
    } finally {
      await lock.release();
    }
    expectError(await answer, 'INVALID_LINK');
    expect(await sessionsOf(h, user.userId)).toEqual([]);
    expect(await authenticatorRow(h, user.userId)).toMatchObject({ confirmed: false });
  });

  it('G2-162: the token of an enrolled user stays useless after set-up, and signInAs is unaffected', async () => {
    const user = await unset();
    const { token, secret } = await begin(user);
    const other = await seedLinkToken(h, user);
    sessionOf(await confirm(token, gate.code(secret)));
    gate.clock.advanceSteps();
    expectError(await setup(other), 'INVALID_LINK'); // the user's other set-up tokens are superseded
    await signInAs(h, user);
    expect(addressHash(user.email)).toHaveLength(32);
  });
});
