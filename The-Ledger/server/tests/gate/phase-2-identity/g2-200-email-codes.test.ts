/** G2-200 to G2-212, G2-214 to G2-219, G2-221, G2-222: the site worker's e-mailed code. Spec: 4.15, 5.5, 9.13. */
import type { Express, Request, Response as ExpressResponse } from 'express';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { noProviderEmailTransport } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded, pollUntil } from '../../support/latch.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import {
  BLOCKED_EMAIL_CODE, client, EMAIL_CODE_WRONG, expectError, gateApp, sessionOf, start, type Gate,
} from '../../support/phase2/http.ts';
import { identityApp, identityWorker } from '../../support/phase2/identity-app.ts';
import {
  auditOf, ceoActor, challengesOf, copyChallengeBox, emailRecords, entriesOf, eventsOf, eventsOfType, holdThenCommit, liveSessions, LOCK_USER,
  newUser, seedChallenge, seedLinkToken, sessionsOf, setEmailRecords, writesNothing,
} from '../../support/phase2/seed.ts';
import { identityArgs, ok } from '../../support/phase2/identity-script.ts';
import { ageEmailCodeSend, attemptRow, setAttemptRow } from '../../support/phase2/state.ts';
import { FIXTURE_PASSWORD, signInAs, type SeededUser } from '../../support/users.ts';
import { putFirst } from '../../support/outbox-helpers.ts';

