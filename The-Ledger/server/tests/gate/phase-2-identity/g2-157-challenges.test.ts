/** G2-157 to G2-160, G2-163 to G2-167: the second step, its limits and recovery codes. Spec: 4.13, 9.12. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { APP_CODE_WRONG, expectError, start, gateApp, refreshCookie, sessionOf, type Gate } from '../../support/phase2/http.ts';
import {
  auditOf, authenticatorRow, ceoActor, entriesOf, LOCK_USER, newUser, seedChallenge, seedLinkToken, seedRecoveryCodes, sessionsOf, setFailures, writesNothing,
} from '../../support/phase2/seed.ts';
import { base32Decode, totpCode, totpStep } from '../../support/phase2/totp.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { FIXTURE_PASSWORD, fixtureTotpSecret, signInAs, type SeededUser } from '../../support/users.ts';

describe('the second step', () => {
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

  const submit = (challenge: string, code: string) => gate.post('/login/code', { challenge, code });
  const recover = (challenge: string, recoveryCode: string) => gate.post('/login/code', { challenge, recoveryCode });
  const wrongCode = async (user: SeededUser) => expectError(await submit(await gate.challenge(user), gate.wrong()), 'CODE_INCORRECT', APP_CODE_WRONG);
  const setUpNewPassword = async (user: SeededUser, password: string) => {
    const token = await seedLinkToken(h, user, { purpose: 'reset' });
    expect((await gate.post('/password-reset/confirm', { token, password })).status).toBeLessThan(300);
  };

  it.each(['ceo', 'pm', 'worker'] as const)('G2-157: a %s with the right password gets a challenge only', async (role) => {
    const user = await newUser(h, role);
    const res = await gate.login(user.email);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ next: role === 'worker' ? 'email_code' : 'code', challenge: expect.any(String) });
    expect(refreshCookie(res)).toBeUndefined();
    expect(await sessionsOf(h, user.userId)).toEqual([]);
    expect(await auditOf(h, user.companyId)).toEqual([]);
    const code = role === 'worker' ? gate.email.signInCode(user.email) : gate.code();
    sessionOf(await submit(res.body.data.challenge, code));
    expect(await sessionsOf(h, user.userId)).toHaveLength(1);
    expectError(await gate.login(user.email, 'not the fixture password'), 'INVALID_CREDENTIALS');
    gate.clock.advanceSteps();
  });

  it.each([[-1, true], [0, true], [1, true], [-2, false], [2, false]])('G2-158: the code of step %i from now is accepted: %s', async (offset, accepted) => {
    const ceo = await newUser(h, 'ceo');
    const res = await submit(await gate.challenge(ceo), totpCode(fixtureTotpSecret(), totpStep(gate.clock.now()) + offset));
    if (accepted) sessionOf(res);
    else expectError(res, 'CODE_INCORRECT');
  });

  it('G2-159: a code works once, at sign-in and then at a §4.12 action, and a refused reuse counts no failure', async () => {
    const ceo = await newUser(h, 'ceo');
    const code = gate.code();
    const { accessToken } = sessionOf(await submit(await gate.challenge(ceo), code));
    expectError(await submit(await gate.challenge(ceo), code), 'CODE_INCORRECT', APP_CODE_WRONG);
    const create = (email: string, spent: string) =>
      gate.post('/users', { email, displayName: 'Gate second CEO', role: 'ceo', currentPassword: FIXTURE_PASSWORD, code: spent }, { token: accessToken });
    expectError(await create('second.g2.159@gate.example.invalid', code), 'CODE_INCORRECT');
    expect((await authenticatorRow(h, ceo.userId))!.failures).toBe(0);
    gate.clock.advanceSteps();
    const next = gate.code();
    expect((await create('second.g2.159@gate.example.invalid', next)).status).toBe(201);
    expectError(await submit(await gate.challenge(ceo), next), 'CODE_INCORRECT'); // after a §4.12 action
    expect((await authenticatorRow(h, ceo.userId))!.failures).toBe(0);
    gate.clock.advanceSteps();
  });

  it('G2-159: two uses of one code at once give one session', async () => {
    const ceo = await newUser(h, 'ceo');
    const challenges = [await seedChallenge(h, ceo), await seedChallenge(h, ceo)];
    const code = gate.code();
    const lock = await holdRowLock(h, LOCK_USER, [ceo.userId]);
    let sent;
    try {
      sent = challenges.map((c) => start(submit(c.token, code)));
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    const answers = await Promise.all(sent);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(answers.find((r) => r.status === 403)!.body.error.code).toBe('CODE_INCORRECT');
    expect(await sessionsOf(h, ceo.userId)).toHaveLength(1);
    expect((await authenticatorRow(h, ceo.userId))!.failures).toBe(0);
    gate.clock.advanceSteps();
  });

  const refused = async (token: string) => expectError(await submit(token, gate.code()), 'INVALID_CHALLENGE');

  it('G2-160: the challenge of a real sign-in lasts 5 minutes', async () => {
    const ceo = await newUser(h, 'ceo');
    await gate.challenge(ceo);
    const made = await h.ownerQuery<{ seconds: number }>(
      'SELECT extract(epoch FROM expires_at - created_at)::float8 AS seconds FROM identity.sign_in_challenges WHERE user_id = $1', [ceo.userId]);
    expect(made.rows).toEqual([{ seconds: 300 }]);
  });

  it('G2-160: a challenge is used once, and a newer one leaves an older one usable', async () => {
    const ceo = await newUser(h, 'ceo');
    const older = await gate.challenge(ceo);
    await gate.challenge(ceo);
    sessionOf(await submit(older, gate.code()));
    gate.clock.advanceSteps();
    await writesNothing(h, [ceo.companyId], () => refused(older));
  });

  it("G2-160: an expired challenge and another company's id in front are refused", async () => {
    const ceo = await newUser(h, 'ceo');
    const other = await newUser(h, 'ceo');
    const expired = await seedChallenge(h, ceo, { ageSeconds: 301, expiresInSeconds: -1 });
    const live = await seedChallenge(h, ceo);
    await writesNothing(h, [ceo.companyId, other.companyId], async () => {
      await refused(expired.token);
      await refused(`${other.companyId}.${live.token.split('.')[1]}`);
    });
    sessionOf(await submit(live.token, gate.code()));
    gate.clock.advanceSteps();
  });

  /** What ends a live challenge: each is done through its route, by the CEO of the target's company. */
  const DEATHS: Array<[string, (target: SeededUser, ceoToken: string) => Promise<number>]> = [
    ['a password set by link', async (target) => (await setUpNewPassword(target, 'another fixture password'), 204)],
    ['a role change', async (target, token) =>
      (await gate.post(`/users/${target.userId}/role`, { role: 'ceo', currentPassword: FIXTURE_PASSWORD, code: gate.code() }, { token })).status],
    ['an archive', async (target, token) => (await gate.post(`/users/${target.userId}/deactivate`, undefined, { token })).status],
    ['a two-factor reset', async (target, token) =>
      (await gate.post(`/users/${target.userId}/two-factor/reset`, { currentPassword: FIXTURE_PASSWORD, code: gate.code() }, { token })).status],
    ['a replacement', async (target) => {
      const { accessToken } = await signInAs(h, target);
      const begun = await gate.post('/me/two-factor/replace', { currentPassword: FIXTURE_PASSWORD, code: gate.code() }, { token: accessToken });
      return (await gate.post('/me/two-factor/replace/confirm', { code: gate.code(base32Decode(begun.body.data.secret)) }, { token: accessToken })).status;
    }],
  ];

  it.each(DEATHS)('G2-160: a challenge is dead after %s', async (_name, end) => {
    const actor = await ceoActor(h);
    const target = await newUser(h, 'pm', { companyId: actor.user.companyId });
    const challenge = await seedChallenge(h, target);
    expect(await end(target, actor.token)).toBeLessThan(300);
    gate.clock.advanceSteps();
    await refused(challenge.token);
  });

  it("G2-160: a suspended company's live challenge is told so", async () => {
    const ceo = await newUser(h, 'ceo');
    const challenge = await seedChallenge(h, ceo);
    await h.ownerQuery("UPDATE tenant.companies SET status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = now() WHERE company_id = $1", [ceo.companyId]);
    await writesNothing(h, [ceo.companyId], async () => expectError(await submit(challenge.token, gate.code()), 'TENANT_SUSPENDED'));
  });

  it('G2-163: a password set by link leaves the authenticator, and sign-in still asks for its code', async () => {
    const ceo = await newUser(h, 'ceo');
    const before = await authenticatorRow(h, ceo.userId);
    await setUpNewPassword(ceo, 'another fixture password');
    expect(await authenticatorRow(h, ceo.userId)).toEqual(before);
    await gate.signIn(ceo, 'another fixture password');
  });

  it('G2-164: the sixth wrong-or-right code within 15 minutes is locked (G2-36: the line, once)', async () => {
    const ceo = await newUser(h, 'ceo');
    h.logs.clear();
    for (let i = 0; i < 5; i += 1) await wrongCode(ceo);
    const res = await submit(await gate.challenge(ceo), gate.code());
    expectError(res, 'TWO_FACTOR_LOCKED');
    expect((await authenticatorRow(h, ceo.userId))!.failures).toBe(5);
    expect(await entriesOf(h, ceo.companyId, 'two_factor_locked')).toMatchObject([{ actor_id: ceo.userId, metadata: { window: 'short' } }]);
    expect(h.logs.atLevel('WARN').filter((l) => l.message === 'two_factor_limit_reached')).toMatchObject([{ companyId: ceo.companyId, userId: ceo.userId }]);
  });

  const DAY = 86_400;
  const failures = (count: number, newest: number) => Array.from({ length: count }, (_, i) => newest + i * 3600);

  it('G2-164: 30 failures in 30 days lock, whatever is tried, except a recovery code', async () => {
    const ceo = await newUser(h, 'ceo');
    await setFailures(h, ceo.userId, failures(30, DAY));
    const locked = async (password?: string) => expectError(await submit(await gate.challenge(ceo, password), gate.code()), 'TWO_FACTOR_LOCKED');
    await locked();
    await locked(); // a new challenge
    await setUpNewPassword(ceo, 'another fixture password');
    await locked('another fixture password');
    const [code] = await seedRecoveryCodes(h, ceo);
    sessionOf(await recover(await gate.challenge(ceo, 'another fixture password'), code!));
    await locked('another fixture password');
  });

  it('G2-164: a right code under the limit keeps the failures', async () => {
    const ceo = await newUser(h, 'ceo');
    await wrongCode(ceo);
    await wrongCode(ceo);
    await gate.signIn(ceo);
    expect((await authenticatorRow(h, ceo.userId))!.failures).toBe(2);
  });

  it('G2-164: failures older than 30 days no longer count', async () => {
    const ceo = await newUser(h, 'ceo');
    await setFailures(h, ceo.userId, failures(30, 31 * DAY));
    await gate.signIn(ceo);
  });

  it.each([
    ['a two-factor reset', 'two-factor/reset'],
    ['an archive', 'deactivate'],
  ])('G2-164: %s clears the failures', async (_name, route) => {
    const actor = await ceoActor(h);
    const pm = await newUser(h, 'pm', { companyId: actor.user.companyId });
    await setFailures(h, pm.userId, failures(30, DAY));
    const body = route === 'deactivate' ? undefined : { currentPassword: FIXTURE_PASSWORD, code: gate.code() };
    expect((await gate.post(`/users/${pm.userId}/${route}`, body, { token: actor.token })).status).toBeLessThan(300);
    gate.clock.advanceSteps();
    expect((await authenticatorRow(h, pm.userId))?.failures ?? 0).toBe(0);
  });

  it('G2-165: twenty wrong codes at once add at most five', async () => {
    const ceo = await newUser(h, 'ceo');
    const challenges = [];
    for (let i = 0; i < 20; i += 1) challenges.push(await seedChallenge(h, ceo));
    const answers = await Promise.all(challenges.map((c) => submit(c.token, gate.wrong())));
    const tally = answers.map((r) => `${r.status} ${r.body.error?.code}`).sort();
    expect(tally).toEqual([...Array(5).fill('403 CODE_INCORRECT'), ...Array(15).fill('429 TWO_FACTOR_LOCKED')]);
    expect((await authenticatorRow(h, ceo.userId))!.failures).toBe(5);
    expect(await entriesOf(h, ceo.companyId, 'two_factor_locked')).toHaveLength(1);
  });

  it('G2-166: wrong passwords at sign-in, set-up and replacement add no code failure; a wrong code does', async () => {
    const ceo = await newUser(h, 'ceo');
    const { accessToken } = await signInAs(h, ceo);
    expectError(await gate.login(ceo.email, 'not the fixture password'), 'INVALID_CREDENTIALS');
    expectError(await gate.post('/me/two-factor/replace', { currentPassword: 'not the fixture password', code: gate.code() }, { token: accessToken }), 'PASSWORD_INCORRECT');
    const unset = await newUser(h, 'ceo', { authenticator: false });
    const setupToken = await seedLinkToken(h, unset);
    // begun with the right password, so that there is a record a failure could be written to
    const begun = await gate.post('/two-factor/setup', { setupToken, password: FIXTURE_PASSWORD });
    const code = gate.code(base32Decode(begun.body.data.secret as string));
    expectError(await gate.post('/two-factor/setup', { setupToken, password: 'not the fixture password' }), 'INVALID_CREDENTIALS');
    expectError(await gate.post('/two-factor/setup/confirm', { setupToken, password: 'not the fixture password', code }), 'INVALID_CREDENTIALS');
    expect((await authenticatorRow(h, ceo.userId))!.failures).toBe(0);
    expect((await authenticatorRow(h, unset.userId))!.failures).toBe(0); // the one who tried the set-up
    await wrongCode(ceo);
    expect((await authenticatorRow(h, ceo.userId))!.failures).toBe(1);
  });

  const left = async (token: string) => (await gate.get('/me/two-factor', { token })).body.data.recoveryCodesLeft as number;

  it('G2-167: a recovery code works once at sign-in, the count falls, and it is refused for a §4.12 action', async () => {
    const ceo = await newUser(h, 'ceo');
    const [first, second] = await seedRecoveryCodes(h, ceo, 2);
    const session = sessionOf(await recover(await gate.challenge(ceo), first!.toLowerCase().replaceAll('-', ' ')));
    expect(await left(session.accessToken)).toBe(1);
    expect(await entriesOf(h, ceo.companyId, 'recovery_code_used')).toMatchObject([{ actor_id: ceo.userId, metadata: { remaining: 1 } }]);
    expect((await entriesOf(h, ceo.companyId, 'session_started'))[0]!.metadata).toMatchObject({ method: 'recovery_code' });
    expectError(await recover(await gate.challenge(ceo), first!), 'CODE_INCORRECT');
    const create = { email: 'third.g2.167@gate.example.invalid', displayName: 'Gate', role: 'ceo', currentPassword: FIXTURE_PASSWORD, code: second! };
    expectError(await gate.post('/users', create, { token: session.accessToken }), 'CODE_INCORRECT');
    expect(await left(session.accessToken)).toBe(1);
  });

  it('G2-167: a recovery code starts one replacement, and no second', async () => {
    const ceo = await newUser(h, 'ceo');
    const [code] = await seedRecoveryCodes(h, ceo, 2);
    const { accessToken } = await signInAs(h, ceo);
    const replace = () => gate.post('/me/two-factor/replace', { currentPassword: FIXTURE_PASSWORD, recoveryCode: code }, { token: accessToken });
    expect((await replace()).status).toBe(200);
    expectError(await replace(), 'CODE_INCORRECT');
  });

  it.each(['regeneration', 'reset'] as const)('G2-167: an old recovery code is dead after a %s', async (cause) => {
    const actor = await ceoActor(h);
    const pm = await newUser(h, 'pm', { companyId: actor.user.companyId });
    const [code] = await seedRecoveryCodes(h, pm);
    const proof = { currentPassword: FIXTURE_PASSWORD, code: gate.code() };
    const res =
      cause === 'regeneration'
        ? await gate.post('/me/two-factor/recovery-codes', proof, { token: (await signInAs(h, pm)).accessToken })
        : await gate.post(`/users/${pm.userId}/two-factor/reset`, proof, { token: actor.token });
    expect(res.status).toBe(cause === 'regeneration' ? 200 : 204);
    gate.clock.advanceSteps();
    if (cause === 'regeneration') {
      expectError(await recover(await gate.challenge(pm), code!), 'CODE_INCORRECT');
      return;
    }
    expect((await h.ownerQuery('SELECT revoked_at IS NOT NULL AS revoked FROM identity.recovery_codes WHERE user_id = $1', [pm.userId])).rows).toEqual([{ revoked: true }]);
    expect((await gate.login(pm.email)).body.data).toEqual({ next: 'set_up_by_email' });
    // Set up again, so that sign-in asks for a code once more: the old recovery code is not one.
    const setupToken = await seedLinkToken(h, pm);
    const begun = await gate.post('/two-factor/setup', { setupToken, password: FIXTURE_PASSWORD });
    const secret = base32Decode(begun.body.data.secret as string);
    sessionOf(await gate.post('/two-factor/setup/confirm', { setupToken, password: FIXTURE_PASSWORD, code: gate.code(secret) }));
    gate.clock.advanceSteps();
    expectError(await recover(await gate.challenge(pm), code!), 'CODE_INCORRECT');
  });

  it('G2-167: the fifth wrong recovery code ends the challenge, and none is a code failure', async () => {
    const ceo = await newUser(h, 'ceo');
    const [code] = await seedRecoveryCodes(h, ceo);
    const challenge = await gate.challenge(ceo);
    for (let i = 0; i < 5; i += 1) expectError(await recover(challenge, 'AAAA-AAAA-AAAA-AAAA'), 'CODE_INCORRECT');
    expectError(await recover(challenge, code!), 'INVALID_CHALLENGE');
    expect((await authenticatorRow(h, ceo.userId))!.failures).toBe(0);
    sessionOf(await recover(await gate.challenge(ceo), code!));
  });
});
