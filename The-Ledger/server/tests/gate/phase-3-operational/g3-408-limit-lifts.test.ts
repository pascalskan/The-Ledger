/**
 * G3-187 to 192: the CEO lifts an account's limits (D-41). Spec: docs/backend/phases/PHASE-3-operational.md 3.10, 3.14,
 * 4.6, 4.13, 4.15, 6, 8, and Phase 2 4.12 for the refusals of the check. Job A6. Earlier rows are inserted as the owner.
 *
 * Red under: one of the three counts not filtered by the lift, or filtered through a JavaScript time (187); a lift
 * without `confirm`, a repeat that asks the password, a target judged after the password (188, 190); the port's refusal
 * mapped to something else, or a second password count (189, 191); an update or delete grant, `lifted_at` insertable (192).
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { createIdentityModule, ceoReentryPort } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import {
  createExecutionContext, createSystemContext, toCompanyId, type ModuleRegistration,
} from '../../../platform/testing/index.ts';
import { bounded } from '../../support/latch.ts';
import { forbidInLogs } from '../../support/log-capture.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import { APP_CODE_WRONG, expectError, start } from '../../support/phase2/http.ts';
import { identityArgs, ok } from '../../support/phase2/identity-script.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER, seedRecoveryCodes } from '../../support/phase2/seed.ts';
import { asOwner, asRole } from '../../support/phase1/db-outcome.ts';
import { apiEnv } from '../../support/test-env.ts';
import { FIXTURE_PASSWORD, type SeededUser } from '../../support/users.ts';
import { call, operationalGate, unchanged } from '../../support/phase3/api.ts';
import { addUser, data, job, newCancellation, newRateRequest, refused } from '../../support/phase3/api-2.ts';
import { loadOperational } from '../../support/phase3/part-1.ts';
import { portFakes } from '../../support/phase3/ports.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';
import {
  bench33, completedBody, finished, hand, handBody, jobFor, many, refused33, seedAssignment, who, worker, type Gate33,
} from '../../support/phase3/shifts.ts';
import type { Harness } from '../../support/harness.ts';

const rows = bench33();
const HOUR = 3600;
const THREE_DAYS = 3 * 86_400;
const WRONG_PASSWORD = 'Gate-lift-wrong-7Qx';
forbidInLogs(WRONG_PASSWORD);

interface Body { liftId: string; userId: string; currentPassword?: string; code?: string; [more: string]: unknown }
const send = (g: Gate33, token: string, body: unknown) => call(g, 'post', '/limit-lifts', token, body as Record<string, unknown>);
/** A lift with the password and the current code; the next one needs the next step. */
async function lift(g: Gate33, token: string, userId: string, liftId: string = randomUUID()): Promise<Response> {
  const res = await send(g, token, { liftId, userId, currentPassword: FIXTURE_PASSWORD, code: g.code() });
  g.clock.advanceSteps();
  return res;
}
const lifts = async (h: Harness, companyId: string) =>
  (await h.ownerQuery<{ lift_id: string; user_id: string; lifted_by: string; lifted_at: Date }>(
    'SELECT lift_id, user_id, lifted_by, lifted_at FROM operational.limit_lifts WHERE company_id = $1 ORDER BY lifted_at', [companyId],
  )).rows;
const entries = async (h: Harness, companyId: string) =>
  (await h.ownerQuery<Record<string, unknown>>(
    `SELECT actor_id, actor_role, source_object_type, source_object_id, job_id, previous_value, new_value
       FROM audit.audit_entries WHERE company_id = $1 AND entry_type = 'submission_limit_lifted' ORDER BY sequence_no`, [companyId],
  )).rows;
const nothing = async (h: Harness, companyId: string) => {
  expect(await lifts(h, companyId)).toEqual([]);
  expect(await entries(h, companyId)).toEqual([]);
};

