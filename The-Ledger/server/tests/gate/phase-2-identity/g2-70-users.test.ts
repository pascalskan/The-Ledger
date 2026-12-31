/**
 * G2-60, G2-70 to G2-79: managing users, and no company's CEO reaching another's. Spec: 4.3, 4.14, 5.2, 5.6, 5.7, 6, 7.1, 8.
 */
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, recordStatements, type Harness } from '../../support/harness.ts';
import { marker } from '../../support/phase1/markers.ts';
import { expectError, gateApp, start, type Gate } from '../../support/phase2/http.ts';
import {
  challengesOf, entriesOf, eventsOfType, liveSessions, newUser, seedChallenge, seedLinkToken, seedRecoveryCodes, sessionsOf, writesNothing,
} from '../../support/phase2/seed.ts';
import { attemptRow, setAttemptRow } from '../../support/phase2/state.ts';
import { identityArgs, ok } from '../../support/phase2/identity-script.ts';
import { aCeo, again, expectUserShape, tokensOf, userRow, type Ceo } from '../../support/phase2/users-api.ts';
import { signInAs, type SeededUser } from '../../support/users.ts';

describe('users', () => {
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

  const post = (actor: Ceo, path: string, body?: unknown) => gate.post(path, body, { token: actor.token });
  const get = (actor: Ceo, path: string) => gate.get(path, { token: actor.token });
  const colleague = (actor: Ceo, role: SeededUser['role'], options: { status?: SeededUser['status']; everActivated?: boolean; email?: string } = {}) =>
    newUser(h, role, { companyId: actor.companyId, ...options });
  const fresh = (): string => `made.${randomUUID()}@gate.example.invalid`;
  const create = (actor: Ceo, email: string, role: SeededUser['role'] = 'worker', extra: object = {}) =>
    post(actor, '/users', { displayName: 'Gate Made Person', email, role, ...extra });

  /** `count` accounts as the API makes them (`created_by` set), or as a script does, made `secondsAgo`. Rows only. */
  const insertAccounts = async (actor: Ceo, count: number, secondsAgo: number, byApi = true) => {
    await h.ownerQuery(
      `WITH made AS (
         INSERT INTO identity.users (user_id, company_id, display_name, status, created_by, created_at)
         SELECT gen_random_uuid(), $1, 'Gate Counted', 'invited', $2::uuid, clock_timestamp() - make_interval(secs => $4)
           FROM generate_series(1, $3) RETURNING user_id, company_id
       ), roles AS (INSERT INTO identity.user_roles (company_id, user_id, role) SELECT company_id, user_id, 'worker' FROM made)
       INSERT INTO identity.sign_in_addresses (user_id, company_id, email)
       SELECT user_id, company_id, 'counted.' || replace(user_id::text, '-', '') || '@gate.example.invalid' FROM made`,
      [actor.companyId, byApi ? actor.user.userId : null, count, secondsAgo],
    );
  };

  it('G2-228: the two hundredth account of a day is made, the next is ACCOUNT_LIMIT until the oldest is a day old', async () => {
    const actor = await aCeo(h);
    const other = await aCeo(h);
    // What does not count: the script's, another company's, and those older than 24 hours.
    await insertAccounts(actor, 3, 60, false);
    await insertAccounts(other, 3, 60);
    await insertAccounts(actor, 3, 86_400 + 60);
    // The oldest of those that count has ten minutes left.
    await insertAccounts(actor, 1, 86_400 - 600);
    await insertAccounts(actor, 198, 3600);
    const madeAt = Date.now();
    expect((await create(actor, fresh())).status).toBe(201);
    let wait = 0;
    await writesNothing(h, [actor.companyId], async () => {
      const res = await create(actor, fresh());
      expectError(res, 'ACCOUNT_LIMIT');
      wait = Number(res.headers['retry-after']);
    });
    const passed = (Date.now() - madeAt) / 1000;
    expect(wait).toBeLessThanOrEqual(600);
    expect(wait).toBeGreaterThanOrEqual(Math.floor(600 - passed) - 1);

    // Once the oldest has aged: a company whose oldest is a minute past its day has room for one more.
    const later = await aCeo(h);
    await insertAccounts(later, 1, 86_400 + 60);
    await insertAccounts(later, 199, 3600);
    expect((await create(later, fresh())).status).toBe(201);
    expectError(await create(later, fresh()), 'ACCOUNT_LIMIT');
  }, 60_000);

  it('G2-70: creating a user makes an invited user with one role, an entry and two events of exactly those keys', async () => {
    const actor = await aCeo(h);
    const email = fresh();
    const res = await create(actor, email, 'pm');
    expect(res.status).toBe(201);
    expectUserShape(res.body.data);
    const { userId } = res.body.data as { userId: string };
    expect(res.body.data).toMatchObject({
      displayName: 'Gate Made Person', email, role: 'pm', status: 'invited', activatedAt: null, deactivatedAt: null, twoFactorEnabled: false,
    });
    const stored = await h.ownerQuery<{ created_by: string; roles: number }>(
      `SELECT created_by, (SELECT count(*)::int FROM identity.user_roles r WHERE r.user_id = u.user_id) AS roles FROM identity.users u WHERE user_id = $1`,
      [userId],
    );
    expect(stored.rows[0]).toEqual({ created_by: actor.user.userId, roles: 1 });
    const [entry] = await entriesOf(h, actor.companyId, 'user_created');
    expect(entry).toMatchObject({ actor_id: actor.user.userId, source_object_id: userId, previous_value: null, new_value: { role: 'pm', status: 'invited' } });
    expect((await eventsOfType(h, actor.companyId, 'UserCreated')).map((e) => e.payload)).toEqual([{ userId, role: 'pm' }]);
    expect((await eventsOfType(h, actor.companyId, 'PasswordLinkRequested')).map((e) => e.payload)).toEqual([{ userId, purpose: 'invitation' }]);
  });

  it('G2-71: an address in use is refused whoever holds it, in any letter case, and only an own archived account is named', async () => {
    const actor = await aCeo(h);
    const other = await aCeo(h);
    const mine = await colleague(actor, 'pm');
    const theirs = await colleague(other, 'pm');
    const mineArchived = await colleague(actor, 'pm', { status: 'deactivated' });
    const theirsArchived = await colleague(other, 'pm', { status: 'deactivated' });
    await writesNothing(h, [actor.companyId, other.companyId], async () => {
      for (const email of [mine.email, mine.email.toUpperCase(), theirs.email, theirsArchived.email]) {
        const res = await create(actor, email);
        expectError(res, 'ADDRESS_IN_USE');
        expect(res.body.error.details?.userId).toBeUndefined();
      }
      const res = await create(actor, mineArchived.email);
      expectError(res, 'ADDRESS_ARCHIVED');
      expect(res.body.error.details.userId).toBe(mineArchived.userId);
    });
    // Cancelling an invitation that was never accepted frees the address at once.
    const invited = await colleague(actor, 'pm', { status: 'invited' });
    expect((await post(actor, `/users/${invited.userId}/deactivate`)).status).toBe(200);
    expect((await create(actor, invited.email)).status).toBe(201);
  });

  it('G2-71: two creations of one address at once give one 201 and one 409, by ON CONFLICT and no unique violation', async () => {
    const recorded = recordStatements(h.pools.app);
    const watched = await gateApp(h, { db: recorded.pool });
    const actor = await aCeo(h);
    const other = await aCeo(h);
    const email = fresh();
    const send = (who: Ceo) => start(watched.post('/users', { displayName: 'Gate Twin', email, role: 'worker' }, { token: who.token }));
    h.logs.clear();
    const answers = await Promise.all([send(actor), send(other)]);
    expect(answers.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(recorded.statements.some((s) => /insert into .*sign_in_addresses[\s\S]*on conflict[\s\S]*do nothing/i.test(s))).toBe(true);
    expect(h.logs.lines().some((line) => /(?<![0-9A-Za-z-])23505(?![0-9A-Za-z-])/.test(JSON.stringify(line)))).toBe(false);
  });

  it.each([
    ['email', { email: 'not an address' }, 'Enter a valid email address.'],
    ['displayName', { displayName: 'Gate\u0007Name' }, 'This text contains characters that are not allowed.'],
    ['role', { role: 'owner' }, 'Choose a role.'],
  ] as const)('G2-72: an invalid %s is named with its sentence and nothing sent is echoed', async (field, change, sentence) => {
    const actor = await aCeo(h);
    const secret = marker('user-field');
    const value = Object.values(change)[0]!;
    const body = { displayName: 'Gate Made Person', email: fresh(), role: 'pm', [field]: field === 'displayName' ? `${value}${secret}` : `${secret} ${value}` };
    await writesNothing(h, [actor.companyId], async () => {
      const res = await post(actor, '/users', body);
      expectError(res, 'VALIDATION_ERROR');
      expect(res.body.error.details).toEqual({ [field]: [sentence] });
      expect(res.text).not.toContain(secret);
    });
  });

  it.each([
    ['short', 'Enter a password of at least 12 characters.'],
    ['x'.repeat(73), 'This password is too long.'],
  ])('G2-72: a password of the wrong length is refused with its sentence (%#)', async (password, sentence) => {
    const invited = await newUser(h, 'worker', { status: 'invited' });
    const token = await seedLinkToken(h, invited, { purpose: 'invitation' });
    await writesNothing(h, [invited.companyId], async () => {
      const res = await gate.post('/password-reset/confirm', { token, password });
      expectError(res, 'VALIDATION_ERROR');
      expect(res.body.error.details).toEqual({ password: [sentence] });
    });
  });

  it('G2-72: unknown keys and a missing body are refused', async () => {
    const actor = await aCeo(h);
    const secret = marker('user-key');
    await writesNothing(h, [actor.companyId], async () => {
      const unknown = await create(actor, fresh(), 'pm', { [secret]: secret });
      expectError(unknown, 'VALIDATION_ERROR');
      expect(unknown.text).not.toContain(secret);
      for (const body of [undefined, {}, []]) {
        const res = await post(actor, '/users', body);
        expectError(res, 'VALIDATION_ERROR');
        expect(res.body.error.details).toEqual({ body: ['Send the request details as JSON.'] });
      }
    });
  });

  it('G2-73: the list is in creation order, in pages, with archived users and cancelled invitations', async () => {
    const actor = await aCeo(h);
    await colleague(actor, 'pm');
    await colleague(actor, 'worker', { status: 'invited' });
    await colleague(actor, 'worker', { status: 'deactivated' });
    await colleague(actor, 'pm', { status: 'deactivated', everActivated: false });
    const expected = (await h.ownerQuery<{ user_id: string }>(
      'SELECT user_id FROM identity.users WHERE company_id = $1 ORDER BY created_at, user_id',
      [actor.companyId],
    )).rows.map((r) => r.user_id);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: Response = await get(actor, `/users?limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      expect(res.status).toBe(200);
      expect(res.body.pagination.limit).toBe(2);
      for (const user of res.body.data as Array<{ userId: string }>) {
        expectUserShape(user);
        seen.push(user.userId);
      }
      cursor = res.body.pagination.nextCursor as string | null;
      expect(res.body.pagination.hasMore).toBe(cursor !== null);
      pages += 1;
    } while (cursor !== null && pages < 10);
    expect(seen).toEqual(expected);
    expect(pages).toBe(3);

    const secret = marker('cursor');
    for (const [query, field] of [[`cursor=${secret}`, 'cursor'], ['limit=0', 'limit']] as const) {
      const res = await get(actor, `/users?${query}`);
      expectError(res, 'VALIDATION_ERROR');
      expect(Object.keys(res.body.error.details)).toEqual([field]);
      expect(res.text).not.toContain(secret);
    }
  });

  it('G2-74: the role already held writes nothing; a change ends the sessions, records old and new and emits both events', async () => {
    const actor = await aCeo(h);
    const target = await colleague(actor, 'pm');
    await signInAs(h, target);
    await signInAs(h, target);
    await writesNothing(h, [actor.companyId], async () => {
      const same = await post(actor, `/users/${target.userId}/role`, { role: 'pm' });
      expect([same.status, same.body.data.role]).toEqual([200, 'pm']);
    });
    const res = await post(actor, `/users/${target.userId}/role`, { role: 'worker', ...again(gate) });
    gate.clock.advanceSteps();
    expect([res.status, res.body.data.role]).toEqual([200, 'worker']);
    expect((await sessionsOf(h, target.userId)).map((s) => s.revoke_reason)).toEqual(['role_changed', 'role_changed']);
    const [entry] = await entriesOf(h, actor.companyId, 'user_role_changed');
    expect(entry).toMatchObject({ actor_id: actor.user.userId, source_object_id: target.userId, previous_value: { role: 'pm' }, new_value: { role: 'worker' } });
    expect(entry!.metadata.revokedSessions).toBe(2);
    expect((await eventsOfType(h, actor.companyId, 'UserRoleChanged')).map((e) => e.payload))
      .toEqual([{ userId: target.userId, previousRole: 'pm', newRole: 'worker' }]);
    expect((await eventsOfType(h, actor.companyId, 'SessionRevoked')).map((e) => e.payload))
      .toEqual([{ userId: target.userId, sessionId: null, reason: 'role_changed', count: 2 }]);
  });

  it('G2-75: archiving takes away everything that lets a person in, and holds the address', async () => {
    const actor = await aCeo(h);
    const target = await colleague(actor, 'pm');
    await signInAs(h, target);
    await seedRecoveryCodes(h, target, 2);
    await seedChallenge(h, target);
    await seedLinkToken(h, target, { purpose: 'reset' });
    expect((await post(actor, `/users/${target.userId}/deactivate`)).status).toBe(200);

    const user = await userRow(h, target.userId);
    expect(user).toMatchObject({ status: 'deactivated', released: false, password_hash: null, password_set_at: null });
    expect(user.deactivated_at).not.toBeNull();
    const authenticator = await h.ownerQuery<{ left: number; step: unknown }>(
      `SELECT num_nonnulls(secret_box, secret_nonce, key_id, confirmed_at, pending_box) AS left, last_used_step AS step
         FROM identity.authenticators WHERE user_id = $1`,
      [target.userId],
    );
    expect(authenticator.rows[0]).toEqual({ left: 0, step: null });
    const codes = await h.ownerQuery('SELECT 1 FROM identity.recovery_codes WHERE user_id = $1 AND revoked_at IS NULL', [target.userId]);
    expect(codes.rowCount).toBe(0);
    expect((await challengesOf(h, target.userId)).map((c) => c.ended)).toEqual([true]);
    expect((await tokensOf(h, target.userId)).map((t) => t.superseded)).toEqual([true]);
    expect(await liveSessions(h, target.userId)).toEqual([]);
    const [entry] = await entriesOf(h, actor.companyId, 'user_deactivated');
    expect(entry).toMatchObject({
      actor_id: actor.user.userId, source_object_id: target.userId, previous_value: { status: 'active' }, new_value: { status: 'deactivated' },
      metadata: { revokedSessions: 1, addressHeld: true },
    });
    expect((await eventsOfType(h, actor.companyId, 'UserDeactivated')).map((e) => e.payload)).toEqual([{ userId: target.userId }]);
    expect((await eventsOfType(h, actor.companyId, 'SessionRevoked')).map((e) => e.payload))
      .toEqual([{ userId: target.userId, sessionId: null, reason: 'deactivated', count: 1 }]);

    await writesNothing(h, [actor.companyId], async () => {
      expect((await post(actor, `/users/${target.userId}/deactivate`)).status).toBe(200);
      expectError(await post(actor, `/users/${target.userId}/role`, { role: 'worker' }), 'USER_DEACTIVATED');
    });
  });

  it('G2-75: cancelling an invitation that was never accepted releases the address', async () => {
    const actor = await aCeo(h);
    const target = await colleague(actor, 'pm', { status: 'invited' });
    expect((await post(actor, `/users/${target.userId}/deactivate`)).status).toBe(200);
    expect(await userRow(h, target.userId)).toMatchObject({ status: 'deactivated', released: true });
    expect((await entriesOf(h, actor.companyId, 'user_deactivated'))[0]!.metadata).toMatchObject({ addressHeld: false });
  });

  const ROLE_UPDATE = /^\s*update\s+"?identity"?\."?(users|user_roles)\b/i;

  it.each([
    ['demoting themselves', (actor: Ceo, g: Gate) => ({ path: `/users/${actor.user.userId}/role`, body: { role: 'pm', ...again(g) } })],
    ['archiving themselves', (actor: Ceo, g: Gate) => ({ path: `/users/${actor.user.userId}/deactivate`, body: again(g) })],
  ] as const)('G2-76: the only active CEO %s is refused by the use case, also with an invited second CEO', async (_name, act) => {
    const recorded = recordStatements(h.pools.app);
    const watched = await gateApp(h, { db: recorded.pool });
    const actor = await aCeo(h);
    const send = () => {
      const { path, body } = act(actor, watched);
      return watched.post(path, body, { token: actor.token });
    };
    for (const setUp of [async () => undefined, async () => void (await colleague(actor, 'ceo', { status: 'invited' }))]) {
      await setUp();
      recorded.clear();
      await writesNothing(h, [actor.companyId], async () => expectError(await send(), 'LAST_ACTIVE_CEO'), { actor: actor.user.userId });
      expect(recorded.statements.filter((s) => ROLE_UPDATE.test(s))).toEqual([]);
      watched.clock.advanceSteps();
    }
    await colleague(actor, 'ceo');
    recorded.clear();
    expect((await send()).status).toBe(200);
    expect(recorded.statements.some((s) => ROLE_UPDATE.test(s))).toBe(true);
  });

  it('G2-77: a resend records the request; someone not invited is NOT_INVITED even over the limit', async () => {
    const actor = await aCeo(h);
    const invited = await colleague(actor, 'pm', { status: 'invited' });
    expect((await post(actor, `/users/${invited.userId}/invitation`)).status).toBe(202);
    expect((await eventsOfType(h, actor.companyId, 'PasswordLinkRequested')).map((e) => e.payload)).toEqual([{ userId: invited.userId, purpose: 'invitation' }]);
    const [entry] = await entriesOf(h, actor.companyId, 'user_invitation_requested');
    expect(entry).toMatchObject({ actor_id: actor.user.userId, source_object_id: invited.userId });

    const active = await colleague(actor, 'pm');
    await setAttemptRow(h, active.email, 'invitation', { count: 5, windowStartedSecondsAgo: 60, blockedForSeconds: 240 });
    await writesNothing(h, [actor.companyId], async () => expectError(await post(actor, `/users/${active.userId}/invitation`), 'NOT_INVITED'));
  });

  it.each([
    ['within 5 minutes', { count: 1, windowStartedSecondsAgo: 100, blockedForSeconds: 200 }, 200],
    ['the sixth in a day', { count: 5, windowStartedSecondsAgo: 3600 }, 86_400 - 3600],
  ])('G2-78: a resend %s is INVITATION_LIMIT with the time left, and changes nothing', async (_name, row, left) => {
    const actor = await aCeo(h);
    const invited = await colleague(actor, 'pm', { status: 'invited' });
    await setAttemptRow(h, invited.email, 'invitation', row);
    await writesNothing(h, [actor.companyId], async () => {
      const res = await post(actor, `/users/${invited.userId}/invitation`);
      expectError(res, 'INVITATION_LIMIT');
      const after = Number(res.headers['retry-after']);
      expect([after <= left, after > left - 30]).toEqual([true, true]);
    });
    const second = await colleague(actor, 'pm', { status: 'invited' });
    expect((await post(actor, `/users/${second.userId}/invitation`)).status).toBe(202);
  });

  it('G2-78: creating a user counts once, so a resend right after it is refused', async () => {
    const actor = await aCeo(h);
    const email = fresh();
    const made = await create(actor, email);
    expect((await attemptRow(h, email, 'invitation'))!.failure_count).toBe(1);
    expectError(await post(actor, `/users/${made.body.data.userId}/invitation`), 'INVITATION_LIMIT');
  });

  it('G2-78: a resend-invitation by the script counts in the same row', async () => {
    const actor = await aCeo(h);
    const invited = await colleague(actor, 'pm', { status: 'invited' });
    await ok(identityArgs('resend-invitation', { company: actor.companyId, user: invited.userId }));
    expect((await attemptRow(h, invited.email, 'invitation'))!.failure_count).toBe(1);
    await writesNothing(h, [actor.companyId], async () => expectError(await post(actor, `/users/${invited.userId}/invitation`), 'INVITATION_LIMIT'));
  });

  it.each(['ceo', 'pm', 'worker'] as const)('G2-79: /me returns the five fields of a %s', async (role) => {
    const user = await newUser(h, role);
    const { accessToken } = await signInAs(h, user);
    const res = await gate.me(accessToken);
    expect([res.status, res.body.data]).toEqual([
      200,
      { userId: user.userId, companyId: user.companyId, role, displayName: user.displayName, twoFactorEnabled: role !== 'worker' },
    ]);
  });

  // ---- 60: another company --------------------------------------------------------------------------------------

  type Route = (actor: Ceo, id: string) => PromiseLike<Response>;
  const ON_A_USER: Array<[string, Route, number, SeededUser['status']]> = [
    ['read', (a, id) => get(a, `/users/${id}`), 200, 'active'],
    ['change of role', (a, id) => post(a, `/users/${id}/role`, { role: 'worker', ...again(gate) }), 200, 'active'],
    ['archive', (a, id) => post(a, `/users/${id}/deactivate`), 200, 'active'],
    ['reactivation check', (a, id) => get(a, `/users/${id}/reactivation`), 200, 'deactivated'],
    ['reactivation', (a, id) => post(a, `/users/${id}/reactivate`, { role: 'pm', ...again(gate) }), 200, 'deactivated'],
    ['two-factor reset', (a, id) => post(a, `/users/${id}/two-factor/reset`, again(gate)), 204, 'active'],
    ['session revoke', (a, id) => post(a, `/users/${id}/sessions/revoke`), 204, 'active'],
    ['invitation', (a, id) => post(a, `/users/${id}/invitation`), 202, 'invited'],
  ];

  it.each(ON_A_USER)('G2-60: the %s of another company\'s user is 404, as for an unknown id', async (_name, act, ok, status) => {
    const a = await aCeo(h);
    const b = await aCeo(h);
    const target = await colleague(b, 'pm', { status });
    const shape = (res: Response) => ({ status: res.status, code: res.body.error?.code, message: res.body.error?.message, details: res.body.error?.details });
    await writesNothing(h, [a.companyId, b.companyId], async () => {
      const theirs = await act(a, target.userId);
      expectError(theirs, 'NOT_FOUND');
      expect(shape(theirs)).toEqual(shape(await act(a, randomUUID())));
      expectError(await act(a, 'not-a-uuid'), 'NOT_FOUND');
    });
    expect((await act(b, target.userId)).status).toBe(ok);
    gate.clock.advanceSteps();
  });

  it('G2-60: the list never holds another company\'s user, with its cursor either', async () => {
    const a = await aCeo(h);
    const b = await aCeo(h);
    await colleague(b, 'pm');
    await colleague(a, 'pm');
    const theirCursor = (await get(b, '/users?limit=1')).body.pagination.nextCursor as string;
    const own = (await h.ownerQuery<{ user_id: string }>('SELECT user_id FROM identity.users WHERE company_id = $1', [a.companyId])).rows.map((r) => r.user_id);
    for (const query of ['', `?cursor=${encodeURIComponent(theirCursor)}`]) {
      const res = await get(a, `/users${query}`);
      expect(res.status).toBe(200);
      expect((res.body.data as Array<{ userId: string }>).filter((u) => !own.includes(u.userId))).toEqual([]);
    }
  });
});
