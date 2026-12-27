/**
 * G2-80 to G2-94, G2-98, G2-199: asking for a link, sending it through the real worker, and using it. Spec: 4.7, 5.6,
 * 6.3, 7.1, 7.2, 8.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { TEST_APP_ORIGIN } from '../../support/keys.ts';
import { bounded, pollUntil } from '../../support/latch.ts';
import { drainOutbox, waitUntilDue } from '../../support/outbox-helpers.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { lifecycle } from '../../support/phase1/tenant-script.ts';
import type { RecordingEmail } from '../../support/phase2/email.ts';
import { expectError, gateApp, refreshCookie, start, type Gate } from '../../support/phase2/http.ts';
import { identityModules, identityWorker } from '../../support/phase2/identity-app.ts';
import {
  authenticatorRow, entriesOf, eventsOfType, liveSessions, newUser, seedLinkToken, sessionsOf, writesNothing,
} from '../../support/phase2/seed.ts';
import { attemptRow, setAttemptRow } from '../../support/phase2/state.ts';
import { addressLines, identityArgs, ok } from '../../support/phase2/identity-script.ts';
import { aCeo, again, deliver, resetBlockSeconds, tokensOf, userRow, type Ceo } from '../../support/phase2/users-api.ts';
import { signInAs, type SeededUser } from '../../support/users.ts';

const ACCEPTED = { message: 'If the address has an account, a link will be sent.' };
const NEW_PASSWORD = 'a password chosen by the link';

describe('links', () => {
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
    gate.email.clear();
    // the process bucket of the reset route refills on the injected clock
    gate.clock.advance(120_000);
  });

  const reset = (email: string) => gate.post('/password-reset', { email });
  const setPassword = (token: string, password = NEW_PASSWORD) => gate.post('/password-reset/confirm', { token, password });
  const post = (actor: Ceo, path: string, body?: unknown) => gate.post(path, body, { token: actor.token });
  const resets = async (user: SeededUser) =>
    (await eventsOfType(h, user.companyId, 'PasswordLinkRequested')).filter((e) => e.payload.userId === user.userId);
  const messagesTo = (email: RecordingEmail, to: string) => email.sent.filter((m) => m.to === to);
  const unknownAddress = (): string => `nobody.${randomUUID()}@gate.example.invalid`;
  /** A request of the reset route with its 5-minute hold over, delivered. */
  const requestAndDeliver = async (user: SeededUser): Promise<void> => {
    await resetBlockSeconds(h, user.email);
    expect((await reset(user.email)).status).toBe(202);
    await deliver(h, worker, user.companyId);
  };

  it.each([
    ['an active user', () => newUser(h, 'pm'), 1],
    ['an invited user', () => newUser(h, 'pm', { status: 'invited' }), 1],
    ['an archived user', () => newUser(h, 'pm', { status: 'deactivated' }), 0],
    ['a user of a suspended tenant', async () => newUser(h, 'pm', { companyId: await freshCompany(h, { status: 'suspended', users: false }) }), 0],
  ] as const)('G2-80: a reset for %s answers as for anyone, with an event only where allowed', async (_name, make, events) => {
    const user = await make();
    const res = await reset(user.email);
    expect([res.status, res.body.data]).toEqual([202, ACCEPTED]);
    expect((await resets(user)).map((e) => e.payload)).toEqual(events === 1 ? [{ userId: user.userId, purpose: 'reset' }] : []);
  });

  it('G2-80: an unknown address answers the same', async () => {
    const before = await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM intelligence.event_outbox');
    const res = await reset(unknownAddress());
    expect([res.status, res.body.data]).toEqual([202, ACCEPTED]);
    expect((await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM intelligence.event_outbox')).rows).toEqual(before.rows);
  });

  it('G2-81: a second request within 5 minutes and a sixth in a day write no event, and touch no other count', async () => {
    const user = await newUser(h, 'pm');
    await reset(user.email);
    await reset(user.email);
    expect(await resets(user)).toHaveLength(1);
    for (let i = 2; i <= 5; i += 1) {
      await resetBlockSeconds(h, user.email);
      await reset(user.email);
      expect(await resets(user)).toHaveLength(i);
    }
    await resetBlockSeconds(h, user.email);
    expect((await reset(user.email)).status).toBe(202);
    expect(await resets(user)).toHaveLength(5);
    expect([await attemptRow(h, user.email, 'sign_in'), await attemptRow(h, user.email, 'invitation')]).toEqual([undefined, undefined]);
    await setAttemptRow(h, user.email, 'reset', { count: 5, windowStartedSecondsAgo: 86_401 });
    await reset(user.email);
    expect(await resets(user)).toHaveLength(6);
  });

  it('G2-82: one message of the right kind; only hashes are stored; a second send supersedes the first', async () => {
    const user = await newUser(h, 'pm');
    await requestAndDeliver(user);
    expect(messagesTo(gate.email, user.email).map((m) => m.kind)).toEqual(['reset']);
    const first = gate.email.linkToken(user.email);
    const random = first.split('.')[1]!;
    const stored = await h.ownerQuery<{ row: string; hashed: boolean }>(
      'SELECT t::text AS row, token_hash = $2 AS hashed FROM identity.password_tokens t WHERE user_id = $1',
      [user.userId, createHash('sha256').update(Buffer.from(random, 'base64url')).digest()],
    );
    expect(stored.rows.map((r) => [r.hashed, r.row.includes(random)])).toEqual([[true, false]]);

    await requestAndDeliver(user);
    expect((await tokensOf(h, user.userId)).map((t) => t.superseded)).toEqual([true, false]);
    expectError(await setPassword(first), 'INVALID_LINK');
    expect((await setPassword(gate.email.linkToken(user.email))).status).toBeLessThan(300);
  });

  it('G2-82: a reset asked for an invited user sends an invitation that lasts 72 hours', async () => {
    const user = await newUser(h, 'pm', { status: 'invited' });
    await requestAndDeliver(user);
    expect(messagesTo(gate.email, user.email).map((m) => m.kind)).toEqual(['invitation']);
    expect(await tokensOf(h, user.userId)).toEqual([{ purpose: 'invitation', used: false, superseded: false, hours: 72 }]);
  });

  it('G2-83: the link comes from the configured origin, whatever the request headers say', async () => {
    const user = await newUser(h, 'pm');
    const res = await gate
      .post('/password-reset', { email: user.email }, { origin: null })
      .set('Host', 'evil.example.invalid')
      .set('X-Forwarded-Host', 'evil.example.invalid')
      .set('X-Forwarded-Proto', 'http')
      .set('X-Forwarded-For', '203.0.113.9');
    expect(res.status).toBe(202);
    await deliver(h, worker, user.companyId);
    const message = messagesTo(gate.email, user.email)[0]!;
    expect(message.kind).toBe('reset');
    expect(message.kind !== 'sign_in_code' && message.link.startsWith(`${TEST_APP_ORIGIN}/set-password#token=`)).toBe(true);
  });

  it('G2-84: with no provider: one INFO line, no token, the event delivered', async () => {
    const user = await newUser(h, 'pm');
    await reset(user.email);
    const bare = await h.createTestWorker({ modules: identityModules() });
    h.logs.clear();
    await deliver(h, bare, user.companyId);
    await bare.stop();
    const lines = h.logs.atLevel('INFO').map((line) => JSON.stringify(line)).filter((line) => line.includes(user.userId));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('reset');
    expect(await tokensOf(h, user.userId)).toEqual([]);
    const events = await h.ownerQuery<{ status: string }>('SELECT status FROM intelligence.event_outbox WHERE company_id = $1', [user.companyId]);
    expect(events.rows).toEqual([{ status: 'delivered' }]);
  });

  const outbox = async (companyId: string) =>
    (await h.ownerQuery<{ event_id: string; status: string; last_error: string | null }>(
      'SELECT event_id, status, last_error FROM intelligence.event_outbox WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1',
      [companyId],
    )).rows[0]!;

  it.each(['quotes the address and link', 'throws a string', 'rejects after the time limit'] as const)(
    'G2-85: a send that %s writes nothing, keeps the earlier link, and the retry sends a new one',
    async (how) => {
      const user = await newUser(h, 'pm');
      await requestAndDeliver(user);
      const earlier = await tokensOf(h, user.userId);
      const first = gate.email.linkToken(user.email);

      await resetBlockSeconds(h, user.email);
      await reset(user.email);
      const unhandled: unknown[] = [];
      const seen = (reason: unknown) => void unhandled.push(reason);
      process.on('unhandledRejection', seen);
      let quoted = '';
      gate.email.mode = 'fail';
      gate.email.failure = (message) => {
        quoted = message.kind === 'sign_in_code' ? '' : `gate-transport ${message.to} ${message.link}`;
        if (how === 'throws a string') return quoted;
        return Object.assign(new Error(quoted, { cause: quoted }), { name: quoted, code: quoted });
      };
      const late = how === 'rejects after the time limit' ? gate.email.hold(60_000) : undefined;
      try {
        await bounded(worker.worker.runOnce(), 45_000, 'the failing send');
        const row = await outbox(user.companyId);
        expect(row.status).toBe('failed');
        for (const secret of [user.email, 'gate-transport', '#token=']) expect(row.last_error).not.toContain(secret);
        expect(await tokensOf(h, user.userId)).toEqual(earlier);
        late?.release();
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(unhandled).toEqual([]);

        gate.email.clear();
        await waitUntilDue(h, row.event_id);
        await deliver(h, worker, user.companyId);
      } finally {
        late?.release();
        process.off('unhandledRejection', seen);
      }
      const second = gate.email.linkToken(user.email);
      expect(second).not.toBe(first);
      expect((await tokensOf(h, user.userId)).map((t) => t.superseded)).toEqual([true, false]);
    },
    90_000,
  );

  /** Runs `during` while the worker's send to the user is held. */
  const whileSending = async (user: SeededUser, during: () => Promise<void>): Promise<void> => {
    const latch = gate.email.hold();
    const run = worker.worker.runOnce();
    try {
      await bounded(latch.reached);
      await during();
    } finally {
      latch.release();
      await run;
    }
    await deliver(h, worker, user.companyId);
  };

  const quickly = async (send: () => PromiseLike<Response>): Promise<Response> => {
    const from = performance.now();
    const res = await send();
    expect(performance.now() - from).toBeLessThan(1000);
    return res;
  };

  it('G2-86, G2-87: while a send is held, a reset by the earlier link, a role change and an archive each answer at once', async () => {
    const actor = await aCeo(h);
    const user = await newUser(h, 'pm', { companyId: actor.companyId });
    const earlier = await seedLinkToken(h, user, { purpose: 'reset' });
    await reset(user.email);
    await whileSending(user, async () => {
      expect((await quickly(() => setPassword(earlier))).status).toBeLessThan(300);
      expect((await quickly(() => post(actor, `/users/${user.userId}/role`, { role: 'worker', ...again(gate) }))).status).toBe(200);
      expect((await quickly(() => post(actor, `/users/${user.userId}/deactivate`))).status).toBe(200);
    });
    gate.clock.advanceSteps();
    expect(messagesTo(gate.email, user.email)).toHaveLength(1);
    expect((await tokensOf(h, user.userId)).filter((t) => !t.used && !t.superseded)).toEqual([]);
  });

  it('G2-87: the address changed while the send is held: no token is written', async () => {
    const user = await newUser(h, 'pm', { status: 'invited' });
    await reset(user.email);
    await whileSending(user, async () => {
      await h.ownerQuery(`UPDATE identity.sign_in_addresses SET email = 'changed.' || email WHERE user_id = $1`, [user.userId]);
    });
    expect(messagesTo(gate.email, user.email)).toHaveLength(1);
    expect(await tokensOf(h, user.userId)).toEqual([]);
  });

  it('G2-93: a password set while an invitation send is held: no token is written', async () => {
    const user = await newUser(h, 'worker', { status: 'invited' });
    const earlier = await seedLinkToken(h, user, { purpose: 'invitation' });
    await reset(user.email);
    await whileSending(user, async () => {
      expect((await setPassword(earlier)).status).toBe(204);
    });
    expect((await tokensOf(h, user.userId)).map((t) => t.used)).toEqual([true]);
  });

  it('G2-86: an address correction answers within 1 second while a send is held', async () => {
    const user = await newUser(h, 'pm', { status: 'invited' });
    const next = `corrected.${randomUUID()}@gate.example.invalid`;
    await reset(user.email);
    await whileSending(user, async () => {
      const from = performance.now();
      await ok(identityArgs('correct-address', { company: user.companyId, user: user.userId, reason: 'ticket' }), addressLines(next));
      // A script opens its own pool first, so the bound is the send's: far less than the hold.
      expect(performance.now() - from).toBeLessThan(1000);
    });
    expect((await userRow(h, user.userId)).email).toBe(next);
  });

  it.each([['ceo', 200], ['pm', 200], ['worker', 204]] as const)('G2-88: an invitation activates a %s and signs nobody in', async (role, status) => {
    const user = await newUser(h, role, { status: 'invited' });
    const res = await setPassword(await seedLinkToken(h, user, { purpose: 'invitation' }));
    expect(res.status).toBe(status);
    if (status === 200) expect(res.body.data).toEqual({ next: 'two_factor_setup', setupToken: expect.any(String) });
    expect(refreshCookie(res)).toBeUndefined();
    expect(await sessionsOf(h, user.userId)).toEqual([]);
    expect(await userRow(h, user.userId)).toMatchObject({ status: 'active' });
    expect((await userRow(h, user.userId)).activated_at).not.toBeNull();
    const [entry] = await entriesOf(h, user.companyId, 'password_set');
    expect(entry).toMatchObject({ actor_id: user.userId, source_object_id: user.userId, previous_value: { status: 'invited' }, new_value: { status: 'active' } });
  });

  it('G2-88: a reset replaces the hash, ends the sessions, clears the block, keeps the authenticator and signs nobody in', async () => {
    const user = await newUser(h, 'pm');
    await signInAs(h, user);
    await setAttemptRow(h, user.email, 'sign_in', { count: 5, windowStartedSecondsAgo: 60, blockedForSeconds: 600 });
    const before = { hash: (await userRow(h, user.userId)).password_hash, authenticator: await authenticatorRow(h, user.userId) };
    const res = await setPassword(await seedLinkToken(h, user, { purpose: 'reset' }));
    expect(res.status).toBe(204);
    expect(refreshCookie(res)).toBeUndefined();
    expect(await liveSessions(h, user.userId)).toEqual([]);
    expect((await userRow(h, user.userId)).password_hash).not.toBe(before.hash);
    expect(await authenticatorRow(h, user.userId)).toEqual(before.authenticator);
    const row = await attemptRow(h, user.email, 'sign_in');
    expect([row?.failure_count ?? 0, row?.blocked_until ?? null]).toEqual([0, null]);
    const [entry] = await entriesOf(h, user.companyId, 'password_reset_completed');
    expect(entry!.metadata.revokedSessions).toBe(1);
    expect((await eventsOfType(h, user.companyId, 'SessionRevoked')).map((e) => e.payload))
      .toEqual([{ userId: user.userId, sessionId: null, reason: 'password_reset', count: 1 }]);
    expect((await gate.login(user.email, NEW_PASSWORD)).body.data.next).toBe('code');
  });

  // ---- 89 -------------------------------------------------------------------------------------------------------

  const BAD_LINKS: Array<[string, (user: SeededUser) => Promise<string>, number]> = [
    ['malformed', async () => 'not-a-link-token', 0],
    ['unknown', async (user) => `${user.companyId}.${'A'.repeat(43)}`, 0],
    ['a real token with another company\'s id in front', async (user) => {
      const token = await seedLinkToken(h, user, { purpose: 'reset' });
      return `${await freshCompany(h, { users: false })}.${token.split('.')[1]}`;
    }, 0],
    ['used', async (user) => {
      const token = await seedLinkToken(h, user, { purpose: 'reset' });
      await h.ownerQuery('UPDATE identity.password_tokens SET used_at = now() WHERE user_id = $1', [user.userId]);
      return token;
    }, 0],
    ['superseded', async (user) => {
      const token = await seedLinkToken(h, user, { purpose: 'reset' });
      await h.ownerQuery('UPDATE identity.password_tokens SET superseded_at = now() WHERE user_id = $1', [user.userId]);
      return token;
    }, 0],
    ['expired', (user) => seedLinkToken(h, user, { purpose: 'reset', ageSeconds: 3600, expiresInSeconds: -60 }), 0],
    ['a set-up token', (user) => seedLinkToken(h, user, { purpose: 'two_factor' }), 0],
    ['for a user archived since', async (user) => {
      await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [user.userId]);
      return seedLinkToken(h, user, { purpose: 'reset' });
    }, 1],
    ['for an address changed since', async (user) => seedLinkToken(h, user, { purpose: 'reset', address: `old.${user.email}` }), 1],
  ];

  it.each(BAD_LINKS)('G2-89: a link that is %s is INVALID_LINK and writes nothing', async (_name, make, hashes) => {
    const user = await newUser(h, 'worker');
    const token = await make(user);
    gate.engine.clear();
    await writesNothing(h, [user.companyId], async () => expectError(await setPassword(token), 'INVALID_LINK'));
    expect([gate.engine.hashed(), gate.engine.compared.length]).toEqual([hashes, 0]);
  });

  it('G2-90: two uses of one link at once: one 204 and one INVALID_LINK', async () => {
    const user = await newUser(h, 'worker');
    const token = await seedLinkToken(h, user, { purpose: 'reset' });
    // Both are held at the hashing, so both have found the link unused before either writes.
    const latch = gate.engine.hold();
    const sent = [start(setPassword(token)), start(setPassword(token))];
    try {
      await pollUntil(async () => latch.waiterCount === 2, { label: 'both uses at the password engine' });
    } finally {
      latch.release();
    }
    const answers = await Promise.all(sent);
    gate.engine.clear();
    expect(answers.map((r) => r.status).sort()).toEqual([204, 400]);
    expectError(answers.find((r) => r.status === 400)!, 'INVALID_LINK');
  });

  it('G2-91: a suspended tenant\'s link is TENANT_SUSPENDED and stays unused, and works after reactivation', async () => {
    const user = await newUser(h, 'worker');
    const token = await seedLinkToken(h, user, { purpose: 'reset' });
    await lifecycle('suspend', user.companyId);
    await writesNothing(h, [user.companyId], async () => expectError(await setPassword(token), 'TENANT_SUSPENDED'));
    await lifecycle('reactivate', user.companyId);
    expect((await setPassword(token)).status).toBe(204);
  });

  it('G2-92: a request for a suspended company sends nothing and is handled; after reactivation a new one sends', async () => {
    const user = await newUser(h, 'pm');
    await reset(user.email);
    await lifecycle('suspend', user.companyId);
    await deliver(h, worker, user.companyId);
    expect(messagesTo(gate.email, user.email)).toEqual([]);
    expect(await tokensOf(h, user.userId)).toEqual([]);
    await lifecycle('reactivate', user.companyId);
    await requestAndDeliver(user);
    expect(messagesTo(gate.email, user.email)).toHaveLength(1);
  });

  it('G2-94: create, cancel, create for one address: the second create is INVITATION_LIMIT with nothing written', async () => {
    const actor = await aCeo(h);
    const email = unknownAddress();
    const create = () => post(actor, '/users', { displayName: 'Gate Again', email, role: 'worker' });
    const first = await create();
    expect(first.status).toBe(201);
    expect((await post(actor, `/users/${first.body.data.userId}/deactivate`)).status).toBe(200);
    await writesNothing(h, [actor.companyId], async () => expectError(await create(), 'INVITATION_LIMIT'));
    await setAttemptRow(h, email, 'invitation', { count: 1, windowStartedSecondsAgo: 301, blockedForSeconds: -1 });
    expect((await create()).status).toBe(201);
  });

  it('G2-199: an invitation left past its expiry is sent again, and the old one is superseded', async () => {
    const actor = await aCeo(h);
    const user = await newUser(h, 'worker', { companyId: actor.companyId, status: 'invited' });
    await seedLinkToken(h, user, { purpose: 'invitation', ageSeconds: 73 * 3600, expiresInSeconds: -3600 });
    expect((await post(actor, `/users/${user.userId}/invitation`)).status).toBe(202);
    await deliver(h, worker, actor.companyId);
    expect((await tokensOf(h, user.userId)).map((t) => t.superseded)).toEqual([true, false]);
    expect((await setPassword(gate.email.linkToken(user.email))).status).toBe(204);
  });

  it('G2-98: signed-out requests do not use up the CEO\'s allowance, nor the other way round', async () => {
    const actor = await aCeo(h);
    const email = unknownAddress();
    const ask = async () => {
      await h.ownerQuery(
        `UPDATE identity.sign_in_attempts SET blocked_until = clock_timestamp() - interval '1 second' WHERE purpose = 'reset'`,
      );
      expect((await reset(email)).status).toBe(202);
    };
    for (let i = 0; i < 5; i += 1) await ask();
    const made = await post(actor, '/users', { displayName: 'Gate Allowance', email, role: 'worker' });
    expect(made.status).toBe(201);
    const userId = made.body.data.userId as string;
    await setAttemptRow(h, email, 'invitation', { count: 1, windowStartedSecondsAgo: 301, blockedForSeconds: -1 });
    expect((await post(actor, `/users/${userId}/invitation`)).status).toBe(202);
    const events = async () => (await eventsOfType(h, actor.companyId, 'PasswordLinkRequested')).filter((e) => e.payload.purpose === 'reset').length;
    await ask();
    expect(await events()).toBe(0);

    // The invitation allowance used up, a reset request of an invited user still counts for itself.
    const invited = await newUser(h, 'worker', { companyId: actor.companyId, status: 'invited' });
    await setAttemptRow(h, invited.email, 'invitation', { count: 5, windowStartedSecondsAgo: 3600 });
    expect((await reset(invited.email)).status).toBe(202);
    expect(await resets(invited)).toHaveLength(1);
  });
});