async function scene() {
  const at = await rows.fresh();
  const made = await jobFor(at.h, at.w);
  return { ...at, made, mine: who(at.w, made) };
}
type Scene = Awaited<ReturnType<typeof scene>>;
const record = async (s: Scene, token: string = s.w.tokens.worker1, jobId: string = s.made.jobId) =>
  worker.start(s.g, token, await completedBody(s.h, jobId));

describe('G3-187 a lift starts every count again', () => {
  it('G3-187: a worker\'s own records, held ones included: lifted, then the full figure again; another account stays limited', async () => {
    const s = await scene();
    const { h, g, w, mine } = s;
    const second = { ...mine, workerId: w.worker2.userId, assignmentId: await seedAssignment(h, w.companyId, s.made.jobId, w.worker2.userId, w.ceo.userId) };
    const token2 = (await g.signIn(w.worker2)).accessToken;
    // Both windows full: a lift that only one of them heeds refuses the next record.
    for (const age of [HOUR, THREE_DAYS]) {
      await many(h, 'shifts', mine, 40, age);
      await many(h, 'held_shifts', finished(w), 10, age);
    }
    await many(h, 'shifts', second, 50, HOUR);
    refused33(await record(s), 'SHIFT_LIMIT');

    data(await lift(g, w.tokens.ceo, w.worker1.userId), 201);
    data(await record(s), 201);
    await many(h, 'shifts', mine, 40, 0);
    await many(h, 'held_shifts', finished(w), 8, 0);
    data(await record(s), 201);
    await unchanged(h, [w.companyId], async () => refused33(await record(s), 'SHIFT_LIMIT'));
    await unchanged(h, [w.companyId], async () => refused33(await record(s, token2), 'SHIFT_LIMIT'));
  });

  it('G3-187: hand entries, by whoever types them', async () => {
    const s = await scene();
    const { h, g, w, mine, made } = s;
    const enter = async () => hand(g, w.tokens.pm1, made.jobId, await handBody(h, w.worker1.userId));
    for (const age of [HOUR, THREE_DAYS]) await many(h, 'shifts', mine, 200, age, w.pm1.userId);
    refused33(await enter(), 'SHIFT_LIMIT');
    data(await lift(g, w.tokens.ceo, w.pm1.userId), 201);
    data(await enter(), 201);
    await many(h, 'shifts', mine, 198, 0, w.pm1.userId);
    data(await enter(), 201);
    await unchanged(h, [w.companyId], async () => refused33(await enter(), 'SHIFT_LIMIT'));
  });

  it('G3-187: requests of both kinds', async () => {
    const { h, g, w } = await rows.fresh();
    const earlier = (n: number, age: string) =>
      h.ownerQuery(
        `INSERT INTO operational.cancellation_requests
           (company_id, request_id, job_id, reason, requested_by, requested_at, status, decided_by, decided_at)
         SELECT $1, gen_random_uuid(), $2, 'Gate old', $3, clock_timestamp() - $5::interval, 'withdrawn', $3, clock_timestamp()
           FROM generate_series(1, $4::int)`,
        [w.companyId, w.spareActiveId, w.pm1.userId, n, age],
      );
    const fresh = async () => (await job(h, w, { status: 'active', workers: [w.worker1.userId] })).jobId;
    const askCancel = async () => call(g, 'post', '/cancellation-requests', w.tokens.pm1, newCancellation(await fresh()));
    const askRate = async () => call(g, 'post', '/rate-requests', w.tokens.pm1, newRateRequest(w, { jobId: await fresh() }));
    for (const age of ['1 hour', '3 days']) await earlier(50, age);
    refused(await askCancel(), 'REQUEST_LIMIT');
    data(await lift(g, w.tokens.ceo, w.pm1.userId), 201);
    data(await askCancel(), 201);
    await earlier(48, '0');
    data(await askRate(), 201);
    refused(await askCancel(), 'REQUEST_LIMIT');
    refused(await askRate(), 'REQUEST_LIMIT');
  });

  it('G3-187: a row stored 100 microseconds before the lift is not counted, one 100 after it is', async () => {
    const s = await scene();
    const { h, w, mine } = s;
    const base = (await h.ownerQuery<{ at: string }>(`SELECT (date_trunc('second', now()) - interval '1 hour')::text AS at`)).rows[0]!.at;
    const at = (micro: string) => base.replace(/(\d\d:\d\d:\d\d)/, `$1.${micro}`);
    await h.ownerQuery(
      'INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by, lifted_at) VALUES ($1, $2, $3, $4, $5::timestamptz)',
      [w.companyId, randomUUID(), w.worker1.userId, w.ceo.userId, at('000500')],
    );
    await many(h, 'shifts', mine, 50, at('000400'));
    await many(h, 'shifts', mine, 49, at('000600'));
    data(await record(s), 201);
    await unchanged(h, [w.companyId], async () => refused33(await record(s), 'SHIFT_LIMIT'));
  });

  it('G3-187: getLimitLiftedAt gives the latest lift of that account, and null for one never lifted or unknown', async () => {
    const { h, g, w } = await rows.fresh();
    data(await lift(g, w.tokens.ceo, w.worker1.userId), 201);
    data(await lift(g, w.tokens.ceo, w.worker1.userId), 201);
    const probe = await operationalRunner(h);
    const read = (probe.index as unknown as { getLimitLiftedAt?: (uow: unknown, userId: string) => Promise<Date | null> }).getLimitLiftedAt;
    if (read === undefined) throw new Error('gate: needs A6: the operational index exports no getLimitLiftedAt');
    const ask = (userId: string) => probe.unit('operational', w.ceo, (uow) => read(uow, userId));
    const stored = await lifts(h, w.companyId);
    expect(stored).toHaveLength(2);
    expect((await ask(w.worker1.userId))!.getTime()).toBe(stored[1]!.lifted_at.getTime());
    expect(await ask(w.worker2.userId)).toBeNull();
    expect(await ask(randomUUID())).toBeNull();
  });
});

