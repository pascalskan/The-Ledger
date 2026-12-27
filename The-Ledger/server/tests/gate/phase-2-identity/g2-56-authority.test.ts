/**
 * G2-56 to G2-58 and G2-61 to G2-65, G2-144: the password and code again, roles, and authority read from the database.
 * Spec: 4.5, 4.9, 4.12, 6.1, 6.3, 6.4; Phase 0 §4.11.5.
 * G2-148 is a module test (the tenant engineer's). G2-68 cannot import a module's internals either: it hands the
 * use cases their context through Identity's own router.
 */
import { identityArgs, ok } from '../../support/phase2/identity-script.ts';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Router } from 'express';
import request, { type Response, type Test } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { userAuthorityPort } from '../../../platform/index.ts';
import {
  bind, createExecutionContext, createSystemContext, type ExecutionContext, type ModuleRegistration, type UserAuthorityPort,
} from '../../../platform/testing/index.ts';
import { toCompanyId } from '../../../platform/system/index.ts';
import { createHarness, recordStatements, type Harness } from '../../support/harness.ts';
import { platformToken } from '../../support/keys.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { BLOCKED_SIGN_IN, expectError, gateApp, sessionOf, start, type Gate } from '../../support/phase2/http.ts';
import {
  auditOf, holdThenCommit, liveSessions, LOCK_GUARD_AND_USER, newUser, seedLinkToken, seedRecoveryCodes, writesNothing,
} from '../../support/phase2/seed.ts';
import { LOCK_GUARD } from '../../support/phase2/races.ts';
import { attemptRow } from '../../support/phase2/state.ts';
import { base32Decode } from '../../support/phase2/totp.ts';
import { aCeo, again, userRow, type Ceo } from '../../support/phase2/users-api.ts';
import { FIXTURE_PASSWORD, signInAs, type SeededUser } from '../../support/users.ts';

const P = FIXTURE_PASSWORD;
const WRONG = 'not the fixture password';
const CONFIGURATION = '/api/v1/tenant/configuration';
const NOT_SIGNED_IN = 'Authentication is required.';

