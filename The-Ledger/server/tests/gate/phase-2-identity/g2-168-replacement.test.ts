/**
 * G2-168 to G2-171, G2-184 to G2-186, G2-190: replacing an authenticator, resetting one, one factor per role, sealed
 * secrets and the 24-hour hold. Spec: 4.12, 4.13, 5.11, and the rulings on a replacement's own session, its event and
 * re-sealing.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { PROCESS_START_BOUND_MS, PROCESS_TEST_TIMEOUT_MS } from '../../support/latch.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { killWhenPrinted, spawnCli, startCli } from '../../support/phase1/spawn-cli.ts';
import { TEST_TWO_FACTOR_KEYS } from '../../support/keys.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { expectError, gateApp, sessionOf, start, type Gate } from '../../support/phase2/http.ts';
import {
  authenticatorRow, ceoActor, entriesOf, eventsOfType, holdThenCommit, liveSessions, LOCK_USER, newUser, seedLinkToken, seedRecoveryCodes, sessionsOf, writesNothing,
} from '../../support/phase2/seed.ts';
import { identity, identityArgs, ok, refused, scriptEnv } from '../../support/phase2/identity-script.ts';
import { base32Decode } from '../../support/phase2/totp.ts';
import { apiEnv, workerEnv } from '../../support/test-env.ts';
import { FIXTURE_PASSWORD, signInAs, type SeededUser } from '../../support/users.ts';

describe('replacing and resetting', () => {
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
  const WRONG = 'not the fixture password';
  const signedIn = async (role: 'ceo' | 'pm' = 'ceo', options: Parameters<typeof signInAs>[2] = {}) => {
    const user = await newUser(h, role);
    return { user, ...(await signInAs(h, user, options)) };
  };
  type Body = { currentPassword?: string; code?: string; recoveryCode?: string };
  const replace = (token: string, body: Body) => gate.post('/me/two-factor/replace', body, { token });
  const confirm = (token: string, code: string) => gate.post('/me/two-factor/replace/confirm', { code }, { token });
  const regenerate = (token: string, body: Body) => gate.post('/me/two-factor/recovery-codes', body, { token });
  /** Both calls with a code; the new secret. */
  const replaced = async (token: string, body: Body = { currentPassword: P, code: gate.code() }) => {
    const begun = await replace(token, body);
    expect(begun.status).toBe(200);
    const secret = base32Decode(begun.body.data.secret as string);
    const done = await confirm(token, gate.code(secret));
    expect(done.status).toBe(200);
    gate.clock.advanceSteps();
    return { secret, recoveryCodes: done.body.data.recoveryCodes as string[] };
  };

  it.each([
    ['no password', (): Body => ({ code: gate.code() }), 'PASSWORD_REQUIRED'],
    ['a wrong password', (): Body => ({ currentPassword: WRONG, code: gate.code() }), 'PASSWORD_INCORRECT'],
    ['neither code', (): Body => ({ currentPassword: P }), 'CODE_REQUIRED'],
  ] as const)('G2-168: a replacement with %s is refused and nothing is stored', async (_name, body, code) => {
    const { user, accessToken } = await signedIn();
    expectError(await replace(accessToken, body()), code);
    expect((await authenticatorRow(h, user.userId))!.pending).toBe(false);
    expect((await replace(accessToken, { currentPassword: P, code: gate.code() })).status).toBe(200);
  });

  it('G2-168: a wrong app code at the start and at the confirm is refused, and the old authenticator stays', async () => {
    const { user, accessToken } = await signedIn();
    const stored = await authenticatorRow(h, user.userId);
    expectError(await replace(accessToken, { currentPassword: P, code: gate.wrong() }), 'CODE_INCORRECT');
    expect((await authenticatorRow(h, user.userId))!.pending).toBe(false);
    const begun = await replace(accessToken, { currentPassword: P, code: gate.code() });
    const secret = base32Decode(begun.body.data.secret as string);
    expectError(await confirm(accessToken, gate.wrong(secret)), 'CODE_INCORRECT');
    const after = await authenticatorRow(h, user.userId);
    expect(after).toMatchObject({ confirmed: true, pending: true });
    expect(after!.secret_box!.equals(stored!.secret_box!)).toBe(true);
    expect(await entriesOf(h, user.companyId, 'two_factor_replaced')).toEqual([]);
  });

  it('G2-168: the old authenticator works until the confirm; then not, the other sessions end and new codes come', async () => {
    const { user, accessToken, sessionId } = await signedIn('pm');
    await signInAs(h, user);
    await signInAs(h, user);
    const [oldCode] = await seedRecoveryCodes(h, user);
    const begun = await replace(accessToken, { currentPassword: P, code: gate.code() });
    const secret = base32Decode(begun.body.data.secret as string);
    gate.clock.advanceSteps();
    await gate.signIn(user); // the old one still signs in
    const done = await confirm(accessToken, gate.code(secret));
    expect(done.status).toBe(200);
    expect(done.body.data.recoveryCodes).toHaveLength(10);
    gate.clock.advanceSteps();
    expect(await liveSessions(h, user.userId)).toEqual([sessionId]);
    expectError(await gate.post('/login/code', { challenge: await gate.challenge(user), code: gate.code() }), 'CODE_INCORRECT');
    expectError(await gate.post('/login/code', { challenge: await gate.challenge(user), recoveryCode: oldCode }), 'CODE_INCORRECT');
    await gate.signIn(user, P, secret);
    expect(await entriesOf(h, user.companyId, 'two_factor_replaced')).toMatchObject([{ actor_id: user.userId, metadata: { revokedSessions: 3 } }]);
    expect((await eventsOfType(h, user.companyId, 'SessionRevoked')).map((e) => e.payload)).toEqual([
      { userId: user.userId, sessionId: null, reason: 'two_factor_changed', count: 3 },
    ]);
  });

  it('a replacement whose own session is revoked while its confirm waits is UNAUTHENTICATED and changes nothing', async () => {
    const { user, accessToken, sessionId } = await signedIn('pm');
    const begun = await replace(accessToken, { currentPassword: P, code: gate.code() });
    const code = gate.code(base32Decode(begun.body.data.secret as string));
    const before = await authenticatorRow(h, user.userId);
    const lock = await holdThenCommit(h, LOCK_USER, [user.userId]);
    let answer;
    try {
      answer = start(confirm(accessToken, code));
      await waitForLockWaiters(h, 1);
      await lock.commit(["UPDATE identity.sessions SET revoked_at = now(), revoke_reason = 'revoke_all' WHERE session_id = $1", [sessionId]]);
    } finally {
      await lock.release();
    }
    expectError(await answer, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.');
    expect(await authenticatorRow(h, user.userId)).toEqual(before);
    expect(await entriesOf(h, user.companyId, 'two_factor_replaced')).toEqual([]);
  });

  it("G2-169: a CEO resets a project manager; their sessions end and sign-in asks for set-up", async () => {
    const actor = await ceoActor(h);
    const pm = await newUser(h, 'pm', { companyId: actor.user.companyId });
    await signInAs(h, pm);
    const reset = (body: Body) => gate.post(`/users/${pm.userId}/two-factor/reset`, body, { token: actor.token });
    expectError(await reset({}), 'PASSWORD_REQUIRED');
    expectError(await reset({ currentPassword: P }), 'CODE_REQUIRED');
    expect((await reset({ currentPassword: P, code: gate.code() })).status).toBe(204);
    gate.clock.advanceSteps();
    expect(await liveSessions(h, pm.userId)).toEqual([]);
    expect(await authenticatorRow(h, pm.userId)).toMatchObject({ confirmed: false, pending: false, failures: 0 });
    expect(await entriesOf(h, pm.companyId, 'two_factor_reset')).toMatchObject([{ actor_id: actor.user.userId, source_object_id: pm.userId, metadata: { revokedSessions: 1 } }]);
    expect((await eventsOfType(h, pm.companyId, 'TwoFactorChanged')).map((e) => e.payload)).toEqual([{ userId: pm.userId, change: 'reset' }]);
    expect((await gate.login(pm.email)).body.data).toEqual({ next: 'set_up_by_email' });
  });

  it('G2-169: a CEO, self included, is OPERATOR_ONLY, and an archived user USER_DEACTIVATED', async () => {
    const actor = await ceoActor(h);
    const second = await newUser(h, 'ceo', { companyId: actor.user.companyId });
    const archived = await newUser(h, 'pm', { companyId: actor.user.companyId, status: 'deactivated' });
    const reset = (userId: string) => gate.post(`/users/${userId}/two-factor/reset`, { currentPassword: P, code: gate.code() }, { token: actor.token });
    for (const userId of [second.userId, actor.user.userId]) {
      expectError(await reset(userId), 'OPERATOR_ONLY');
      gate.clock.advanceSteps();
    }
    expect((await reset(archived.userId)).body.error.code).toBe('USER_DEACTIVATED');
    expect(await authenticatorRow(h, second.userId)).toMatchObject({ confirmed: true });
  });

  // NOT_FOUND across companies is G2-191, in g2-100.
  it("G2-169: the operator resets a CEO and refuses a project manager", async () => {
    const ceo = await newUser(h, 'ceo');
    const pm = await newUser(h, 'pm', { companyId: ceo.companyId });
    await signInAs(h, ceo);
    refused(
      await identity(identityArgs('reset-two-factor', { company: pm.companyId, user: pm.userId, reason: 'ticket' })),
      'NOT_A_CEO', { message: "The company's CEO resets this user. Nothing was changed." },
    );
    expect(await authenticatorRow(h, pm.userId)).toMatchObject({ confirmed: true });
    expect(await ok(identityArgs('reset-two-factor', { company: ceo.companyId, user: ceo.userId, reason: 'ticket' }))).toMatchObject({ changed: true });
    expect(await liveSessions(h, ceo.userId)).toEqual([]);
    expect((await gate.login(ceo.email)).body.data).toEqual({ next: 'set_up_by_email' });
  });

  it('a reset supersedes the set-up token of a project manager who has a password and no app yet (UC2-34)', async () => {
    const actor = await ceoActor(h);
    const pm = await newUser(h, 'pm', { companyId: actor.user.companyId, authenticator: false });
    const setupToken = await seedLinkToken(h, pm);
    const res = await gate.post(`/users/${pm.userId}/two-factor/reset`, { currentPassword: P, code: gate.code() }, { token: actor.token });
    expect(res.status).toBe(204);
    gate.clock.advanceSteps();
    expectError(await gate.post('/two-factor/setup', { setupToken, password: P }), 'INVALID_LINK');
  });

  const changeRole = async (actorToken: string, userId: string, role: string) => {
    const res = await gate.post(`/users/${userId}/role`, { role, currentPassword: P, code: gate.code() }, { token: actorToken });
    expect(res.status).toBe(200);
    gate.clock.advanceSteps();
  };

  it('G2-170: a project manager made a worker keeps an unused authenticator; made a PM again, the same app signs in', async () => {
    const actor = await ceoActor(h);
    const user = await newUser(h, 'pm', { companyId: actor.user.companyId });
    const [recovery] = await seedRecoveryCodes(h, user);
    const stored = await authenticatorRow(h, user.userId);
    await changeRole(actor.token, user.userId, 'worker');
    const worker: SeededUser = { ...user, role: 'worker' };
    expect(await authenticatorRow(h, user.userId)).toEqual(stored);
    const challenge = await gate.challenge(worker);
    expect(gate.email.signInCode(user.email)).toMatch(/^\d{6}$/);
    expectError(await gate.post('/login/code', { challenge, code: gate.code() }), 'CODE_INCORRECT');
    expectError(await gate.post('/login/code', { challenge, recoveryCode: recovery }), 'CODE_INCORRECT');
    const { accessToken } = await signInAs(h, worker);
    expectError(await replace(accessToken, { currentPassword: P, code: gate.code() }), 'FORBIDDEN');
    expectError(await regenerate(accessToken, { currentPassword: P, code: gate.code() }), 'FORBIDDEN');
    expect((await gate.get('/me/two-factor', { token: accessToken })).body.data).toEqual({ enabled: false, required: false, recoveryCodesLeft: 0 });
    expect((await gate.get(`/users/${user.userId}`, { token: actor.token })).body.data.twoFactorEnabled).toBe(false);
    expect((await h.ownerQuery('SELECT 1 FROM identity.recovery_codes WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL', [user.userId])).rowCount).toBe(1);

    await changeRole(actor.token, user.userId, 'pm');
    await gate.signIn(user);
    expect(await eventsOfType(h, user.companyId, 'PasswordLinkRequested')).toEqual([]);
  });

  it("G2-170: a CEO's reset of the worker removes it, and a promotion then asks for set-up", async () => {
    const actor = await ceoActor(h);
    const user = await newUser(h, 'worker', { companyId: actor.user.companyId, authenticator: true });
    const res = await gate.post(`/users/${user.userId}/two-factor/reset`, { currentPassword: P, code: gate.code() }, { token: actor.token });
    expect(res.status).toBe(204);
    gate.clock.advanceSteps();
    await changeRole(actor.token, user.userId, 'pm');
    expect((await gate.login(user.email)).body.data).toEqual({ next: 'set_up_by_email' });
  });

  it('G2-171: two boxes the product sealed for equal secrets differ', async () => {
    const env = apiEnv({ TENANT_STATUS_CACHE_MS: '0', TWO_FACTOR_KEYS: `gate2:${randomBytes(32).toString('base64url')},${TEST_TWO_FACTOR_KEYS}` });
    const rotated = await gateApp(h, { env });
    const [one, two] = [await newUser(h, 'ceo'), await newUser(h, 'ceo')];
    await rotated.signIn(one);
    await rotated.signIn(two);
    const [a, b] = [await authenticatorRow(h, one.userId), await authenticatorRow(h, two.userId)];
    expect([a!.key_id, b!.key_id]).toEqual(['gate2', 'gate2']); // sealed by the product just now
    expect(a!.secret_box!.equals(b!.secret_box!)).toBe(false);
    expect(a!.secret_nonce!.equals(b!.secret_nonce!)).toBe(false);
  });

  it('G2-171: equal secrets are stored differently, and the box of one user does not open for another', async () => {
    const one = await newUser(h, 'ceo');
    const two = await newUser(h, 'ceo');
    const [a, b] = [await authenticatorRow(h, one.userId), await authenticatorRow(h, two.userId)];
    expect(a!.secret_box!.equals(b!.secret_box!)).toBe(false);
    await h.ownerQuery('UPDATE identity.authenticators SET secret_box = $2, secret_nonce = $3 WHERE user_id = $1', [two.userId, a!.secret_box, a!.secret_nonce]);
    expect((await gate.post('/login/code', { challenge: await gate.challenge(two), code: gate.code() })).status).toBe(500);
    expect((await gate.login(two.email)).body.data.next).toBe('code'); // never set-up
    await gate.signIn(one); // twin
  });

  it('G2-171: an unknown key id is 500', async () => {
    const ceo = await newUser(h, 'ceo');
    await h.ownerQuery("UPDATE identity.authenticators SET key_id = 'unknown1' WHERE user_id = $1", [ceo.userId]);
    expect((await gate.post('/login/code', { challenge: await gate.challenge(ceo), code: gate.code() })).status).toBe(500);
  });

  it.each(['sign-in', 'a §4.12 action', 'the start of a replacement', 'regeneration'] as const)(
    'G2-171: with a new first key, the right code at %s seals the secret again under it',
    async (where) => {
      const env = apiEnv({ TENANT_STATUS_CACHE_MS: '0', TWO_FACTOR_KEYS: `gate2:${randomBytes(32).toString('base64url')},${TEST_TWO_FACTOR_KEYS}` });
      const rotated = await gateApp(h, { env });
      const ceo = await newUser(h, 'ceo');
      const { accessToken } = await signInAs(h, ceo);
      const proof = { currentPassword: P, code: rotated.code() };
      if (where === 'sign-in') await rotated.signIn(ceo);
      else if (where === 'a §4.12 action') {
        const body = { ...proof, email: 'second.g2.171@gate.example.invalid', displayName: 'Gate second', role: 'ceo' };
        expect((await rotated.post('/users', body, { token: accessToken })).status).toBe(201);
      } else {
        const path = where === 'regeneration' ? '/me/two-factor/recovery-codes' : '/me/two-factor/replace';
        expect((await rotated.post(path, proof, { token: accessToken })).status).toBe(200);
      }
      expect((await authenticatorRow(h, ceo.userId))!.key_id).toBe('gate2');
    },
  );

  it("G2-170, G2-171: two-factor-keys lists a worker's kept secret, and its counts move to a new key", async () => {
    const worker = await newUser(h, 'worker', { authenticator: true });
    const ceo = await newUser(h, 'ceo', { companyId: worker.companyId });
    const keys = async () => (await ok(identityArgs('two-factor-keys', { company: worker.companyId }))).keys as Array<{ keyId: string; users: number; userIds: string[] }>;
    const [old] = await keys();
    expect([old!.users, [...old!.userIds].sort()]).toEqual([2, [worker.userId, ceo.userId].sort()]);
    const env = apiEnv({ TENANT_STATUS_CACHE_MS: '0', TWO_FACTOR_KEYS: `gate2:${randomBytes(32).toString('base64url')},${TEST_TWO_FACTOR_KEYS}` });
    await (await gateApp(h, { env })).signIn(ceo);
    const now = await keys();
    expect(now.map((k) => [k.keyId, k.users, k.userIds]).sort()).toEqual([['gate2', 1, [ceo.userId]], [old!.keyId, 1, [worker.userId]]].sort());
  });

  it.each(['the session', 'the recovery code'] as const)(
    'G2-184: after sign-in with the last recovery code, a replacement starts with the password alone by %s, and confirms',
    async (way) => {
      const ceo = await newUser(h, 'ceo');
      const [code] = await seedRecoveryCodes(h, ceo, way === 'the session' ? 1 : 2);
      const rest = way === 'the session' ? [] : await seedRecoveryCodes(h, ceo);
      const session = sessionOf(await gate.post('/login/code', { challenge: await gate.challenge(ceo), recoveryCode: code }));
      expect((await sessionsOf(h, ceo.userId))[0]).toMatchObject({ may_replace_authenticator: true });
      expectError(await replace(session.accessToken, {}), 'PASSWORD_REQUIRED');
      expectError(await replace(session.accessToken, { currentPassword: WRONG }), 'PASSWORD_INCORRECT');
      const next = sessionOf(await gate.refresh(session.cookie));
      expect((await sessionsOf(h, ceo.userId))[0]).toMatchObject({ may_replace_authenticator: true });
      await replaced(next.accessToken, { currentPassword: P, ...(way === 'the session' ? {} : { recoveryCode: rest[0] }) });
      expect((await sessionsOf(h, ceo.userId))[0]).toMatchObject({ may_replace_authenticator: false });
      expectError(await replace(next.accessToken, { currentPassword: P }), 'CODE_REQUIRED');
    },
  );

  it('G2-184: the right ends 15 minutes after the sign-in, and a session made with a code never has it', async () => {
    const old = await signedIn('ceo', { ageSeconds: 960, mayReplaceAuthenticator: true });
    expectError(await replace(old.accessToken, { currentPassword: P }), 'CODE_REQUIRED');
    const fresh = await signedIn('ceo', { ageSeconds: 840, mayReplaceAuthenticator: true });
    expect((await replace(fresh.accessToken, { currentPassword: P })).status).toBe(200);
    const ceo = await newUser(h, 'ceo');
    const session = await gate.signIn(ceo);
    expect((await sessionsOf(h, ceo.userId))[0]).toMatchObject({ may_replace_authenticator: false });
    expectError(await replace(session.accessToken, { currentPassword: P }), 'CODE_REQUIRED');
  });

  it("G2-185: the new secret's code for the step the old one just used is accepted", async () => {
    const { user, accessToken } = await signedIn();
    const begun = await replace(accessToken, { currentPassword: P, code: gate.code() });
    expect((await confirm(accessToken, gate.code(base32Decode(begun.body.data.secret)))).status).toBe(200);
    expect(await authenticatorRow(h, user.userId)).toMatchObject({ confirmed: true, pending: false });
  });

  it('G2-185: a pending secret over an hour old is refused and not counted', async () => {
    const { user, accessToken } = await signedIn();
    const begun = await replace(accessToken, { currentPassword: P, code: gate.code() });
    await h.ownerQuery("UPDATE identity.authenticators SET pending_created_at = pending_created_at - interval '61 minutes' WHERE user_id = $1", [user.userId]);
    expectError(await confirm(accessToken, gate.code(base32Decode(begun.body.data.secret))), 'CODE_INCORRECT');
    expect((await authenticatorRow(h, user.userId))!.failures).toBe(0);
  });

  it('G2-186: regeneration without a password or a code is refused and the codes are unchanged', async () => {
    const { user, accessToken } = await signedIn();
    await seedRecoveryCodes(h, user, 2);
    await writesNothing(h, [user.companyId], async () => {
      expectError(await regenerate(accessToken, { code: gate.code() }), 'PASSWORD_REQUIRED');
      expectError(await regenerate(accessToken, { currentPassword: P }), 'CODE_REQUIRED');
    });
    const res = await regenerate(accessToken, { currentPassword: P, code: gate.code() });
    expect(res.body.data.recoveryCodes).toHaveLength(10);
    expect(await entriesOf(h, user.companyId, 'recovery_codes_regenerated')).toHaveLength(1);
  });

  /** A CEO whose replacement was made by one recovery code or by the right, and their session. */
  const held = async (way: 'recovery code' | 'right') => {
    const { user, accessToken } = await signedIn('ceo', way === 'right' ? { mayReplaceAuthenticator: true } : {});
    const [recoveryCode] = await seedRecoveryCodes(h, user);
    const { secret } = await replaced(accessToken, { currentPassword: P, ...(way === 'right' ? {} : { recoveryCode }) });
    return { user, accessToken, secret };
  };

  it.each(['recovery code', 'right'] as const)('G2-190: after a replacement by the %s, every §4.12 action waits 24 hours', async (way) => {
    const { user, accessToken, secret } = await held(way);
    const pm = await newUser(h, 'pm', { companyId: user.companyId });
    const ceo = await newUser(h, 'ceo', { companyId: user.companyId });
    const gone = await newUser(h, 'pm', { companyId: user.companyId, status: 'deactivated' });
    expect((await authenticatorRow(h, user.userId))!.held_seconds).toBeGreaterThan(23 * 3600);
    const proof = { currentPassword: P, code: gate.code(secret) };
    const actions: Array<[string, object]> = [
      ['/users', { ...proof, email: 'held.g2.190@gate.example.invalid', displayName: 'Gate', role: 'ceo' }],
      [`/users/${pm.userId}/role`, { ...proof, role: 'worker' }],
      [`/users/${ceo.userId}/deactivate`, proof],
      [`/users/${gone.userId}/reactivate`, { ...proof, role: 'pm' }],
      [`/users/${pm.userId}/two-factor/reset`, proof],
    ];
    await writesNothing(h, [user.companyId], async () => {
      for (const [path, body] of actions) expectError(await gate.post(path, body, { token: accessToken }), 'RECOVERY_WAIT');
    });
    // replacing again with a code, and regenerating, still work, and do not lift the hold
    expect((await regenerate(accessToken, { currentPassword: P, code: gate.code(secret) })).status).toBe(200);
    gate.clock.advanceSteps();
    expect((await replace(accessToken, { currentPassword: P, code: gate.code(secret) })).status).toBe(200);
    gate.clock.advanceSteps();
    expect((await authenticatorRow(h, user.userId))!.held_seconds).toBeGreaterThan(23 * 3600);
    await h.ownerQuery("UPDATE identity.authenticators SET changes_held_until = now() - interval '1 second' WHERE user_id = $1", [user.userId]);
    expect((await gate.post(actions[1]![0], { role: 'worker', currentPassword: P, code: gate.code(secret) }, { token: accessToken })).status).toBe(200);
  });

  it('G2-190: a replacement started with a code sets no hold', async () => {
    const { user, accessToken } = await signedIn();
    await replaced(accessToken);
    expect((await authenticatorRow(h, user.userId))!.held_seconds).toBeNull();
  });

  it('G2-190: the hold survives a password set by link', async () => {
    const { user } = await held('recovery code');
    const token = await seedLinkToken(h, user, { purpose: 'reset' });
    expect((await gate.post('/password-reset/confirm', { token, password: 'another fixture password' })).status).toBeLessThan(300);
    expect((await authenticatorRow(h, user.userId))!.held_seconds).toBeGreaterThan(23 * 3600);
  });

  it("G2-190: the hold survives the operator's reset and a new set-up", async () => {
    const { user } = await held('recovery code');
    await ok(identityArgs('reset-two-factor', { company: user.companyId, user: user.userId, reason: 'ticket' }));
    const setupToken = await seedLinkToken(h, user);
    const begun = await gate.post('/two-factor/setup', { setupToken, password: P });
    const secret = base32Decode(begun.body.data.secret as string);
    const session = sessionOf(await gate.post('/two-factor/setup/confirm', { setupToken, password: P, code: gate.code(secret) }));
    gate.clock.advanceSteps();
    expect((await authenticatorRow(h, user.userId))!.held_seconds).toBeGreaterThan(23 * 3600);
    const body = { currentPassword: P, code: gate.code(secret), email: 'held.g2.190.b@gate.example.invalid', displayName: 'Gate', role: 'ceo' };
    expectError(await gate.post('/users', body, { token: session.accessToken }), 'RECOVERY_WAIT');
  });

  it('G2-190: the hold survives an archive and a reactivation', async () => {
    const { user } = await held('recovery code');
    const actor = await ceoActor(h, user.companyId);
    const proof = () => ({ currentPassword: P, code: gate.code() });
    expect((await gate.post(`/users/${user.userId}/deactivate`, proof(), { token: actor.token })).status).toBe(200);
    gate.clock.advanceSteps();
    expect((await gate.post(`/users/${user.userId}/reactivate`, { ...proof(), role: 'ceo' }, { token: actor.token })).status).toBe(200);
    gate.clock.advanceSteps();
    expect((await authenticatorRow(h, user.userId))!.held_seconds).toBeGreaterThan(23 * 3600);
  });

  const freePort = () =>
    new Promise<string>((done) => {
      const server = createServer().listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        server.close(() => done(String(port)));
      });
    });
  /** The process stops by itself; the limit only ends one that does not. */
  const boot = (script: string, env: Record<string, string | undefined>) =>
    spawnCli({ script, env, capture: createLogCapture(), timeoutMs: PROCESS_START_BOUND_MS });
  /** The process is killed as soon as it says it is up: `[said it, its own exit code]`. */
  const comesUp = async (script: string, env: Record<string, string | undefined>, ready: string) => {
    const running = startCli({ script, env, capture: createLogCapture() });
    const up = await killWhenPrinted(running, `"message":"${ready}"`);
    return [up, (await running.done).code];
  };

  const good = () => randomBytes(32).toString('base64url');
  it.each([
    ['missing', () => [undefined, []]],
    ['malformed', () => { const key = good(); return [key, [key]]; }],
    ['short', () => { const key = randomBytes(16).toString('base64url'); return [`gate1:${key}`, [key]]; }],
    ['with a repeated id', () => { const keys = [good(), good()]; return [`gate1:${keys[0]},gate1:${keys[1]}`, keys]; }],
  ] as Array<[string, () => [string | undefined, string[]]]>)('G2-172: with TWO_FACTOR_KEYS %s the API does not start, names the variable and prints no key', async (_case, make) => {
    const [value, keys] = make();
    const r = await boot('server/index.ts', apiEnv({ NODE_ENV: 'development', PORT: await freePort(), TWO_FACTOR_KEYS: value }));
    expect(r.code !== null && r.code !== 0).toBe(true); // it stopped by itself
    const output = r.stdout + r.stderr;
    expect(output).toContain('TWO_FACTOR_KEYS');
    expect(output).not.toContain('"message":"serving"');
    expect(r.secretHits).toBe(0);
    expect(keys.filter((key) => output.includes(key)).length).toBe(0);
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G2-172: with a good value the API starts, and the worker and the scripts start without one', async () => {
    const env = workerEnv();
    expect(env.TWO_FACTOR_KEYS).toBeUndefined();
    expect((scriptEnv() as Record<string, string | undefined>).TWO_FACTOR_KEYS).toBeUndefined();
    // No exit code: it had not stopped by itself when it was killed.
    expect(await comesUp('server/index.ts', apiEnv({ NODE_ENV: 'development', PORT: await freePort() }), 'serving')).toEqual([true, null]);
    expect(await comesUp('server/worker.ts', { ...env, NODE_ENV: 'development' }, 'worker started')).toEqual([true, null]);
    const ceo = await newUser(h, 'ceo');
    await ok(identityArgs('list-ceos', { company: ceo.companyId }));
  }, PROCESS_TEST_TIMEOUT_MS + PROCESS_START_BOUND_MS);
});