describe('G3-188 who and what may be lifted', () => {
  it('G3-188: the answer, the row and the one history entry, with no event; the CEO\'s own account and an archived one', async () => {
    const { h, g, w } = await rows.fresh();
    const events = async () =>
      (await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM intelligence.event_outbox WHERE company_id = $1', [w.companyId])).rows[0]!.n;
    const before = await events();
    const liftId = randomUUID();
    const answer = data(await lift(g, w.tokens.ceo, w.worker1.userId, liftId), 201);
    expect(Object.keys(answer).sort()).toEqual(['liftId', 'liftedAt', 'liftedBy', 'userId']);
    expect(answer).toMatchObject({ liftId, userId: w.worker1.userId, liftedBy: { userId: w.ceo.userId, archived: false } });
    expect(Object.keys(answer.liftedBy).sort()).toEqual(['archived', 'displayName', 'userId']);
    const [row] = await lifts(h, w.companyId);
    expect(row).toMatchObject({ lift_id: liftId, user_id: w.worker1.userId, lifted_by: w.ceo.userId });
    expect(new Date(answer.liftedAt).getTime()).toBe(row!.lifted_at.getTime());
    expect(await entries(h, w.companyId)).toEqual([{
      actor_id: w.ceo.userId, actor_role: 'ceo', source_object_type: 'User', source_object_id: w.worker1.userId, job_id: null,
      previous_value: null, new_value: { liftId },
    }]);
    expect(await events()).toBe(before);
    data(await lift(g, w.tokens.ceo, w.ceo.userId), 201);
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [w.worker2.userId]);
    data(await lift(g, w.tokens.ceo, w.worker2.userId), 201);
  });

  it('G3-188: an unknown account and another company\'s are 404 with no password; a PM and a worker are 403', async () => {
    const other = await rows.fresh();
    const { h, g, w } = await rows.fresh();
    for (const userId of [randomUUID(), other.w.worker1.userId]) {
      refused(await send(g, w.tokens.ceo, { liftId: randomUUID(), userId }), 'NOT_FOUND');
    }
    for (const token of [w.tokens.pm1, w.tokens.worker1]) {
      refused(await lift(g, token, w.worker1.userId), 'FORBIDDEN');
    }
    await nothing(h, w.companyId);
  });

  it('G3-188: a repeat needs no password; the same id for another account or by another CEO is 409', async () => {
    const { h, g, w } = await rows.fresh();
    const liftId = randomUUID();
    const first = data(await lift(g, w.tokens.ceo, w.worker1.userId, liftId), 201);
    expect(data(await send(g, w.tokens.ceo, { liftId, userId: w.worker1.userId }))).toEqual(first);
    refused(await send(g, w.tokens.ceo, { liftId, userId: w.worker2.userId }), 'ID_IN_USE');
    const second = await addUser(h, g, w.companyId, 'ceo');
    refused(await send(g, second.token, { liftId, userId: w.worker1.userId }), 'ID_IN_USE');
    expect(await lifts(h, w.companyId)).toHaveLength(1);
    expect(await entries(h, w.companyId)).toHaveLength(1);
  });

  it('G3-188: the body is strict', async () => {
    const { h, g, w } = await rows.fresh();
    const good: Body = { liftId: randomUUID(), userId: w.worker1.userId, currentPassword: FIXTURE_PASSWORD, code: '000000' };
    for (const bad of [
      { ...good, recoveryCode: 'x' }, { ...good, liftId: 'gate' }, { ...good, userId: 'gate' }, { ...good, currentPassword: '' },
      { ...good, currentPassword: 'a'.repeat(257) }, { ...good, code: '1'.repeat(33) }, { userId: good.userId }, { liftId: good.liftId },
    ]) {
      expect((await send(g, w.tokens.ceo, bad)).status).toBe(400);
    }
    await nothing(h, w.companyId);
  });

  it('G3-188: two lifts of one id held at the password, with one code: one 201, one 403 CODE_INCORRECT, one row', async () => {
    const { h, g, w } = await rows.fresh();
    const body: Body = { liftId: randomUUID(), userId: w.worker1.userId, currentPassword: FIXTURE_PASSWORD, code: g.code() };
    const latch = g.engine.hold();
    let answers: Array<Promise<Response>> = [];
    try {
      answers = [start(send(g, w.tokens.ceo, body)), start(send(g, w.tokens.ceo, body))];
      await bounded((async () => {
        while (latch.waiterCount < 2) await new Promise((r) => setTimeout(r, 5));
      })(), undefined, 'both comparisons');
    } finally {
      latch.release();
      g.engine.clear();
    }
    const got = await Promise.all(answers);
    expect(got.map((r) => r.status).sort()).toEqual([201, 403]);
    expect(got.find((r) => r.status === 403)!.body.error.code).toBe('CODE_INCORRECT');
    expect(await lifts(h, w.companyId)).toHaveLength(1);
    expect(await entries(h, w.companyId)).toHaveLength(1);
  });

  it('G3-188: two lifts of one id with two codes: the later is answered as a repeat, 201 and 200', async () => {
    const { h, g, w } = await rows.fresh();
    const liftId = randomUUID();
    const body = (): Body => ({ liftId, userId: w.worker1.userId, currentPassword: FIXTURE_PASSWORD, code: g.code() });
    const first = g.engine.hold();
    let a: Promise<Response>;
    let b: Promise<Response>;
    let second: ReturnType<typeof g.engine.hold>;
    try {
      a = start(send(g, w.tokens.ceo, body()));
      await bounded(first.reached, undefined, 'the first comparison');
      g.clock.advanceSteps();
      second = g.engine.hold();
      b = start(send(g, w.tokens.ceo, body()));
      await bounded(second.reached, undefined, 'the second comparison');
    } finally {
      g.engine.clear();
    }
    first.release();
    const one = data(await a, 201);
    second.release();
    expect(data(await b)).toEqual(one);
    expect(await lifts(h, w.companyId)).toHaveLength(1);
    expect(await entries(h, w.companyId)).toHaveLength(1);
  });
});