describe('e-mailed codes', () => {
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
  const worker = () => newUser(h, 'worker');
  const submit = (challenge: string, code: string, app: Gate = gate) => app.post('/login/code', { challenge, code });
  const resend = (challenge: string, app: Gate = gate) => app.post('/login/code/resend', { challenge });
  const other = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
  const messagesTo = (user: SeededUser, app: Gate = gate) => app.email.sent.filter((m) => m.to === user.email);
  /** A worker's right password, and the challenge and code it gave. */
  const signedInHalf = async (user: SeededUser, app: Gate = gate) => {
    const challenge = await app.challenge(user);
    return { challenge, code: app.email.signInCode(user.email) };
  };
  const invalid = async (challenge: string, code = '123456') => {
    expectError(await submit(challenge, code), 'INVALID_CHALLENGE');
    expectError(await resend(challenge), 'INVALID_CHALLENGE');
  };
  const busy = (res: Response) => {
    expectError(res, 'EMAIL_UNAVAILABLE');
    expect(res.headers['retry-after']).toBe('60');
  };

  it('G2-200: the message holds the code, its lifetime and the two sentences, and nothing about the business; the row holds no code', async () => {
    const user = await worker();
    const res = await gate.login(user.email);
    expect(res.body.data).toEqual({ next: 'email_code', challenge: expect.any(String) });
    const sent = messagesTo(user);
    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    if (message.kind !== 'sign_in_code') throw new Error('gate: not a sign-in code');
    expect(message.code).toMatch(/^\d{6}$/);
    expect(message.subject).not.toContain(message.code);
    for (const part of [message.code, '10 minutes', 'Type it only into the sign-in screen. Nobody will ever ask you to send it or read it to them.', 'If you did not try to sign in, use Forgot password on the sign-in page.']) {
      expect(message.text).toContain(part);
    }
    const company = (await h.ownerQuery<{ name: string }>('SELECT name FROM tenant.companies WHERE company_id = $1', [user.companyId])).rows[0]!.name;
    for (const absent of [company, user.displayName, 'http', '#token=']) expect(message.text).not.toContain(absent);
    const row = await h.ownerQuery<{ text: string; box: number }>(
      'SELECT c::text AS text, octet_length(code_box) AS box FROM identity.sign_in_challenges c WHERE user_id = $1',
      [user.userId],
    );
    expect(row.rows[0]!.box).toBe(22);
    expect(row.rows[0]!.text).not.toContain(`,${message.code},`);
  });

  it('G2-201: a wrong code is counted and the right one still works, once', async () => {
    const user = await worker();
    const { challenge, code } = await signedInHalf(user);
    expectError(await submit(challenge, other(code)), 'CODE_INCORRECT', EMAIL_CODE_WRONG);
    expect((await emailRecords(h, user.userId)).failures).toBe(1);
    sessionOf(await submit(challenge, code));
    expectError(await submit(challenge, code), 'INVALID_CHALLENGE');
    expect(await sessionsOf(h, user.userId)).toHaveLength(1);
  });

  it('G2-202: a code 10 minutes old has expired; asking again works and ends it; after 30 minutes nothing is sent', async () => {
    const user = await worker();
    const old = await seedChallenge(h, user, { ageSeconds: 601, expiresInSeconds: -1 });
    expectError(await submit(old.token, old.code), 'CODE_EXPIRED');
    const res = await resend(old.token);
    expect(res.body.data).toEqual({ next: 'email_code', challenge: expect.any(String) });
    expectError(await submit(old.token, old.code), 'INVALID_CHALLENGE');
    sessionOf(await submit(res.body.data.challenge, gate.email.signInCode(user.email)));

    const late = await worker();
    const stale = await seedChallenge(h, late, { ageSeconds: 1801, expiresInSeconds: -1 });
    await writesNothing(h, [late.companyId], async () => expectError(await resend(stale.token), 'INVALID_CHALLENGE'));
    expect(messagesTo(late)).toEqual([]);
  });

  const locked = (res: Response) => expectError(res, 'TOO_MANY_ATTEMPTS', BLOCKED_EMAIL_CODE);

  it('G2-203: the sixth wrong-or-right code across two challenges is refused, recorded once, and nothing more is sent (G2-36)', async () => {
    const user = await worker();
    const one = await seedChallenge(h, user, { code: '111111' });
    const two = await seedChallenge(h, user, { code: '222222' });
    h.logs.clear();
    for (let i = 0; i < 5; i += 1) expectError(await submit((i % 2 ? one : two).token, '999999'), 'CODE_INCORRECT');
    locked(await submit(one.token, one.code));
    locked(await gate.login(user.email));
    locked(await resend(one.token));
    expect(messagesTo(user)).toEqual([]);
    expectError(await gate.login(user.email, WRONG), 'INVALID_CREDENTIALS');
    expect(await entriesOf(h, user.companyId, 'two_factor_locked')).toMatchObject([{ actor_id: user.userId, metadata: { window: 'short' } }]);
    expect((await eventsOfType(h, user.companyId, 'TwoFactorChanged')).map((e) => e.payload)).toEqual([{ userId: user.userId, change: 'locked' }]);
    expect(h.logs.atLevel('WARN').filter((l) => l.message === 'two_factor_limit_reached')).toHaveLength(1);
  });

  const month = (count: number) => Array.from({ length: count }, (_, i) => 86_400 + i * 3600);

  it.each([
    ['a password set by link', async (user: SeededUser) => {
      const token = await seedLinkToken(h, user, { purpose: 'reset' });
      expect((await gate.post('/password-reset/confirm', { token, password: P })).status).toBe(204);
    }],
    ["a CEO's reset", async (user: SeededUser) => {
      const actor = await ceoActor(h, user.companyId);
      const res = await gate.post(`/users/${user.userId}/two-factor/reset`, { currentPassword: P, code: gate.code() }, { token: actor.token });
      expect(res.status).toBe(204);
      expect(await entriesOf(h, user.companyId, 'two_factor_reset')).toHaveLength(1);
      gate.clock.advanceSteps();
    }],
    ["the operator's clear-block", async (user: SeededUser) => {
      await ok(identityArgs('clear-block', { company: user.companyId, user: user.userId }));
    }],
  ])('G2-203: with 30 failures in 30 days, %s lets the worker in', async (_name, remedy) => {
    const user = await worker();
    const held = await seedChallenge(h, user);
    await setEmailRecords(h, user.userId, { failures: month(30) });
    locked(await gate.login(user.email));
    locked(await submit(held.token, held.code)); // the right code too
    expect(await sessionsOf(h, user.userId)).toEqual([]);
    await remedy(user);
    await gate.signIn(user);
  });

  it('G2-203: twenty wrong codes at once add at most five', async () => {
    const user = await worker();
    const challenge = await seedChallenge(h, user);
    const answers = await Promise.all(Array.from({ length: 20 }, () => submit(challenge.token, '999999')));
    // Twenty at once may find no free connection, which is `503 SERVICE_BUSY` (Phase 0 change-log row 34): the request
    // got no further, though an earlier unit of it may have counted. That one answer is let through, known by the error
    // named in its own log line. Any other 503, a lock wait's too, is red. What the row proves holds either way: no more
    // than five guesses are judged or counted, and the fifth is the last.
    const busy = new Set(h.logs.atLevel('ERROR').filter((l) => JSON.stringify(l).includes('PoolBusyError')).map((l) => (l as { requestId?: string }).requestId));
    const judged = answers
      .filter((r) => !(r.status === 503 && busy.has(r.headers['x-request-id'])))
      .map((r) => `${r.status} ${r.body.error?.code}`);
    const wrong = judged.filter((t) => t === '403 CODE_INCORRECT').length;
    expect(judged.filter((t) => t !== '403 CODE_INCORRECT' && t !== '429 TOO_MANY_ATTEMPTS')).toEqual([]);
    const { failures } = await emailRecords(h, user.userId);
    expect(wrong).toBeLessThanOrEqual(Number(failures));
    expect(failures).toBeLessThanOrEqual(5);
    // With nothing busy it is exactly five and fifteen.
    if (judged.length === 20) expect([wrong, failures]).toEqual([5, 5]);
    for (let i = Number(failures); i < 5; i += 1) expectError(await submit(challenge.token, '999999'), 'CODE_INCORRECT');
    locked(await submit(challenge.token, '999999'));
    expect((await emailRecords(h, user.userId)).failures).toBe(5);
  });

  const hour = (count: number) => Array.from({ length: count }, (_, i) => 120 + i * 60);

  it.each([
    ['a second send within a minute', { sends: [30], lastSend: 30 }, 60],
    ['the sixth in an hour', { sends: hour(5), lastSend: 120 }, 3600],
    ['the eleventh in a day', { sends: Array.from({ length: 10 }, (_, i) => 7200 + i * 600), lastSend: 7200 }, 86_400],
  ])('G2-204: %s is refused at sign-in and at asking again, nothing is sent and the held code works', async (_name, records, most) => {
    const user = await worker();
    const held = await seedChallenge(h, user);
    await setEmailRecords(h, user.userId, records);
    for (const res of [await gate.login(user.email), await resend(held.token)]) {
      expectError(res, 'EMAIL_CODE_WAIT');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(most);
    }
    expect(messagesTo(user)).toEqual([]);
    expect((await attemptRow(h, user.email))?.failure_count ?? 0).toBe(0);
    expectError(await gate.login(user.email, WRONG), 'INVALID_CREDENTIALS');
    sessionOf(await submit(held.token, held.code));
  });

  it('G2-204: a send that goes is stored with the ones before it, after a resend', async () => {
    const user = await worker();
    const { challenge } = await signedInHalf(user);
    expect(await emailRecords(h, user.userId)).toMatchObject({ sends: 1, refunds: 0 });
    await ageEmailCodeSend(h, user.userId);
    expect((await resend(challenge)).status).toBe(200);
    expect(await emailRecords(h, user.userId)).toMatchObject({ sends: 2, refunds: 0, sent_lately: true });
  });

  it('G2-36: a send refused by a limit is logged as sign_in_code_not_sent with reason limit', async () => {
    const app = await gateApp(h);
    const user = await worker();
    await setEmailRecords(h, user.userId, { sends: [30], lastSend: 30 });
    h.logs.clear();
    expectError(await app.login(user.email), 'EMAIL_CODE_WAIT');
    expect(h.logs.atLevel('WARN').filter((l) => l.message === 'sign_in_code_not_sent')).toMatchObject([{ companyId: user.companyId, userId: user.userId, reason: 'limit' }]);
  });

  it('G2-202: the challenge of a real sign-in lasts 10 minutes', async () => {
    const user = await worker();
    await gate.challenge(user);
    const made = await h.ownerQuery<{ seconds: number }>(
      'SELECT extract(epoch FROM expires_at - created_at)::float8 AS seconds FROM identity.sign_in_challenges WHERE user_id = $1', [user.userId]);
    expect(made.rows).toEqual([{ seconds: 600 }]);
  });

  it('G2-205: the replaced code is dead once the new one is sent; another challenge still works', async () => {
    const user = await worker();
    const kept = await seedChallenge(h, user, { code: '333333' });
    const replaced = await seedChallenge(h, user, { code: '444444' });
    expect((await resend(replaced.token)).status).toBe(200);
    expectError(await submit(replaced.token, replaced.code), 'INVALID_CHALLENGE');
    sessionOf(await submit(kept.token, kept.code));
  });

  it('G2-205: asking again with an app challenge is refused and sends nothing', async () => {
    const ceo = await newUser(h, 'ceo');
    const challenge = await seedChallenge(h, ceo);
    await writesNothing(h, [ceo.companyId], async () => expectError(await resend(challenge.token), 'INVALID_CHALLENGE'));
    expect(messagesTo(ceo)).toEqual([]);
  });

  it.each([
    ['refuse', 0, 1],
    ['fail', 1, 0],
    ['stall', 1, 0],
  ] as const)('G2-206: a send that ends in %s answers 503, makes no session and leaves %i send counted', async (mode, sends, refunds) => {
    const app = await gateApp(h);
    const user = await worker();
    app.email.mode = mode;
    h.logs.clear();
    busy(await app.login(user.email));
    expect(messagesTo(user, app)).toHaveLength(1);
    expect(await sessionsOf(h, user.userId)).toEqual([]);
    expect(await emailRecords(h, user.userId)).toMatchObject({ sends, refunds, sent_lately: true });
    expect((await challengesOf(h, user.userId)).map((c) => c.ended)).toEqual([true]);
    // G2-36
    const reason = mode === 'refuse' ? 'refused' : 'unknown';
    expect(h.logs.atLevel('WARN').filter((l) => l.message === 'sign_in_code_not_sent')).toMatchObject([{ companyId: user.companyId, userId: user.userId, reason }]);
    app.email.mode = 'accept';
    expectError(await app.login(user.email), 'EMAIL_CODE_WAIT'); // the minute spacing holds
  }, 30_000);

  it('G2-206: after ten refunds in 24 hours a refused send stays counted', async () => {
    const app = await gateApp(h);
    const user = await worker();
    await setEmailRecords(h, user.userId, { refunds: hour(10) });
    app.email.mode = 'refuse';
    busy(await app.login(user.email));
    expect(await emailRecords(h, user.userId)).toMatchObject({ sends: 1, refunds: 10 });
  });

  it('G2-206: a failed resend leaves the old code working', async () => {
    const app = await gateApp(h);
    const user = await worker();
    const old = await seedChallenge(h, user);
    app.email.mode = 'fail';
    busy(await resend(old.token, app));
    sessionOf(await submit(old.token, old.code, app));
  });

  it("G2-207: with no e-mail service a worker is told so with nothing written; a CEO signs in as usual", async () => {
    const built = await identityApp(h, { email: { ...recordingEmail(), transport: noProviderEmailTransport } });
    const app = client(built);
    const user = await worker();
    h.logs.clear();
    await writesNothing(h, [user.companyId], async () => expectError(await app.login(user.email), 'EMAIL_NOT_SET_UP'), { counted: true });
    expect(h.logs.atLevel('WARN').filter((l) => l.message === 'sign_in_code_not_sent')).toMatchObject([{ userId: user.userId, reason: 'not_set_up' }]);
    expect((await attemptRow(h, user.email))?.failure_count ?? 0).toBe(0);
    expectError(await app.login(user.email, WRONG), 'INVALID_CREDENTIALS');
    expect(await challengesOf(h, user.userId)).toEqual([]);
    await app.signIn(await newUser(h, 'ceo'));
  });

  /** A worker's sign-in held at the send, on an app of its own. */
  const heldSend = async (user: SeededUser) => {
    const app = await gateApp(h);
    const latch = app.email.hold();
    const answer = start(app.login(user.email));
    await bounded(latch.reached);
    return { app, latch, answer };
  };

  it("G2-208: with one worker's send held, another signs in and the first is archived at once", async () => {
    const user = await worker();
    const actor = await ceoActor(h, user.companyId);
    const { app, latch, answer } = await heldSend(user);
    try {
      await gate.signIn(await worker());
      const archive = start(app.post(`/users/${user.userId}/deactivate`, undefined, { token: actor.token }));
      await expect(bounded(archive, 1000, 'deactivate')).resolves.toMatchObject({ status: 200 });
    } finally {
      latch.release();
    }
    await answer;
    expect((await challengesOf(h, user.userId)).map((c) => c.ended)).toEqual([true]);
  });

  /** What ends a live code, each by its route. */
  const ENDS: Array<[string, (user: SeededUser) => Promise<void>]> = [
    ['an archive', (user) => byCeo(user, 'deactivate', undefined)],
    ['a role change', (user) => byCeo(user, 'role', { role: 'pm' }, true)],
    ['a reactivation', async (user) => {
      await byCeo(user, 'deactivate', undefined);
      await byCeo(user, 'reactivate', { role: 'worker' }, true);
    }],
    ["the CEO's revoke", (user) => byCeo(user, 'sessions/revoke', undefined)],
    ['a two-factor reset', (user) => byCeo(user, 'two-factor/reset', {}, true)],
    ["the worker's own revoke-all", async (user) => {
      const { accessToken } = await signInAs(h, user);
      expect((await gate.post('/sessions/revoke-all', undefined, { token: accessToken })).status).toBe(204);
    }],
    ['a password set by link', async (user) => {
      const token = await seedLinkToken(h, user, { purpose: 'reset' });
      expect((await gate.post('/password-reset/confirm', { token, password: 'another fixture password' })).status).toBe(204);
    }],
  ];
  async function byCeo(user: SeededUser, path: string, body: object | undefined, proof = false) {
    const actor = await ceoActor(h, user.companyId);
    const sent = proof ? { ...body, currentPassword: P, code: gate.code() } : body;
    expect((await gate.post(`/users/${user.userId}/${path}`, sent, { token: actor.token })).status).toBeLessThan(300);
    gate.clock.advanceSteps();
  }

  it.each(ENDS)('G2-209: %s ends the code, an expired one too', async (_name, end) => {
    const user = await worker();
    const live = await seedChallenge(h, user);
    const expired = await seedChallenge(h, user, { ageSeconds: 700, expiresInSeconds: -1 });
    await end(user);
    await invalid(live.token, live.code);
    await invalid(expired.token, expired.code);
    expect((await challengesOf(h, user.userId)).map((c) => c.ended)).toEqual([true, true]);
    expect(messagesTo(user)).toEqual([]);
  });

  it("G2-209: a CEO's revoke of a worker with no session audits count 0, and a new sign-in ends no code", async () => {
    const user = await worker();
    const first = await seedChallenge(h, user);
    await gate.challenge(user);
    sessionOf(await submit(first.token, first.code));
    const second = await worker();
    await seedChallenge(h, second);
    await byCeo(second, 'sessions/revoke', undefined);
    expect(await entriesOf(h, second.companyId, 'session_revoked')).toMatchObject([{ metadata: { count: 0 } }]);
  });

  it('G2-210: a worker made a PM between the steps cannot finish with the code', async () => {
    const user = await worker();
    const { challenge, code } = await signedInHalf(user);
    await h.ownerQuery("UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [user.userId]);
    expectError(await submit(challenge, code), 'INVALID_CHALLENGE');
    expect((await gate.login(user.email)).body.data.next).toBe('set_up_by_email');
  });

  it.each([['ceo', 'email'], ['pm', 'email'], ['worker', 'app']] as const)('G2-210: a planted %s challenge of method %s is refused', async (role, method) => {
    const user = await newUser(h, role, { authenticator: true });
    const planted = await seedChallenge(h, user, { method });
    await writesNothing(h, [user.companyId], async () => {
      expectError(await submit(planted.token, method === 'email' ? planted.code : gate.code()), 'INVALID_CHALLENGE');
      if (method === 'email') expectError(await resend(planted.token), 'INVALID_CHALLENGE');
    });
    expect(messagesTo(user)).toEqual([]);
  });

  it.each(['the same worker', 'another worker'] as const)('G2-211: the sealed code of one challenge copied to another of %s does not open', async (whose) => {
    const user = await worker();
    const source = await seedChallenge(h, user);
    const target = whose === 'the same worker' ? user : await worker();
    const copy = await copyChallengeBox(h, source.challengeId, target);
    expect((await submit(copy, source.code)).status).toBe(500);
    expect(await sessionsOf(h, target.userId)).toEqual([]);
    sessionOf(await submit(source.token, source.code));
  });

  it('G2-211: no code is in a log, event, outbox row, audit entry or response, a failed send included', async () => {
    const app = await gateApp(h);
    const user = await worker();
    h.logs.clear();
    app.email.mode = 'fail';
    // The transport's error quotes the code in every part a log line could copy it from.
    app.email.failure = (message) => {
      const quoted = `code=${message.kind === 'sign_in_code' ? message.code : ''}`;
      return Object.assign(new Error(quoted, { cause: new Error(quoted) }), { name: quoted, code: quoted });
    };
    const failed = await app.login(user.email);
    app.email.mode = 'accept';
    await ageEmailCodeSend(h, user.userId);
    const res = await app.login(user.email);
    const codes = messagesTo(user, app).map((m) => (m.kind === 'sign_in_code' ? m.code : ''));
    expect(codes).toHaveLength(2);
    const stored = [await auditOf(h, user.companyId), await eventsOf(h, user.companyId), res.body, failed.body];
    const text = JSON.stringify(stored, (key, value: unknown) => (key === 'requestId' || /_id$|Id$/.test(key) ? undefined : value));
    // The failure was logged: without that the search of the logs proves nothing about it.
    expect(h.logs.atLevel('WARN').filter((l) => l.message === 'sign_in_code_not_sent')).toHaveLength(1);
    for (const code of codes) {
      expect(text).not.toMatch(new RegExp(`(?<![0-9a-f])${code}(?![0-9a-f])`));
      // The raw lines, so that `err.message` and `code=123456` are both seen. Digit boundaries keep times and ids out.
      expect(h.logs.everything().filter((line) => new RegExp(`(?<![0-9])${code}(?![0-9])`).test(line)).length).toBe(0);
    }
  });

  it.each(['invitation', 'reset'] as const)('G2-212: after the %s link sets the password, the code signs the worker in', async (purpose) => {
    const user = await newUser(h, 'worker', { status: purpose === 'invitation' ? 'invited' : 'active' });
    const token = await seedLinkToken(h, user, { purpose });
    const res = await gate.post('/password-reset/confirm', { token, password: P });
    expect([res.status, res.body]).toEqual([204, {}]);
    await gate.signIn(user);
  });

  it('G2-214: the same code twice at once, both held on the user lock, gives one session', async () => {
    const user = await worker();
    const challenge = await seedChallenge(h, user);
    const lock = await holdRowLock(h, LOCK_USER, [user.userId]);
    let answers;
    try {
      answers = [start(submit(challenge.token, challenge.code)), start(submit(challenge.token, challenge.code))];
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    const [a, b] = await Promise.all(answers);
    expect([a!.status, b!.status].sort()).toEqual([200, 401]);
    expect([a, b].find((r) => r!.status === 401)!.body.error.code).toBe('INVALID_CHALLENGE');
    expect(await sessionsOf(h, user.userId)).toHaveLength(1);
  });

  it.each(['sign-ins', 'resends'] as const)('G2-215: two %s at once send one message; the other waits', async (kind) => {
    const user = await worker();
    const held = await seedChallenge(h, user);
    const call = () => (kind === 'sign-ins' ? gate.login(user.email) : resend(held.token));
    const lock = await holdRowLock(h, LOCK_USER, [user.userId]);
    let answers;
    try {
      answers = [start(call()), start(call())];
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    const done = await Promise.all(answers);
    expect(done.map((r) => r.status).sort()).toEqual([200, 429]);
    expect(done.find((r) => r.status === 429)!.body.error.code).toBe('EMAIL_CODE_WAIT');
    expect(messagesTo(user)).toHaveLength(1);
  });

  it('G2-216: with a resend held the old code signs in; released, the resend ends its own challenge', async () => {
    const app = await gateApp(h);
    const user = await worker();
    const old = await seedChallenge(h, user);
    const latch = app.email.hold();
    const answer = start(resend(old.token, app));
    try {
      await bounded(latch.reached);
      sessionOf(await submit(old.token, old.code, app));
    } finally {
      latch.release();
    }
    expectError(await answer, 'INVALID_CHALLENGE');
    expect((await challengesOf(h, user.userId)).map((c) => c.ended)).toEqual([true, true]);
    expect(await sessionsOf(h, user.userId)).toHaveLength(1);
  });

  type Change = [string, (user: SeededUser) => [string, unknown[]], (user: SeededUser) => Promise<void>];
  const CHANGES: Change[] = [
    ['an archive', (u) => ["UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [u.userId]], (u) => byCeo(u, 'deactivate', undefined)],
    ['a role change', (u) => ["UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [u.userId]], (u) => byCeo(u, 'role', { role: 'pm' }, true)],
    ['a password set', (u) => ['UPDATE identity.credentials SET password_set_at = clock_timestamp() WHERE user_id = $1', [u.userId]], async (u) => {
      const token = await seedLinkToken(h, u, { purpose: 'reset' });
      expect((await gate.post('/password-reset/confirm', { token, password: P })).status).toBe(204);
    }],
  ];

  it.each(CHANGES)('G2-217: %s committed while the code step waits refuses it', async (_name, change) => {
    const user = await worker();
    const challenge = await seedChallenge(h, user);
    const lock = await holdThenCommit(h, LOCK_USER, [user.userId]);
    let answer;
    try {
      answer = start(submit(challenge.token, challenge.code));
      await waitForLockWaiters(h, 1);
      await lock.commit(change(user));
    } finally {
      await lock.release();
    }
    expectError(await answer, 'INVALID_CHALLENGE');
    expect(await sessionsOf(h, user.userId)).toEqual([]);
  });

  /** The route change and the code step, both held on the user's row, in this order. */
  const queuedOnUser = async (user: SeededUser, first: () => Promise<unknown>, second: () => Promise<unknown>) => {
    const lock = await holdRowLock(h, LOCK_USER, [user.userId]);
    const sent: Array<Promise<unknown>> = [];
    try {
      sent.push(first());
      await waitForLockWaiters(h, 1);
      sent.push(second());
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    return Promise.all(sent);
  };

  it.each(CHANGES)('G2-217: %s by its route first, then the code, both waiting: INVALID_CHALLENGE and no session', async (_name, _change, route) => {
    const user = await worker();
    const challenge = await seedChallenge(h, user);
    const [, answer] = await queuedOnUser(user, () => route(user), () => start(submit(challenge.token, challenge.code)));
    expectError(answer as Response, 'INVALID_CHALLENGE');
    expect(await sessionsOf(h, user.userId)).toEqual([]);
  });

  it.each(CHANGES)('G2-217: the code first, then %s, both waiting: a session, then revoked', async (_name, _change, route) => {
    const user = await worker();
    const challenge = await seedChallenge(h, user);
    const [answer] = await queuedOnUser(user, () => start(submit(challenge.token, challenge.code)), () => route(user));
    sessionOf(answer as Response);
    expect(await liveSessions(h, user.userId)).toEqual([]);
    expect(h.logs.everything().filter((line) => line.includes('40P01')).length).toBe(0);
  });

  const MEANWHILE: Array<[string, (user: SeededUser) => Promise<void>]> = [
    ["the CEO's revoke", (u) => byCeo(u, 'sessions/revoke', undefined)],
    ['an archive', (u) => byCeo(u, 'deactivate', undefined)],
    ['a role change', (u) => byCeo(u, 'role', { role: 'pm' }, true)],
  ];

  it.each(MEANWHILE)('G2-218: %s commits during a send that is then refused: 503, the challenge stays ended, never 500', async (_name, change) => {
    const user = await worker();
    const { app, latch, answer } = await heldSend(user);
    try {
      await change(user);
      app.email.mode = 'refuse';
    } finally {
      latch.release();
    }
    busy(await answer);
    expect((await challengesOf(h, user.userId)).map((c) => c.ended)).toEqual([true]);
    expect((await emailRecords(h, user.userId)).sends).toBe(0);
  });

  it.each(MEANWHILE)('G2-218: %s commits during a resend that is then sent: INVALID_CHALLENGE', async (_name, change) => {
    const user = await worker();
    const old = await seedChallenge(h, user);
    const app = await gateApp(h);
    const latch = app.email.hold();
    const answer = start(resend(old.token, app));
    try {
      await bounded(latch.reached);
      await change(user);
    } finally {
      latch.release();
    }
    expectError(await answer, 'INVALID_CHALLENGE');
    expect((await challengesOf(h, user.userId)).every((c) => c.ended)).toBe(true);
  });

  it.each(['a refused send', 'a sent resend'] as const)('G2-219: the client goes during %s: the unit after it still runs and logs no error of its own', async (kind) => {
    const built = await identityApp(h);
    let closed = 0;
    const wrapper = (req: Request, res: ExpressResponse) => {
      res.on('close', () => (closed += 1));
      built.app(req, res);
    };
    const app = client({ ...built, app: wrapper as unknown as Express });
    const user = await worker();
    const old = kind === 'a sent resend' ? await seedChallenge(h, user) : undefined;
    const latch = app.email.hold();
    const test = old === undefined ? app.login(user.email) : resend(old.token, app);
    const answer = start(test).catch(() => undefined);
    await bounded(latch.reached);
    h.logs.clear();
    const before = closed;
    test.abort();
    await pollUntil(async () => closed > before);
    if (old === undefined) app.email.mode = 'refuse';
    latch.release();
    await answer;
    await pollUntil(async () => (await challengesOf(h, user.userId)).some((c) => c.ended));
    if (old === undefined) await pollUntil(async () => (await emailRecords(h, user.userId)).sends === 0);
    else expectError(await submit(old.token, old.code), 'INVALID_CHALLENGE');
    // Only Phase 0's line for the refused send's own 503, which is written whether or not the client is still there.
    const expected = old === undefined ? [['Request failed', 'EMAIL_UNAVAILABLE']] : [];
    expect(h.logs.atLevel('ERROR').map((line) => [line.message, (line.err as { code?: string } | undefined)?.code])).toEqual(expected);
  });

  it.each([['suspended', 'TENANT_SUSPENDED'], ['terminated', 'TENANT_TERMINATED']] as const)(
    "G2-221: a %s company's live challenge is told so at the code step and at asking again, and nothing is sent",
    async (status, code) => {
      const user = await worker();
      const challenge = await seedChallenge(h, user);
      await h.ownerQuery(
        `UPDATE tenant.companies SET status = $2, lifecycle_version = lifecycle_version + 1, status_changed_at = now(),
                terminated_at = CASE WHEN $2 = 'terminated' THEN now() END WHERE company_id = $1`,
        [user.companyId, status],
      );
      await writesNothing(h, [user.companyId], async () => {
        expectError(await submit(challenge.token, challenge.code), code);
        expectError(await resend(challenge.token), code);
      });
      expect(messagesTo(user)).toEqual([]);
    },
  );

  it('G2-222: with every allowance used up and sign-in blocked, the CEO archives and reactivates, and the worker signs in', async () => {
    const user = await worker();
    await setEmailRecords(h, user.userId, { sends: hour(10), failures: month(30), lastSend: 120 });
    await setAttemptRow(h, user.email, 'reset', { count: 5, windowStartedSecondsAgo: 600 });
    await setAttemptRow(h, user.email, 'sign_in', { count: 5, windowStartedSecondsAgo: 60, blockedForSeconds: 800 });
    await byCeo(user, 'deactivate', undefined);
    await byCeo(user, 'reactivate', { role: 'worker' }, true);
    const delivery = await identityWorker(h, gate.email);
    await putFirst(h, { companyId: user.companyId });
    for (let i = 0; i < 30 && messagesTo(user).length === 0; i += 1) await delivery.worker.runOnce();
    await delivery.stop();
    const fresh = 'another fixture password';
    const res = await gate.post('/password-reset/confirm', { token: gate.email.linkToken(user.email), password: fresh });
    expect(res.status).toBe(204);
    await gate.signIn(user, fresh);
    expectError(await gate.login(user.email), 'INVALID_CREDENTIALS');
  });
});
