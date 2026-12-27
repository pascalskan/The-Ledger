/**
 * G2-173 to G2-178, G2-181, G2-188, G2-189, G2-195, G2-213: bringing back an archived person. Spec: 4.14, 5.7, 6, 7.1,
 * 8, D-23. G2-179 is a platform and module test.
 */
import { addressLines, identity as runIdentity, identityArgs, ok, refused } from '../../support/phase2/identity-script.ts';
import { randomUUID } from 'node:crypto';
import type { Response, Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as identity from '../../../modules/identity/index.ts';
import { bind, type ModuleRegistration, type PortToken } from '../../../platform/testing/index.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { bounded } from '../../support/latch.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { seededRuns, waitForLockWaiters, holdRowLock } from '../../support/phase1/race.ts';
import { expectError, gateApp, start, type Gate } from '../../support/phase2/http.ts';
import { identityWorker } from '../../support/phase2/identity-app.ts';
import {
  auditOf, authenticatorRow, entriesOf, eventsOf, eventsOfType, newUser, seedChallenge, seedLinkToken, seedRecoveryCodes,
  setFailures, writesNothing,
} from '../../support/phase2/seed.ts';
import { LOCK_GUARD } from '../../support/phase2/races.ts';
import { setAttemptRow } from '../../support/phase2/state.ts';
import { base32Decode } from '../../support/phase2/totp.ts';
import { aCeo, again, deliver, userRow, type Ceo } from '../../support/phase2/users-api.ts';
import { FIXTURE_PASSWORD, signInAs, type SeededUser } from '../../support/users.ts';

const P = FIXTURE_PASSWORD;
const NEW_PASSWORD = 'a password chosen after the return';

describe('reactivation', () => {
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
  });

  const post = (actor: Ceo, path: string, body?: unknown) => gate.post(path, body, { token: actor.token });
  const get = (actor: Ceo, path: string) => gate.get(path, { token: actor.token });
  const colleague = (actor: Ceo, role: SeededUser['role'], status: SeededUser['status'] = 'deactivated') =>
    newUser(h, role, { companyId: actor.companyId, status });
  /** Reactivates with the password and a code, and moves the clock a step on. */
  const reactivate = async (actor: Ceo, userId: string, role: SeededUser['role'], extra: object = {}): Promise<Response> => {
    const res = await post(actor, `/users/${userId}/reactivate`, { role, ...extra, ...again(gate) });
    gate.clock.advanceSteps();
    return res;
  };
  const setPassword = (token: string) => gate.post('/password-reset/confirm', { token, password: NEW_PASSWORD });
  /** The link the reactivation asked for, sent by the worker. */
  const newLink = async (user: SeededUser): Promise<string> => {
    await deliver(h, worker, user.companyId);
    return gate.email.linkToken(user.email);
  };
  const address = (): string => `moved.${randomUUID()}@gate.example.invalid`;

  /** A project manager with everything that lets a person in, archived and reactivated by the routes. */
  const returned = async () => {
    const actor = await aCeo(h);
    const user = await colleague(actor, 'pm', 'active');
    const activatedAt = (await userRow(h, user.userId)).activated_at;
    const session = await signInAs(h, user);
    const [recoveryCode] = await seedRecoveryCodes(h, user);
    const link = await seedLinkToken(h, user, { purpose: 'reset' });
    const challenge = await seedChallenge(h, user);
    expect((await post(actor, `/users/${user.userId}/deactivate`)).status).toBe(200);
    const res = await reactivate(actor, user.userId, 'pm');
    expect([res.status, res.body.data.userId, res.body.data.status, res.body.data.role]).toEqual([200, user.userId, 'invited', 'pm']);
    return { actor, user, activatedAt, session, recoveryCode: recoveryCode!, link, challenge };
  };

  /** The new link, a password and a new authenticator. */
  const setUpAgain = async (user: SeededUser) => {
    const set = await setPassword(await newLink(user));
    expect([set.status, set.body.data?.next]).toEqual([200, 'two_factor_setup']);
    const setupToken = set.body.data.setupToken as string;
    const begun = await gate.post('/two-factor/setup', { setupToken, password: NEW_PASSWORD });
    expect(begun.status).toBe(200);
    const secret = base32Decode(begun.body.data.secret as string);
    const done = await gate.post('/two-factor/setup/confirm', { setupToken, password: NEW_PASSWORD, code: gate.code(secret) });
    expect(done.status).toBe(200);
    gate.clock.advanceSteps();
    return secret;
  };

  type Returned = Awaited<ReturnType<typeof returned>>;
  const OLD: Array<[string, (r: Returned) => Promise<void>]> = [
    ['password', async (r) => expectError(await gate.login(r.user.email, P), 'INVALID_CREDENTIALS')],
    ['access token', async (r) => expectError(await gate.me(r.session.accessToken), 'UNAUTHENTICATED')],
    ['refresh cookie', async (r) => expectError(await gate.refresh(r.session.refreshToken), 'UNAUTHENTICATED')],
    ['set-password link', async (r) => expectError(await setPassword(r.link), 'INVALID_LINK')],
    ['challenge', async (r) => expectError(await gate.post('/login/code', { challenge: r.challenge.token, code: gate.code() }), 'INVALID_CHALLENGE')],
    ['authenticator code', async (r) => {
      await setUpAgain(r.user);
      const res = await gate.login(r.user.email, NEW_PASSWORD);
      expectError(await gate.post('/login/code', { challenge: res.body.data.challenge, code: gate.code() }), 'CODE_INCORRECT');
    }],
    ['recovery code', async (r) => {
      await setUpAgain(r.user);
      const res = await gate.login(r.user.email, NEW_PASSWORD);
      expectError(await gate.post('/login/code', { challenge: res.body.data.challenge, recoveryCode: r.recoveryCode }), 'CODE_INCORRECT');
    }],
  ];

  it.each(OLD)('G2-173: after reactivation the old %s is refused', async (_what, check) => {
    await check(await returned());
  });

  it('G2-173: the old access token and refresh cookie stay refused once the person has set up again', async () => {
    const r = await returned();
    await setUpAgain(r.user);
    // the account is active again: only the sessions' own end refuses these
    expectError(await gate.me(r.session.accessToken), 'UNAUTHENTICATED');
    expectError(await gate.refresh(r.session.refreshToken), 'UNAUTHENTICATED');
  });

  it('G2-173: the new link sets a password and two-factor sign-in; activated_at stays and the entry is password_set', async () => {
    const r = await returned();
    const secret = await setUpAgain(r.user);
    expect((await userRow(h, r.user.userId)).activated_at).toEqual(r.activatedAt);
    expect((await userRow(h, r.user.userId)).status).toBe('active');
    expect(await entriesOf(h, r.user.companyId, 'password_set')).toHaveLength(1);
    expect(await entriesOf(h, r.user.companyId, 'password_reset_completed')).toEqual([]);
    await gate.signIn(r.user, NEW_PASSWORD, secret);
  });

  it.each(['pm', 'worker'] as const)('G2-174: reactivating a %s at the same address and role needs both, and can change both', async (role) => {
    const actor = await aCeo(h);
    const user = await colleague(actor, role);
    const send = (body: object) => post(actor, `/users/${user.userId}/reactivate`, { role, ...body });
    const options = { actor: actor.user.userId };
    for (const [body, code] of [
      [{ code: gate.code() }, 'PASSWORD_REQUIRED'],
      [{ currentPassword: P }, 'CODE_REQUIRED'],
      [{ currentPassword: 'not the fixture password', code: gate.code() }, 'PASSWORD_INCORRECT'],
      [{ currentPassword: P, code: gate.wrong() }, 'CODE_INCORRECT'],
    ] as const) {
      await writesNothing(h, [actor.companyId], async () => expectError(await send(body), code), options);
    }
    expect((await userRow(h, user.userId)).status).toBe('deactivated');

    const other = role === 'pm' ? 'worker' : 'pm';
    const email = address();
    const res = await reactivate(actor, user.userId, other, { email });
    expect([res.status, res.body.data.role, res.body.data.email, res.body.data.status]).toEqual([200, other, email, 'invited']);
  });

  it('G2-174: an unknown or an active target answers with no password work', async () => {
    const actor = await aCeo(h);
    const active = await colleague(actor, 'pm', 'active');
    gate.engine.clear();
    const body = { role: 'pm', currentPassword: 'not the fixture password', code: '000000' };
    await writesNothing(h, [actor.companyId], async () => {
      expectError(await post(actor, `/users/${randomUUID()}/reactivate`, body), 'NOT_FOUND');
      expectError(await post(actor, `/users/${active.userId}/reactivate`, body), 'NOT_ARCHIVED');
    });
    expect(gate.engine.compared).toEqual([]);
  });

  it.each([
    ['active', (actor: Ceo) => colleague(actor, 'pm', 'active')],
    ['invited', (actor: Ceo) => colleague(actor, 'pm', 'invited')],
    ['a cancelled invitation, its address released', async (actor: Ceo) => {
      const user = await colleague(actor, 'pm', 'invited');
      expect((await post(actor, `/users/${user.userId}/deactivate`)).status).toBe(200);
      return user;
    }],
  ])('G2-175: a user who is %s is NOT_ARCHIVED to reactivate and to check', async (_what, make) => {
    const actor = await aCeo(h);
    const user = await make(actor);
    await writesNothing(h, [actor.companyId], async () => {
      expectError(await post(actor, `/users/${user.userId}/reactivate`, { role: 'pm', ...again(gate) }), 'NOT_ARCHIVED');
      expectError(await get(actor, `/users/${user.userId}/reactivation`), 'NOT_ARCHIVED');
    }, { actor: actor.user.userId });
    gate.clock.advanceSteps();
  });

  it('G2-175: a reactivated person archived again before the password is set keeps the address', async () => {
    const r = await returned();
    expect((await post(r.actor, `/users/${r.user.userId}/deactivate`)).status).toBe(200);
    expect(await userRow(h, r.user.userId)).toMatchObject({ status: 'deactivated', released: false });
  });

  it('G2-176: a reactivated CEO does not count as an active CEO until the password is set', async () => {
    const actor = await aCeo(h);
    const back = await colleague(actor, 'ceo');
    expect((await reactivate(actor, back.userId, 'ceo')).status).toBe(200);
    const demote = () => post(actor, `/users/${actor.user.userId}/role`, { role: 'pm', ...again(gate) });
    expectError(await demote(), 'LAST_ACTIVE_CEO');
    expect((await setPassword(await newLink(back))).status).toBe(200);
    expect((await demote()).status).toBe(200);
    gate.clock.advanceSteps();
  });

  // ---- 177: races -----------------------------------------------------------------------------------------------

  const reactivation = (actor: Ceo, user: SeededUser): Test => post(actor, `/users/${user.userId}/reactivate`, { role: 'pm', ...again(gate) });

  it.each(['the first first', 'the second first'])('G2-177: two reactivations, %s, held: one 200 and one NOT_ARCHIVED', async (order) => {
    const one = await aCeo(h);
    const two = await aCeo(h, one.companyId);
    const user = await colleague(one, 'pm');
    const actors = order === 'the first first' ? [one, two] : [two, one];
    const lock = await holdRowLock(h, LOCK_GUARD, [one.companyId]);
    const sent: Array<Promise<Response>> = [];
    try {
      for (const [i, actor] of actors.entries()) {
        sent.push(start(reactivation(actor, user)));
        await waitForLockWaiters(h, i + 1);
      }
    } finally {
      await lock.release();
    }
    const [first, second] = await Promise.all(sent);
    expect(first!.status).toBe(200);
    expectError(second!, 'NOT_ARCHIVED');
    expect(await entriesOf(h, one.companyId, 'user_reactivated')).toHaveLength(1);
    gate.clock.advanceSteps();
  });

  // Against an archived target the other side answers from a read that takes no lock (nothing to write), so it cannot
  // queue behind the reactivation. It is run while the reactivation is held, and again after it has committed.
  interface Other {
    send(actor: Ceo, user: SeededUser): Test;
    /** Its answer to the archived account, and to the reactivated one; and what the second leaves. */
    early: number;
    late: number;
    leaves: { status: string; role: string };
  }
  const AGAINST: Array<[string, Other]> = [
    ['an archive', { send: (actor, user) => post(actor, `/users/${user.userId}/deactivate`), early: 200, late: 200, leaves: { status: 'deactivated', role: 'pm' } }],
    ['a change of role', {
      send: (actor, user) => post(actor, `/users/${user.userId}/role`, { role: 'worker', ...again(gate) }), early: 409, late: 200,
      leaves: { status: 'invited', role: 'worker' },
    }],
    ['a sign-in', { send: (_actor, user) => gate.login(user.email), early: 401, late: 401, leaves: { status: 'invited', role: 'pm' } }],
  ];
  const stateOf = async (userId: string) => {
    const { status, role } = await userRow(h, userId);
    return { status, role };
  };

  it.each(AGAINST)('G2-177: %s while the reactivation is held answers for the archived account and changes nothing', async (_name, other) => {
    const one = await aCeo(h);
    const two = await aCeo(h, one.companyId);
    const user = await colleague(one, 'pm');
    const lock = await holdRowLock(h, LOCK_GUARD, [one.companyId]);
    let back: ReturnType<typeof start>;
    let rest: Response;
    try {
      back = start(reactivation(one, user));
      await waitForLockWaiters(h, 1);
      rest = await start(other.send(two, user));
    } finally {
      await lock.release();
    }
    expect([(await back).status, rest.status]).toEqual([200, other.early]);
    expect(await stateOf(user.userId)).toEqual({ status: 'invited', role: 'pm' });
    gate.clock.advanceSteps();
  });

  it.each(AGAINST)('G2-177: %s after the reactivation has committed acts on the invited account', async (_name, other) => {
    const one = await aCeo(h);
    const two = await aCeo(h, one.companyId);
    const user = await colleague(one, 'pm');
    expect((await reactivation(one, user)).status).toBe(200);
    expect((await other.send(two, user)).status).toBe(other.late);
    expect(await stateOf(user.userId)).toEqual(other.leaves);
    gate.clock.advanceSteps();
  });

  it('G2-177: a sign-in that read the archived account, the reactivation committing before it answers: 401 and no challenge', async () => {
    const actor = await aCeo(h);
    const user = await colleague(actor, 'pm');
    const latch = gate.engine.hold();
    const signIn = start(gate.login(user.email));
    try {
      await bounded(latch.reached);
      gate.engine.clear(); // later jobs pass; the sign-in stays held
      expect((await reactivation(actor, user)).status).toBe(200);
    } finally {
      latch.release();
    }
    expectError(await signIn, 'INVALID_CREDENTIALS');
    expect((await h.ownerQuery('SELECT 1 FROM identity.sign_in_challenges WHERE user_id = $1', [user.userId])).rowCount).toBe(0);
    expect(await stateOf(user.userId)).toEqual({ status: 'invited', role: 'pm' });
    gate.clock.advanceSteps();
  });

  it.each(AGAINST)('G2-177: a reactivation against %s, 20 seeded interleavings: one outcome each, no deadlock', async (name, other) => {
    await seededRuns('G2-177', 20, async (prng) => {
      const one = await aCeo(h);
      const two = await aCeo(h, one.companyId);
      const user = await colleague(one, 'pm');
      const swapped = prng.next() < 0.5;
      const sends = [() => reactivation(one, user), () => other.send(two, user)];
      if (swapped) sends.reverse();
      const answers = await Promise.all(sends.map((send) => start(send())));
      const [back, rest] = swapped ? [answers[1]!, answers[0]!] : [answers[0]!, answers[1]!];
      expect(back.status).toBe(200);
      expect([other.early, other.late]).toContain(rest.status);
      const state = await stateOf(user.userId);
      const done = (await auditOf(h, one.companyId)).map((e) => e.entry_type);
      if (name === 'an archive') {
        // both answers are 200: the entries say whether the archive found the account archived or invited
        expect(state).toEqual({ status: done.includes('user_deactivated') ? 'deactivated' : 'invited', role: 'pm' });
        if (done.includes('user_deactivated')) expect(done.indexOf('user_reactivated')).toBeLessThan(done.indexOf('user_deactivated'));
      } else if (name === 'a change of role') {
        expect(state).toEqual({ status: 'invited', role: rest.status === 200 ? 'worker' : 'pm' });
      } else {
        expect(state).toEqual(other.leaves);
      }
      gate.clock.advanceSteps();
    });
  }, 120_000);

  // ---- 178: the check -------------------------------------------------------------------------------------------

  it('G2-178: with no provider the check says unavailable for both, and writes nothing', async () => {
    const actor = await aCeo(h);
    const user = await colleague(actor, 'worker');
    await writesNothing(h, [actor.companyId], async () => {
      const res = await get(actor, `/users/${user.userId}/reactivation`);
      expect([res.status, res.body.data]).toEqual([
        200, { role: 'worker', email: user.email, work: { available: false }, equipment: { available: false } },
      ]);
    });
    for (const role of ['pm', 'worker'] as const) {
      const { accessToken } = await signInAs(h, await colleague(actor, role, 'active'));
      expectError(await gate.get(`/users/${user.userId}/reactivation`, { token: accessToken }), 'FORBIDDEN');
    }
  });

  it('G2-178: with providers the check gives their answer, and no rate reaches a log, an event or an entry', async () => {
    const RATE = '4242.4242';
    const list = <T>(items: T[]) => ({ items, truncated: false });
    const work = {
      profile: { type: 'worker', classification: 'Gate class', baseRate: RATE },
      assignments: list([{ assignmentId: randomUUID(), jobId: randomUUID(), jobName: 'Gate job', jobStatus: 'Gate finished', overrideRate: RATE }]),
      managedJobs: list([{ jobId: randomUUID(), name: 'Gate managed job', status: 'Gate on hold' }]),
      managedSites: list([]),
      openShift: null,
    };
    const equipment = { assetAssignments: list([{ assignmentId: randomUUID(), assetId: randomUUID(), name: 'Gate drill' }]), vans: list([]) };
    const ports = identity as unknown as { archivedWorkPort: PortToken<unknown>; archivedEquipmentPort: PortToken<unknown> };
    const provider: ModuleRegistration = {
      name: 'gate_work',
      providesPorts: [
        bind(ports.archivedWorkPort, () => ({ describe: async () => work })),
        bind(ports.archivedEquipmentPort, () => ({ describe: async () => equipment })),
      ],
    };
    const provided = await gateApp(h, { modules: (m) => [...m, provider] });
    const actor = await aCeo(h);
    const user = await colleague(actor, 'worker');
    h.logs.clear();
    await writesNothing(h, [actor.companyId], async () => {
      const res = await provided.get(`/users/${user.userId}/reactivation`, { token: actor.token });
      expect([res.status, res.body.data.work, res.body.data.equipment]).toEqual([200, { available: true, ...work }, { available: true, ...equipment }]);
    });
    expect(h.logs.lines().filter((line) => JSON.stringify(line).includes(RATE))).toEqual([]);
  });

  it('G2-188: reactivation clears again what was planted on the archived account', async () => {
    const actor = await aCeo(h);
    const user = await newUser(h, 'pm', { companyId: actor.companyId, status: 'deactivated', password: true, authenticator: true });
    await seedRecoveryCodes(h, user, 2);
    expect((await reactivate(actor, user.userId, 'pm')).status).toBe(200);
    expect(await userRow(h, user.userId)).toMatchObject({ password_hash: null, password_set_at: null });
    expect(await authenticatorRow(h, user.userId)).toMatchObject({ confirmed: false, pending: false, secret_box: null });
    expect((await h.ownerQuery('SELECT 1 FROM identity.recovery_codes WHERE user_id = $1 AND revoked_at IS NULL', [user.userId])).rowCount).toBe(0);
  });

  it('G2-189: over the invitation limit: 429, still archived and nothing written; after the time it works', async () => {
    const actor = await aCeo(h);
    const user = await colleague(actor, 'pm');
    await setAttemptRow(h, user.email, 'invitation', { count: 5, windowStartedSecondsAgo: 3600 });
    await writesNothing(h, [actor.companyId], async () => expectError(await reactivate(actor, user.userId, 'pm'), 'INVITATION_LIMIT'), {
      actor: actor.user.userId,
    });
    expect((await userRow(h, user.userId)).status).toBe('deactivated');
    await setAttemptRow(h, user.email, 'invitation', { count: 5, windowStartedSecondsAgo: 86_401 });
    expect((await reactivate(actor, user.userId, 'pm')).status).toBe(200);
  });

  // ---- 181: entries and events ----------------------------------------------------------------------------------

  it('G2-181: every two-factor and reactivation action writes its entry and event with exactly those keys, and no secret', async () => {
    const actor = await aCeo(h);
    const user = await newUser(h, 'pm', { companyId: actor.companyId, authenticator: false });
    const secrets: string[] = [];
    const id = user.userId;

    const setupToken = await seedLinkToken(h, user);
    const begun = await gate.post('/two-factor/setup', { setupToken, password: P });
    secrets.push(begun.body.data.secret as string);
    let secret = base32Decode(begun.body.data.secret as string);
    const confirmed = await gate.post('/two-factor/setup/confirm', { setupToken, password: P, code: gate.code(secret) });
    expect(confirmed.status).toBe(200);
    const token = confirmed.body.data.accessToken as string;
    secrets.push(...(confirmed.body.data.recoveryCodes as string[]));
    gate.clock.advanceSteps();

    const regenerated = await gate.post('/me/two-factor/recovery-codes', { currentPassword: P, code: gate.code(secret) }, { token });
    expect(regenerated.status).toBe(200);
    const codes = regenerated.body.data.recoveryCodes as string[];
    secrets.push(...codes);
    gate.clock.advanceSteps();

    const used = await gate.post('/login/code', { challenge: await gate.challenge(user), recoveryCode: codes[0] });
    expect(used.status).toBe(200);

    const replacing = await gate.post('/me/two-factor/replace', { currentPassword: P, code: gate.code(secret) }, { token });
    expect(replacing.status).toBe(200);
    secrets.push(replacing.body.data.secret as string);
    secret = base32Decode(replacing.body.data.secret as string);
    const replaced = await gate.post('/me/two-factor/replace/confirm', { code: gate.code(secret) }, { token });
    expect(replaced.status).toBe(200);
    secrets.push(...(replaced.body.data.recoveryCodes as string[]));
    gate.clock.advanceSteps();

    await setFailures(h, id, [60, 50, 40, 30]);
    const wrong = await gate.post('/login/code', { challenge: await gate.challenge(user), code: gate.wrong(secret) });
    expectError(wrong, 'CODE_INCORRECT');

    expect((await post(actor, `/users/${id}/two-factor/reset`, again(gate))).status).toBe(204);
    gate.clock.advanceSteps();
    expect((await post(actor, `/users/${id}/deactivate`)).status).toBe(200);
    expect((await reactivate(actor, id, 'worker')).status).toBe(200);

    // `requestId` is the writer's own (Phase 0), on every entry made for a request: not one of the row's keys.
    const keysOf = (of: object) => Object.keys(of).filter((key) => key !== 'requestId').sort();
    const metadata = async (type: string) => (await entriesOf(h, actor.companyId, type)).map((e) => keysOf(e.metadata as object));
    expect(await metadata('two_factor_enabled')).toEqual([[]]);
    expect(await metadata('recovery_codes_regenerated')).toEqual([[]]);
    expect(await metadata('recovery_code_used')).toEqual([['remaining']]);
    expect((await entriesOf(h, actor.companyId, 'recovery_code_used'))[0]!.metadata).toMatchObject({ remaining: 9 });
    expect(await metadata('two_factor_replaced')).toEqual([['method', 'revokedSessions']]);
    expect(await metadata('two_factor_locked')).toEqual([['window']]);
    expect(await metadata('two_factor_reset')).toEqual([['revokedSessions']]);
    expect((await entriesOf(h, actor.companyId, 'user_reactivated'))[0]).toMatchObject({
      actor_id: actor.user.userId, source_object_id: id,
      previous_value: { role: 'pm', status: 'deactivated' }, new_value: { role: 'worker', status: 'invited' },
    });
    expect(await metadata('user_reactivated')).toEqual([['addressChanged']]);
    expect((await entriesOf(h, actor.companyId, 'user_reactivated'))[0]!.metadata).toMatchObject({ addressChanged: false });

    const changes = await eventsOfType(h, actor.companyId, 'TwoFactorChanged');
    expect(changes.every((e) => Object.keys(e.payload).sort().join() === 'change,userId')).toBe(true);
    expect(changes.map((e) => e.payload.change).sort()).toEqual(
      ['enabled', 'locked', 'recovery_code_used', 'recovery_codes_regenerated', 'replaced', 'reset'],
    );
    expect((await eventsOfType(h, actor.companyId, 'UserReactivated')).map((e) => e.payload)).toEqual([{ userId: id, role: 'worker' }]);
    expect((await eventsOfType(h, actor.companyId, 'PasswordLinkRequested')).at(-1)!.payload).toEqual({ userId: id, purpose: 'invitation' });

    const written = JSON.stringify([await auditOf(h, actor.companyId), await eventsOf(h, actor.companyId)]);
    for (const value of secrets) expect(written.includes(value)).toBe(false);
  });

  // ---- 195: address history -------------------------------------------------------------------------------------

  it('G2-195: a changed address adds one row that GetUser shows, the same address in another case adds none', async () => {
    const actor = await aCeo(h);
    const user = await colleague(actor, 'worker');
    const email = address();
    expect((await reactivate(actor, user.userId, 'worker', { email })).status).toBe(200);
    const shown = await get(actor, `/users/${user.userId}`);
    expect(shown.body.data.addressHistory).toEqual([
      { previousEmail: user.email, newEmail: email, changedBy: actor.user.userId, changedAt: expect.any(String) },
    ]);

    expect((await post(actor, `/users/${user.userId}/deactivate`)).status).toBe(200);
    await setAttemptRow(h, email, 'invitation', { count: 1, windowStartedSecondsAgo: 301, blockedForSeconds: -1 });
    expect((await reactivate(actor, user.userId, 'worker', { email: email.toUpperCase() })).status).toBe(200);
    expect((await get(actor, `/users/${user.userId}`)).body.data.addressHistory).toHaveLength(1);

    const pm = await signInAs(h, await colleague(actor, 'pm', 'active'));
    expectError(await gate.get(`/users/${user.userId}`, { token: pm.accessToken }), 'FORBIDDEN');
    for (const text of ['UPDATE identity.address_history SET changed_at = now() WHERE user_id = $1', 'DELETE FROM identity.address_history WHERE user_id = $1']) {
      await expect(asRole(h, 'ledger_app', text, [user.userId])).resolves.toMatchObject({ ok: false, code: '42501' });
    }
    const written = JSON.stringify([await auditOf(h, actor.companyId), await eventsOf(h, actor.companyId), h.logs.lines()]);
    for (const value of [user.email, email]) expect(written.includes(value)).toBe(false);
  });

  const resetAllAttempts = async (email: string) => {
    await h.ownerQuery('DELETE FROM identity.sign_in_attempts WHERE address_hash = sha256(convert_to($1, \'UTF8\'))', [email]);
  };

  it('G2-195: correct-address adds one row with no actor, and the same address in another case adds none', async () => {
    const actor = await aCeo(h);
    const user = await newUser(h, 'pm', { companyId: actor.companyId, status: 'invited' });
    const next = address();
    const correct = (email: string) =>
      ok(identityArgs('correct-address', { company: actor.companyId, user: user.userId, reason: 'ticket' }), addressLines(email));
    await correct(next);
    const history = async () => (await get(actor, `/users/${user.userId}`)).body.data.addressHistory;
    expect(await history()).toEqual([{ previousEmail: user.email, newEmail: next, changedBy: null, changedAt: expect.any(String) }]);
    await resetAllAttempts(next);
    await correct(next.toUpperCase());
    expect(await history()).toHaveLength(1);
  });

  it('G2-180: an archived address at create-recovery-ceo and correct-address is ADDRESS_ARCHIVED, and nothing is written', async () => {
    const actor = await aCeo(h);
    const gone = await newUser(h, 'pm', { companyId: actor.companyId, status: 'deactivated' });
    const invited = await newUser(h, 'pm', { companyId: actor.companyId, status: 'invited' });
    await writesNothing(h, [actor.companyId], async () => {
      refused(await runIdentity(identityArgs('create-recovery-ceo', { company: actor.companyId, reason: 'ticket' }), ['Gate Recovery', gone.email, gone.email]), 'ADDRESS_ARCHIVED');
      refused(await runIdentity(identityArgs('correct-address', { company: actor.companyId, user: invited.userId, reason: 'ticket' }), addressLines(gone.email)), 'ADDRESS_ARCHIVED');
    });
    // twin: another address
    await ok(identityArgs('correct-address', { company: actor.companyId, user: invited.userId, reason: 'ticket' }), addressLines(address()));
  });

  // ---- 213: D-23 ------------------------------------------------------------------------------------------------

  /** Every row of every table of another module: all but Identity's own, the outbox and the migration record. */
  const elsewhere = async (): Promise<string[]> => {
    const tables = await h.ownerQuery<{ name: string }>(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
        WHERE schemaname NOT IN ('pg_catalog', 'information_schema', 'identity', 'drizzle')
          AND NOT (schemaname = 'intelligence' AND tablename = 'event_outbox') ORDER BY 1`,
    );
    const rows: string[] = [];
    for (const { name } of tables.rows) {
      const found = await h.ownerQuery<{ row: string }>(`SELECT t::text AS row FROM ${name} t`);
      rows.push(...found.rows.map((r) => `${name} ${r.row}`));
    }
    return rows;
  };

  it.each(['worker', 'pm'] as const)('G2-213: archiving and reactivating a %s updates and deletes no row of another module', async (role) => {
    const actor = await aCeo(h);
    const user = await colleague(actor, role, 'active');
    await signInAs(h, user);
    const before = await elsewhere();
    expect(before.length).toBeGreaterThan(0);
    expect((await post(actor, `/users/${user.userId}/deactivate`)).status).toBe(200);
    await deliver(h, worker, actor.companyId);
    expect((await reactivate(actor, user.userId, role)).status).toBe(200);
    await deliver(h, worker, actor.companyId);
    const after = new Set(await elsewhere());
    // rows may be added (the audit entries); none may change or go
    expect(before.filter((row) => !after.has(row))).toEqual([]);
  });
});