/** A CEO of the company who is nobody else in the test, so that counts of wrong codes and passwords do not mix. */
async function actor() {
  const at = await rows.fresh();
  const ceo = await addUser(at.h, at.g, at.w.companyId, 'ceo');
  return { ...at, ceo };
}
const failures = async (h: Harness, userId: string) =>
  (await h.ownerQuery<{ n: number }>('SELECT cardinality(recent_failures) AS n FROM identity.authenticators WHERE user_id = $1', [userId])).rows[0]!.n;

describe('G3-189 the refusals of the check, in order', () => {
  it('G3-189: from no password to TWO_FACTOR_LOCKED: no lift, no entry', async () => {
    const { h, g, w, ceo } = await actor();
    const tryIt = (more: Record<string, unknown>) => send(g, ceo.token, { liftId: randomUUID(), userId: w.worker1.userId, ...more });
    const retry = (res: Response) => expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expectError(await tryIt({}), 'PASSWORD_REQUIRED');
    expectError(await tryIt({ currentPassword: FIXTURE_PASSWORD }), 'CODE_REQUIRED');
    for (let i = 0; i < 5; i += 1) expectError(await tryIt({ currentPassword: WRONG_PASSWORD, code: g.code() }), 'PASSWORD_INCORRECT');
    const used = g.code();
    await g.signIn(ceo.user);
    const blocked = await tryIt({ currentPassword: FIXTURE_PASSWORD, code: g.code() });
    expectError(blocked, 'TOO_MANY_ATTEMPTS');
    retry(blocked);
    await ok(identityArgs('clear-block', { company: w.companyId, user: ceo.user.userId }));
    const [recovery] = await seedRecoveryCodes(h, ceo.user);
    for (const code of [g.wrong(), used, recovery!]) {
      expectError(await tryIt({ currentPassword: FIXTURE_PASSWORD, code }), 'CODE_INCORRECT', APP_CODE_WRONG);
    }
    expect((await tryIt({ currentPassword: FIXTURE_PASSWORD, recoveryCode: recovery })).status).toBe(400);
    for (let i = 0; i < 6 && (await failures(h, ceo.user.userId)) < 5; i += 1) {
      expectError(await tryIt({ currentPassword: FIXTURE_PASSWORD, code: g.wrong() }), 'CODE_INCORRECT');
    }
    const locked = await tryIt({ currentPassword: FIXTURE_PASSWORD, code: g.code() });
    expectError(locked, 'TWO_FACTOR_LOCKED');
    retry(locked);
    await nothing(h, w.companyId);
  });
});