describe('authority', () => {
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

  const credential = async (userId: string) =>
    (await h.ownerQuery<{ reentry_count: number; blocked: boolean }>(
      'SELECT reentry_count, reentry_blocked_until IS NOT NULL AS blocked FROM identity.credentials WHERE user_id = $1',
      [userId],
    )).rows[0]!;

  type Body = { currentPassword?: string; code?: string };
  interface Action {
    /** Sends the action with what 4.12 asks for. */
    send(body: Body): Test;
    /** The status of its success (6.1). */
    ok: number;
  }
  type Make = (actor: Ceo) => Promise<Action>;

  const post = (actor: Ceo, path: string, body: object = {}) => gate.post(path, body, { token: actor.token });
  const colleague = (actor: Ceo, role: SeededUser['role'], status: SeededUser['status'] = 'active') =>
    newUser(h, role, { companyId: actor.companyId, status });

  const ACTIONS: Array<[string, Make]> = [
    ['creating a CEO', async (actor) => {
      const email = `made.${randomUUID()}@gate.example.invalid`;
      return { ok: 201, send: (body) => post(actor, '/users', { displayName: 'Gate Made Ceo', email, role: 'ceo', ...body }) };
    }],
    ['changing a role', async (actor) => {
      const target = await colleague(actor, 'pm');
      return { ok: 200, send: (body) => post(actor, `/users/${target.userId}/role`, { role: 'worker', ...body }) };
    }],
    ['archiving a CEO', async (actor) => {
      const target = await colleague(actor, 'ceo');
      return { ok: 200, send: (body) => post(actor, `/users/${target.userId}/deactivate`, body) };
    }],
    ['reactivating a project manager', async (actor) => {
      const target = await colleague(actor, 'pm', 'deactivated');
      return { ok: 200, send: (body) => post(actor, `/users/${target.userId}/reactivate`, { role: 'pm', ...body }) };
    }],
    ['resetting two-factor sign-in', async (actor) => {
      const target = await colleague(actor, 'pm');
      return { ok: 204, send: (body) => post(actor, `/users/${target.userId}/two-factor/reset`, body) };
    }],
  ];

  it.each(ACTIONS)('G2-56: %s asks for the password and the code again', async (_name, make) => {
    const actor = await aCeo(h);
    const action = await make(actor);
    const options = { actor: actor.user.userId };
    const refused = async (body: Body, code: Parameters<typeof expectError>[1]) => {
      await writesNothing(h, [actor.companyId], async () => expectError(await action.send(body), code), options);
    };

    gate.engine.clear();
    await refused({ code: gate.code() }, 'PASSWORD_REQUIRED');
    await refused({ currentPassword: P }, 'CODE_REQUIRED');
    expect(gate.engine.compared).toHaveLength(0);

    const code = gate.code();
    await refused({ currentPassword: WRONG, code }, 'PASSWORD_INCORRECT');
    expect(await credential(actor.user.userId)).toEqual({ reentry_count: 1, blocked: false });
    expect(await attemptRow(h, actor.user.email)).toBeUndefined();
    await refused({ currentPassword: P, code: gate.wrong() }, 'CODE_INCORRECT');
    const [recovery] = await seedRecoveryCodes(h, actor.user);
    await refused({ currentPassword: P, code: recovery! }, 'CODE_INCORRECT');

    // The code sent with the wrong password was not looked at: it still works. The count is taken back.
    expect((await action.send({ currentPassword: P, code })).status).toBe(action.ok);
    expect((await credential(actor.user.userId)).reentry_count).toBe(1);

    // A used code.
    const next = await make(actor);
    await writesNothing(h, [actor.companyId], async () => expectError(await next.send({ currentPassword: P, code }), 'CODE_INCORRECT'), options);
    gate.clock.advanceSteps();
  });

  it('G2-56: what needs no password ignores one that is sent', async () => {
    const actor = await aCeo(h);
    const pm = await colleague(actor, 'pm');
    const worker = await colleague(actor, 'worker');
    const junk = { currentPassword: WRONG, code: '000000' };
    gate.engine.clear();

    for (const role of ['pm', 'worker'] as const) {
      const email = `made.${randomUUID()}@gate.example.invalid`;
      expect((await post(actor, '/users', { displayName: 'Gate Made', email, role, ...junk })).status).toBe(201);
    }
    expect((await post(actor, `/users/${pm.userId}/role`, { role: 'pm' })).status).toBe(200);
    expect((await post(actor, `/users/${pm.userId}/role`, { role: 'pm', ...junk })).status).toBe(200);
    expect((await post(actor, `/users/${pm.userId}/deactivate`, junk)).status).toBe(200);
    expect((await post(actor, `/users/${worker.userId}/deactivate`)).status).toBe(200);
    await writesNothing(h, [actor.companyId], async () => {
      expect((await post(actor, `/users/${pm.userId}/deactivate`)).status).toBe(200);
      expectError(await post(actor, `/users/${pm.userId}/role`, { role: 'worker' }), 'USER_DEACTIVATED');
    });
    expect(gate.engine.compared).toHaveLength(0);
    expect((await credential(actor.user.userId)).reentry_count).toBe(0);
  });

  it.each([
    ['an invited CEO', async (actor: Ceo) => (await colleague(actor, 'ceo', 'invited')).userId],
    ['oneself', async (actor: Ceo) => {
      await colleague(actor, 'ceo'); // so that the company keeps an active CEO
      return actor.user.userId;
    }],
  ])('G2-56: archiving %s asks for the password and the code', async (_who, make) => {
    const actor = await aCeo(h);
    const target = await make(actor);
    const archive = (body: Body) => post(actor, `/users/${target}/deactivate`, body);
    await writesNothing(h, [actor.companyId], async () => {
      expectError(await archive({}), 'PASSWORD_REQUIRED');
      expectError(await archive({ currentPassword: P }), 'CODE_REQUIRED');
    });
    expect((await archive(again(gate))).status).toBe(200);
    expect((await userRow(h, target)).status).toBe('deactivated');
    gate.clock.advanceSteps();
  });

  it('G2-56: archiving an archived CEO again needs neither and writes nothing', async () => {
    const actor = await aCeo(h);
    const gone = await colleague(actor, 'ceo', 'deactivated');
    gate.engine.clear();
    await writesNothing(h, [actor.companyId], async () => {
      expect((await post(actor, `/users/${gone.userId}/deactivate`)).status).toBe(200);
    });
    expect(gate.engine.compared).toHaveLength(0);
  });

  it('G2-57: five wrong passwords at an action block those checks, not sign-in', async () => {
    const actor = await aCeo(h);
    const target = await colleague(actor, 'pm');
    const change = (password: string) => post(actor, `/users/${target.userId}/role`, { role: 'worker', currentPassword: password, code: gate.code() });
    for (let i = 0; i < 5; i += 1) expectError(await change(WRONG), 'PASSWORD_INCORRECT');
    expectError(await change(P), 'TOO_MANY_ATTEMPTS');
    expect((await credential(actor.user.userId)).blocked).toBe(true);
    await gate.signIn(actor.user);
  });

  it('G2-57: five wrong sign-ins block sign-in, not the checks of a session, nor set-up; a password set by link clears both', async () => {
    const actor = await aCeo(h);
    const fail = async (email: string) => {
      for (let i = 0; i < 5; i += 1) await gate.login(email, WRONG);
      expectError(await gate.login(email), 'TOO_MANY_ATTEMPTS');
    };
    await fail(actor.user.email);

    const other = await colleague(actor, 'ceo');
    expect((await post(actor, `/users/${other.userId}/deactivate`, again(gate))).status).toBe(200);
    gate.clock.advanceSteps();
    const regenerated = await post(actor, '/me/two-factor/recovery-codes', again(gate));
    expect(regenerated.status).toBe(200);
    gate.clock.advanceSteps();
    const begun = await post(actor, '/me/two-factor/replace', again(gate));
    expect(begun.status).toBe(200);
    const secret = base32Decode(begun.body.data.secret as string);
    expect((await post(actor, '/me/two-factor/replace/confirm', { code: gate.code(secret) })).status).toBe(200);

    const unset = await newUser(h, 'pm', { companyId: actor.companyId, authenticator: false });
    const setupToken = await seedLinkToken(h, unset);
    await fail(unset.email);
    expect((await gate.post('/two-factor/setup', { setupToken, password: P })).status).toBe(200);

    // Both blocked for one user, then a link.
    const change = () => post(actor, `/users/${unset.userId}/role`, { role: 'worker', currentPassword: WRONG, code: gate.code() });
    for (let i = 0; i < 5; i += 1) expectError(await change(), 'PASSWORD_INCORRECT');
    expectError(await change(), 'TOO_MANY_ATTEMPTS');
    const link = await seedLinkToken(h, actor.user, { purpose: 'reset' });
    const password = 'a password set by the link';
    expect((await gate.post('/password-reset/confirm', { token: link, password })).status).toBe(204);
    expect(await credential(actor.user.userId)).toEqual({ reentry_count: 0, blocked: false });
    expect((await gate.login(actor.user.email, password)).body.data.next).toBe('code');
  });

  it('G2-57: the right password signs in again after clear-block', async () => {
    const user = await newUser(h, 'ceo');
    for (let i = 0; i < 5; i += 1) expectError(await gate.login(user.email, 'not the fixture password'), 'INVALID_CREDENTIALS');
    expectError(await gate.login(user.email), 'TOO_MANY_ATTEMPTS', BLOCKED_SIGN_IN);
    await ok(identityArgs('clear-block', { company: user.companyId, user: user.userId }));
    expect((await gate.login(user.email)).body.data.next).toBe('code');
  });

  it('G2-58: the target made a CEO while its archive waits needs the password after all', async () => {
    const actor = await aCeo(h);
    const target = await colleague(actor, 'pm');
    const lock = await holdThenCommit(h, LOCK_GUARD, [actor.companyId]);
    let answer: Promise<Response>;
    try {
      answer = start(post(actor, `/users/${target.userId}/deactivate`));
      await waitForLockWaiters(h, 1);
      await lock.commit([`UPDATE identity.user_roles SET role = 'ceo' WHERE user_id = $1`, [target.userId]]);
    } finally {
      await lock.release();
    }
    expectError(await answer, 'PASSWORD_REQUIRED');
    expect((await userRow(h, target.userId)).status).toBe('active');
  });

  it('G2-58: a change of role between pm and worker without them is refused at once', async () => {
    const actor = await aCeo(h);
    const target = await colleague(actor, 'pm');
    await writesNothing(h, [actor.companyId], async () => {
      expectError(await post(actor, `/users/${target.userId}/role`, { role: 'worker' }), 'PASSWORD_REQUIRED');
    });
  });

  it.each([
    ['the hash', 'PASSWORD_INCORRECT', (actorId: string): [string, unknown[]] => [
      `UPDATE identity.credentials SET password_hash = '$2b$12$' || repeat('a', 53), password_set_at = now() WHERE user_id = $1`, [actorId],
    ]],
    ['the enrolment', 'CODE_REQUIRED', (actorId: string): [string, unknown[]] => [
      `UPDATE identity.authenticators SET confirmed_at = confirmed_at + interval '1 second' WHERE user_id = $1`, [actorId],
    ]],
  ] as const)('G2-58: %s replaced while the change waits: %s and nothing done', async (_what, code, change) => {
    const actor = await aCeo(h);
    const target = await colleague(actor, 'ceo');
    const lock = await holdThenCommit(h, LOCK_GUARD, [actor.companyId]);
    let answer: Promise<Response>;
    try {
      answer = start(post(actor, `/users/${target.userId}/deactivate`, again(gate)));
      await waitForLockWaiters(h, 1);
      await lock.commit(change(actor.user.userId));
    } finally {
      await lock.release();
    }
    expectError(await answer, code);
    expect((await userRow(h, target.userId)).status).toBe('active');
    gate.clock.advanceSteps();
  });

  // ---- 61: roles ------------------------------------------------------------------------------------------------

  const CEO_ROUTES: Array<[method: 'get' | 'post', path: (id: string) => string, valid?: object, invalid?: object]> = [
    ['get', () => '/users'],
    ['get', (id) => `/users/${id}`],
    ['get', (id) => `/users/${id}/reactivation`],
    ['post', () => '/users', { displayName: 'Gate Made', email: 'gate.role.row@gate.example.invalid', role: 'worker' }, { surprise: 1 }],
    ['post', (id) => `/users/${id}/role`, { role: 'worker' }, { role: 'owner' }],
    ['post', (id) => `/users/${id}/deactivate`, {}, { surprise: 1 }],
    ['post', (id) => `/users/${id}/reactivate`, { role: 'pm' }, { surprise: 1 }],
    ['post', (id) => `/users/${id}/two-factor/reset`, {}, { surprise: 1 }],
    ['post', (id) => `/users/${id}/sessions/revoke`],
    ['post', (id) => `/users/${id}/invitation`],
  ];

  it.each(['pm', 'worker'] as const)('G2-61: a %s on every CEO route is 403, with a valid and an invalid body', async (role) => {
    const actor = await aCeo(h);
    const caller = await colleague(actor, role);
    const { accessToken } = await signInAs(h, caller);
    const target = await colleague(actor, 'pm');
    for (const [method, path, valid, invalid] of CEO_ROUTES) {
      for (const body of invalid === undefined ? [valid] : [valid, invalid]) {
        await writesNothing(h, [actor.companyId], async () => {
          const route = path(target.userId);
          const res = method === 'get' ? await gate.get(route, { token: accessToken }) : await gate.post(route, body, { token: accessToken });
          expect({ route, method, status: res.status, code: res.body?.error?.code }).toEqual({ route, method, status: 403, code: 'FORBIDDEN' });
        });
      }
    }
    // The CEO sends the same bodies and is told they are invalid, so the 403 above came before the body was judged.
    for (const [method, path, , invalid] of CEO_ROUTES) {
      if (invalid === undefined) continue;
      const route = path(target.userId);
      expect([method, route, (await gate.post(route, invalid, { token: actor.token })).status]).toEqual([method, route, 400]);
    }
    // The twin: the CEO is refused by none of them for the role.
    for (const [method, path, valid] of CEO_ROUTES) {
      const route = path(target.userId);
      const res = method === 'get' ? await gate.get(route, { token: actor.token }) : await gate.post(route, valid, { token: actor.token });
      expect({ route, forbidden: res.body?.error?.code === 'FORBIDDEN' }).toEqual({ route, forbidden: false });
    }
  });

  // ---- 62, 63: PS-10 --------------------------------------------------------------------------------------------

  const configuration = (token: string) => request(gate.app).get(CONFIGURATION).set('Authorization', `Bearer ${token}`);

  it('G2-62: a role changed under a token is TOKEN_EXPIRED, and the refreshed token has the new role', async () => {
    const pm = await newUser(h, 'pm');
    const session = await signInAs(h, pm);
    expect((await gate.me(session.accessToken)).status).toBe(200);
    await h.ownerQuery(`UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1`, [pm.userId]);
    expectError(await gate.me(session.accessToken), 'TOKEN_EXPIRED');
    expectError(await configuration(session.accessToken), 'TOKEN_EXPIRED');
    const renewed = sessionOf(await gate.refresh(session.refreshToken));
    expect((await gate.me(renewed.accessToken)).body.data.role).toBe('worker');
  });

  const token = (user: Pick<SeededUser, 'userId' | 'companyId' | 'role' | 'email'>, sid?: string): string =>
    platformToken({ userId: user.userId, companyId: user.companyId, role: user.role, email: user.email }, sid === undefined ? {} : { set: { sid } });

  it.each([
    ['a user who does not exist', async (ceo: SeededUser) => token({ ...ceo, userId: randomUUID() }, randomUUID())],
    ['an invited user with a live session', async (ceo: SeededUser) => (await signInAs(h, await newUser(h, 'ceo', { companyId: ceo.companyId, status: 'invited' }))).accessToken],
    ['an archived user with a live session', async (ceo: SeededUser) => (await signInAs(h, await newUser(h, 'ceo', { companyId: ceo.companyId, status: 'deactivated' }))).accessToken],
    ['an unknown session', async (ceo: SeededUser) => token(ceo, randomUUID())],
    ['a revoked session', async (ceo: SeededUser) => {
      const session = await signInAs(h, ceo);
      await h.ownerQuery(`UPDATE identity.sessions SET revoked_at = now(), revoke_reason = 'logout' WHERE session_id = $1`, [session.sessionId]);
      return session.accessToken;
    }],
    ['an expired session', async (ceo: SeededUser) => (await signInAs(h, ceo, { ageSeconds: 3600, sessionExpiresInSeconds: -60 })).accessToken],
    ['a token without a sid', async (ceo: SeededUser) => token(ceo)],
    ['one user with another user\'s live sid', async (ceo: SeededUser) => {
      const other = await newUser(h, 'ceo', { companyId: ceo.companyId });
      return token(ceo, (await signInAs(h, other)).sessionId);
    }],
  ])('G2-63: %s is 401 on /me and on a tenant route', async (_name, make) => {
    const ceo = await newUser(h, 'ceo');
    const refused = await make(ceo);
    expectError(await gate.me(refused), 'UNAUTHENTICATED', NOT_SIGNED_IN);
    expectError(await configuration(refused), 'UNAUTHENTICATED', NOT_SIGNED_IN);
    const good = await signInAs(h, ceo);
    expect([(await gate.me(good.accessToken)).status, (await configuration(good.accessToken)).status]).toEqual([200, 200]);
  });

  // ---- 64: a failed read ----------------------------------------------------------------------------------------

  type Fault = 'none' | 'throw' | 'lock' | 'slow' | 'version';

  /** The identity module with its own authority port behind a switch. */
  const faulty = (state: { fault: Fault }) => (modules: ModuleRegistration[]): ModuleRegistration[] =>
    modules.map((m) =>
      m.name !== 'identity'
        ? m
        : {
            ...m,
            providesPorts: (m.providesPorts ?? []).map((binding) =>
              binding.token.name !== userAuthorityPort.name
                ? binding
                : bind(userAuthorityPort, (deps) => {
                    const real = binding.create(deps) as UserAuthorityPort;
                    return {
                      lockAndConfirm: (uow, roles) => real.lockAndConfirm(uow, roles),
                      async check(uow, userId, sessionId) {
                        if (state.fault === 'throw') throw new Error('gate: the authority read failed');
                        if (state.fault === 'lock') throw Object.assign(new Error('gate: lock not available'), { code: '55P03' });
                        if (state.fault === 'slow') await uow.tx.execute(sql`SELECT pg_sleep(3)`);
                        const found = await real.check(uow, userId, sessionId);
                        if (state.fault !== 'version' || found?.session == null) return found;
                        return { ...found, session: { ...found.session, tenantLifecycleVersion: 1.5 } };
                      },
                    };
                  }),
            ),
          },
    );

  it.each(['throw', 'lock', 'slow', 'version'] as const)('G2-64: an authority read that fails (%s) is 500 and nothing is done', async (fault) => {
    const state: { fault: Fault } = { fault: 'none' };
    const broken = await gateApp(h, { modules: faulty(state) });
    const actor = await aCeo(h);
    expect((await broken.me(actor.token)).status).toBe(200);
    state.fault = fault;
    await writesNothing(h, [actor.companyId], async () => {
      const res = await broken.post('/sessions/revoke-all', undefined, { token: actor.token });
      expect([res.status, res.body.error.code]).toEqual([500, 'INTERNAL_ERROR']);
    });
    expect(await liveSessions(h, actor.user.userId)).toEqual([actor.sessionId]);
  });

  // ---- 68: the context a use case is given ------------------------------------------------------------------------

  interface Given {
    /** What the use case gets instead of the request's context; the route's own role check still sees the real one. */
    context?: ExecutionContext;
  }
  /** Identity's router with a second reading of the context, which is the use case's, answered from `given`. */
  const handedAnother = (given: Given) => (modules: ModuleRegistration[]): ModuleRegistration[] =>
    modules.map((m) => {
      const router = m.apiRouters?.['/auth'];
      if (m.name !== 'identity' || router === undefined) return m;
      return {
        ...m,
        apiRouters: {
          '/auth': (deps) => {
            const read = new WeakSet<object>();
            return router({
              ...deps,
              contextOf: (req) => {
                const real = deps.contextOf(req);
                if (!read.has(req)) {
                  read.add(req);
                  return real;
                }
                return given.context ?? real;
              },
            });
          },
        },
      };
    });

  it('G2-68: each CEO use case given a PM context, a system context or one with a causation refuses and writes nothing', async () => {
    const given: Given = {};
    const wrapped = await gateApp(h, { modules: handedAnother(given) });
    const actor = await aCeo(h);
    const pm = await colleague(actor, 'pm');
    const other = await colleague(actor, 'pm');
    const archived = await colleague(actor, 'pm', 'deactivated');
    const invited = await colleague(actor, 'pm', 'invited');
    const calls: Array<[string, () => Test]> = [
      ['list', () => wrapped.get('/users', { token: actor.token })],
      ['get', () => wrapped.get(`/users/${pm.userId}`, { token: actor.token })],
      ['create', () => wrapped.post('/users', { displayName: 'Gate Made', email: `made.${randomUUID()}@gate.example.invalid`, role: 'worker' }, { token: actor.token })],
      ['change role', () => wrapped.post(`/users/${pm.userId}/role`, { role: 'worker', ...again(wrapped) }, { token: actor.token })],
      ['revoke sessions', () => wrapped.post(`/users/${other.userId}/sessions/revoke`, undefined, { token: actor.token })],
      ['reset two-factor', () => wrapped.post(`/users/${other.userId}/two-factor/reset`, again(wrapped), { token: actor.token })],
      ['archive', () => wrapped.post(`/users/${other.userId}/deactivate`, undefined, { token: actor.token })],
      ['check reactivation', () => wrapped.get(`/users/${archived.userId}/reactivation`, { token: actor.token })],
      ['reactivate', () => wrapped.post(`/users/${archived.userId}/reactivate`, { role: 'pm', ...again(wrapped) }, { token: actor.token })],
      ['resend invitation', () => wrapped.post(`/users/${invited.userId}/invitation`, undefined, { token: actor.token })],
    ];
    const contexts: Array<[string, ExecutionContext]> = [
      ['a PM', h.userContext({ role: 'pm', companyId: actor.companyId, userId: pm.userId })],
      // the database says CEO: only the role in the context can refuse this one
      ['a pm role', h.userContext({ role: 'pm', companyId: actor.companyId, userId: actor.user.userId })],
      ['a system', createSystemContext(actor.companyId, 'gate')],
      ['a causation', createExecutionContext({
        companyId: toCompanyId(actor.companyId),
        // only a system actor can carry one (the platform refuses a user's)
        actor: { kind: 'system', component: 'gate' },
        causation: { eventId: randomUUID(), humanActorId: actor.user.userId },
      })],
    ];
    for (const [kind, context] of contexts) {
      given.context = context;
      await writesNothing(h, [actor.companyId], async () => {
        for (const [name, call] of calls) {
          const res = await call();
          expect([kind, name, res.status, res.body?.error?.code]).toEqual([kind, name, 403, 'FORBIDDEN']);
        }
      });
    }
    // The twin: given its own context, each of the same calls succeeds.
    given.context = undefined;
    for (const [name, call] of calls) {
      const res = await call();
      expect([name, res.status < 300, res.body?.error?.code]).toEqual([name, true, undefined]);
      wrapped.clock.advanceSteps();
    }
  });

  // ---- 65, 144: authority inside the unit -----------------------------------------------------------------------

  /** A second active CEO demotes nothing by being there: the company keeps one when the actor is demoted. */
  const demotedWhileWaiting = async (actor: Ceo, send: () => PromiseLike<Response>): Promise<Response> => {
    const lock = await holdThenCommit(h, LOCK_GUARD_AND_USER, [actor.user.userId]);
    let answer: Promise<Response>;
    try {
      answer = start(send() as Test);
      await waitForLockWaiters(h, 1);
      await lock.commit([`UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1`, [actor.user.userId]]);
    } finally {
      await lock.release();
    }
    return answer;
  };

  const COMMANDS: Array<[string, (actor: Ceo) => Promise<() => Test>]> = [
    ['creating a user', async (actor) => () => post(actor, '/users', { displayName: 'Gate Made', email: `made.${randomUUID()}@gate.example.invalid`, role: 'worker' })],
    ['changing a role', async (actor) => {
      const target = await colleague(actor, 'pm');
      return () => post(actor, `/users/${target.userId}/role`, { role: 'worker', ...again(gate) });
    }],
    ['archiving', async (actor) => {
      const target = await colleague(actor, 'pm');
      return () => post(actor, `/users/${target.userId}/deactivate`);
    }],
    ['reactivating', async (actor) => {
      const target = await colleague(actor, 'pm', 'deactivated');
      return () => post(actor, `/users/${target.userId}/reactivate`, { role: 'pm', ...again(gate) });
    }],
    ['resetting two-factor sign-in', async (actor) => {
      const target = await colleague(actor, 'pm');
      return () => post(actor, `/users/${target.userId}/two-factor/reset`, again(gate));
    }],
    ['revoking sessions', async (actor) => {
      const target = await colleague(actor, 'pm');
      await signInAs(h, target);
      return () => post(actor, `/users/${target.userId}/sessions/revoke`);
    }],
    ['resending an invitation', async (actor) => {
      const target = await colleague(actor, 'pm', 'invited');
      return () => post(actor, `/users/${target.userId}/invitation`);
    }],
    ['changing the configuration (tenant UC-06)', async (actor) => () =>
      request(gate.app).patch(CONFIGURATION).set('Authorization', `Bearer ${actor.token}`).send({ contactPhone: '0117 000 0000' })],
  ];

  it.each(COMMANDS)('G2-65: %s by a CEO demoted after authentication is 403 and writes nothing', async (_name, make) => {
    const actor = await aCeo(h);
    await colleague(actor, 'ceo');
    const send = await make(actor);
    const snapshot = async () => ({
      users: (await h.ownerQuery('SELECT t::text AS row FROM identity.users t WHERE company_id = $1 ORDER BY 1', [actor.companyId])).rows,
      sessions: (await h.ownerQuery('SELECT t::text AS row FROM identity.sessions t WHERE company_id = $1 ORDER BY 1', [actor.companyId])).rows,
      tokens: (await h.ownerQuery('SELECT t::text AS row FROM identity.password_tokens t WHERE company_id = $1 ORDER BY 1', [actor.companyId])).rows,
      configuration: (await h.ownerQuery('SELECT t::text AS row FROM tenant.configurations t WHERE company_id = $1', [actor.companyId])).rows,
      // not the actor's own: the code check of 4.12 uses up its code in a unit of its own
      authenticators: (await h.ownerQuery('SELECT t::text AS row FROM identity.authenticators t WHERE company_id = $1 AND user_id <> $2 ORDER BY 1', [actor.companyId, actor.user.userId])).rows,
      outbox: (await h.ownerQuery('SELECT t::text AS row FROM intelligence.event_outbox t WHERE company_id = $1 ORDER BY 1', [actor.companyId])).rows,
      audit: (await auditOf(h, actor.companyId)).length,
    });
    const before = await snapshot();
    expectError(await demotedWhileWaiting(actor, send), 'FORBIDDEN');
    expect(await snapshot()).toEqual(before);
    gate.clock.advanceSteps();
  });

  const ENTRY = 'gate_confirm_probe';

  /** A module that writes an audit entry, asks for confirmation, swallows the refusal and returns. */
  const confirmProbe: ModuleRegistration = {
    name: 'gate_confirm',
    auditEntryTypes: [{ type: ENTRY, jobRequired: false }],
    requiresPorts: [userAuthorityPort],
    apiRouters: {
      '/__confirm': (deps) => {
        const authority = deps.ports.get(userAuthorityPort);
        const router = Router();
        router.post('/', async (req, res) => {
          await deps.runInTransaction(deps.contextOf(req), async (uow) => {
            await uow.audit.append({ entryType: ENTRY, sourceObjectType: 'probe', sourceObjectId: randomUUID() });
            await authority.lockAndConfirm(uow, ['ceo']).catch(() => undefined);
          });
          res.status(204).end();
        });
        return router;
      },
    },
  };

  it('G2-144: a unit that catches the refusal of lockAndConfirm cannot commit', async () => {
    const recorded = recordStatements(h.pools.app);
    const probed = await gateApp(h, { modules: (m) => [...m, confirmProbe], db: recorded.pool });
    const actor = await aCeo(h);
    await colleague(actor, 'ceo');
    const call = () => request(probed.app).post('/api/v1/__confirm').set('Authorization', `Bearer ${actor.token}`).send({});
    const entries = async () => (await auditOf(h, actor.companyId)).filter((e) => e.entry_type === ENTRY).length;

    expect((await call()).status).toBe(204);
    expect(await entries()).toBe(1);
    recorded.clear();
    expectError(await demotedWhileWaiting(actor, call), 'FORBIDDEN');
    expect(await entries()).toBe(1);
    expect(recorded.statements.some((s) => /^\s*rollback/i.test(s))).toBe(true);
  });
});