describe('G3-190 what changes while the password is compared', () => {
  it('G3-190: a CEO whose changes are held is RECOVERY_WAIT, whatever was sent', async () => {
    const { h, g, w, ceo } = await actor();
    await h.ownerQuery(`UPDATE identity.authenticators SET changes_held_until = now() + interval '1 hour' WHERE user_id = $1`, [ceo.user.userId]);
    for (const more of [{}, { currentPassword: FIXTURE_PASSWORD, code: g.code() }]) {
      expectError(await send(g, ceo.token, { liftId: randomUUID(), userId: w.worker1.userId, ...more }), 'RECOVERY_WAIT');
    }
    await nothing(h, w.companyId);
  });

  /**
   * The lift held at the password comparison, then before its writing unit, where `changes` are committed: after the
   * code was checked, so that only `confirm` can see them. The user row is taken once the first unit has committed.
   */
  async function meanwhile(at: Awaited<ReturnType<typeof actor>>, ...changes: Array<[string, unknown[]]>): Promise<Response> {
    const { h, g, w, ceo } = at;
    const body = { liftId: randomUUID(), userId: w.worker1.userId, currentPassword: FIXTURE_PASSWORD, code: g.code() };
    const latch = g.engine.hold();
    let row: Awaited<ReturnType<typeof holdThenCommit>> | undefined;
    let answer: Promise<Response>;
    try {
      answer = start(send(g, ceo.token, body));
      await bounded(latch.reached, undefined, 'the comparison');
      row = await holdThenCommit(h, LOCK_GUARD_AND_USER, [ceo.user.userId]);
      latch.release();
      await waitForLockWaiters(h, 1);
      await row.commit(...changes);
    } finally {
      latch.release();
      g.engine.clear();
      await row?.release();
    }
    return answer;
  }

  it('G3-190: the password changed meanwhile: PASSWORD_INCORRECT, nothing written', async () => {
    const at = await actor();
    const replaced = await at.g.engine.hash('Gate-another-password-1');
    expectError(
      await meanwhile(at, ['UPDATE identity.credentials SET password_hash = $2 WHERE user_id = $1', [at.ceo.user.userId, replaced]]),
      'PASSWORD_INCORRECT',
    );
    await nothing(at.h, at.w.companyId);
  });

  it('G3-190: the authenticator changed meanwhile: CODE_REQUIRED, nothing written', async () => {
    const at = await actor();
    expectError(
      await meanwhile(at, [`UPDATE identity.authenticators SET confirmed_at = confirmed_at + interval '1 second' WHERE user_id = $1`, [at.ceo.user.userId]]),
      'CODE_REQUIRED',
    );
    await nothing(at.h, at.w.companyId);
  });

  it('G3-22: no longer a CEO when the lift comes to be written: 403, nothing written', async () => {
    const at = await actor();
    const res = await meanwhile(at, [`UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1`, [at.ceo.user.userId]]);
    expect(res.status).toBe(403);
    await nothing(at.h, at.w.companyId);
  });
});

describe('G3-191 the check is Identity\'s', () => {
  const answerOf = (res: Response) => [res.status, res.body?.error?.code, res.body?.error?.message];

  it.each(['no password', 'no code', 'wrong password', 'wrong code', 'changes held'] as const)(
    'G3-191: %s is answered as a role change of Phase 2 4.12 answers it',
    async (fault) => {
      const at = await actor();
      const { h, g, w, ceo } = at;
      const other = await addUser(h, g, w.companyId, 'ceo');
      if (fault === 'changes held') {
        await h.ownerQuery(`UPDATE identity.authenticators SET changes_held_until = now() + interval '1 hour' WHERE user_id = ANY($1::uuid[])`, [
          [ceo.user.userId, other.user.userId],
        ]);
      }
      const given = () => ({
        ...(fault === 'no password' ? {} : { currentPassword: fault === 'wrong password' ? WRONG_PASSWORD : FIXTURE_PASSWORD }),
        ...(fault === 'no code' || fault === 'no password' ? {} : { code: fault === 'wrong code' ? g.wrong() : g.code() }),
      });
      const lifted = await send(g, ceo.token, { liftId: randomUUID(), userId: w.worker1.userId, ...given() });
      const role = await g.post(`/users/${w.pm2.userId}/role`, { role: 'worker', ...given() }, { token: other.token });
      expect(lifted.status).toBe(403);
      expect(answerOf(lifted)).toEqual(answerOf(role));
      await nothing(h, w.companyId);
    },
  );

  it('G3-191: the password and the code are in no log, history entry, event or row', async () => {
    const { h, g, w, ceo } = await actor();
    const code = g.code();
    const lifted = await send(g, ceo.token, { liftId: randomUUID(), userId: w.worker1.userId, currentPassword: FIXTURE_PASSWORD, code });
    data(lifted, 201);
    expect((await send(g, ceo.token, { liftId: randomUUID(), userId: w.worker1.userId, currentPassword: WRONG_PASSWORD, code })).status).toBe(403);
    const stored = await h.ownerQuery<{ found: string }>(
      `SELECT t.found FROM (
         SELECT a::text AS found FROM audit.audit_entries a WHERE company_id = $1
         UNION ALL SELECT o::text FROM intelligence.event_outbox o WHERE company_id = $1
         UNION ALL SELECT e::text FROM intelligence.event_log e WHERE company_id = $1
         UNION ALL SELECT l::text FROM operational.limit_lifts l WHERE company_id = $1) AS t
        WHERE position($2 IN t.found) > 0 OR position($3 IN t.found) > 0`,
      [w.companyId, FIXTURE_PASSWORD, WRONG_PASSWORD],
    );
    expect(stored.rows).toEqual([]);
    const logs = JSON.stringify(h.logs.lines());
    expect([logs.includes(FIXTURE_PASSWORD), logs.includes(WRONG_PASSWORD), logs.includes(`"${code}"`)]).toEqual([false, false, false]);
    const [entry] = await entries(h, w.companyId);
    expect(JSON.stringify([entry!.previous_value, entry!.new_value]).includes(code)).toBe(false);
  });

  it('G3-191: the port refuses a unit of caused work', async () => {
    let refusal: unknown;
    let run: (() => Promise<unknown>) | undefined;
    const { h, w } = await rows.fresh();
    const probe: ModuleRegistration = {
      name: 'gate_reentry',
      requiresPorts: [ceoReentryPort],
      apiRouters: {
        '/__reentry': (deps) => {
          const port = deps.ports.get(ceoReentryPort);
          run = () => {
            const system = createSystemContext(w.companyId, 'script');
            const caused = createExecutionContext({
              companyId: toCompanyId(w.companyId), actor: system.actor, causation: { eventId: randomUUID(), humanActorId: w.ceo.userId },
            });
            return deps.runInTransaction(caused, async (uow) => {
              await port.prepare(uow).catch((error: unknown) => (refusal = error));
            });
          };
          return Router();
        },
      },
    };
    await operationalGate(h, { operational: portFakes(), extraModules: [probe] });
    await expect(run!()).rejects.toThrow();
    expect((refusal as Error).name).toBe('HumanActorRequiredError');
  });

  it('G3-191: with the option off the API does not start, naming the port; the worker process starts', async () => {
    const { h } = await rows.fresh();
    const operational = (await loadOperational()).createOperationalModule(portFakes());
    const modules = (provideCeoReentry: boolean) => [
      createIdentityModule({ requireArchivedWork: true, provideCeoReentry }), tenantModule, operational,
    ];
    await expect(
      h.buildApp({ env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }), modules: modules(false), emailTransport: recordingEmail().transport }),
    ).rejects.toThrow(/identity\.ceoReentry/);
    await expect(h.createTestWorker({ modules: modules(true), emailTransport: recordingEmail().transport })).resolves.toBeDefined();
  });
});

describe('G3-192 a lift is never changed', () => {
  it('G3-192: update, delete and truncate are 42501 to the app and the owner; the app names no lifted_at', async () => {
    const { h, g, w } = await rows.fresh();
    data(await lift(g, w.tokens.ceo, w.worker1.userId), 201);
    const where = `WHERE company_id = '${w.companyId}'`;
    for (const sql of [
      `UPDATE operational.limit_lifts SET user_id = '${w.worker2.userId}' ${where}`,
      `UPDATE operational.limit_lifts SET lifted_at = now() ${where}`,
      `DELETE FROM operational.limit_lifts ${where}`,
      'TRUNCATE operational.limit_lifts',
    ]) {
      expect([sql, await asRole(h, 'ledger_app', sql)]).toEqual([sql, expect.objectContaining({ ok: false, code: '42501' })]);
      expect([sql, await asOwner(h, sql)]).toEqual([sql, expect.objectContaining({ ok: false, code: '42501' })]);
    }
    const named = `INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by, lifted_at)
      VALUES ('${w.companyId}', gen_random_uuid(), '${w.worker1.userId}', '${w.ceo.userId}', now())`;
    expect(await asRole(h, 'ledger_app', named)).toMatchObject({ ok: false, code: '42501' });
    expect(await lifts(h, w.companyId)).toHaveLength(1);
  });
});
