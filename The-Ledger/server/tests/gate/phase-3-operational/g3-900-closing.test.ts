/**
 * The rows the closing review of Phase 3 found narrower than their text: G3-10, 22, 67, 77 and 81. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.5, 4.9, 4.10, 9.
 */
import { randomUUID } from 'node:crypto';
import request, { type Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { modules as registered } from '../../../modules/registry.ts';
import { createReviewCentreModule } from '../../../modules/review_centre/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { bounded, deferred } from '../../support/latch.ts';
import { createPrng, seededRuns, waitForLockWaiters } from '../../support/phase1/race.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { withAuditInsertRevoked } from '../../support/unit-helpers.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import { sessionOf, start as send } from '../../support/phase2/http.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER } from '../../support/phase2/seed.ts';
import { apiEnv } from '../../support/test-env.ts';
import { noCatalogue } from '../../support/phase4/catalogue.ts';
import { call, newSite, ROUTES, tokenOf, unchanged, type Method } from '../../support/phase3/api.ts';
import { addUser, addWorker, closer, data, job, newJob, refused, ROUTES_32, type Closer } from '../../support/phase3/api-2.ts';
import { auditEntries, loadOperational, providesArchivedWork, recordedEvents, requiresCeoReentry, seedSite, seedClient } from '../../support/phase3/part-1.ts';
import { day, seedAssignment, seedJobRate } from '../../support/phase3/part-2.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';
import {
  bench33, close, completedBody, endBody, gate33, hand, handBody, msIso, seedShift, startBody, stored, who, worker, ROUTES_33,
} from '../../support/phase3/shifts.ts';

let review: Closer;
const rows = bench33(async (h) => {
  review = await closer();
  return gate33(h, { operational: { exposeClosurePort: true }, extraModules: [review.module] });
});

type Fresh = Awaited<ReturnType<typeof rows.fresh>>;

/** Days counted from one reading of today, so that a row that runs across midnight keeps its dates apart. */
function fromToday(): (offset: number) => string {
  const today = Date.parse(day(0));
  return (offset) => new Date(today + offset * 86_400_000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// G3-22
// ---------------------------------------------------------------------------

describe('G3-22 a CEO who manages the job is made a PM while their write waits', () => {
  /** The actor manages the job, so after the change the right of a PM would pass: only the changed role can refuse. */
  async function scene(what: 'the hand entry' | 'the PM close') {
    const { h, g, w } = await rows.fresh();
    const { user, token } = await addUser(h, g, w.companyId, 'ceo');
    const made = await job(h, w, { status: 'active', workers: [w.worker1.userId], assignedPmId: user.userId });
    const entry = await handBody(h, w.worker1.userId);
    const shiftId = what === 'the PM close' ? await seedShift(h, { ...who(w, made), endedAt: null }) : entry.shiftId;
    const closing = { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' };
    const write = (as: string) =>
      what === 'the hand entry' ? hand(g, as, made.jobId, entry) : close(g, as, made.jobId, shiftId, closing);
    return { h, g, w, user, token, shiftId, write };
  }

  it.each(['the hand entry', 'the PM close'] as const)('G3-22: %s is 403 and writes nothing, and the same PM may send it after', async (what) => {
    const { h, g, w, user, token, shiftId, write } = await scene(what);
    const hold = await holdThenCommit(h, LOCK_GUARD_AND_USER, [user.userId]);
    await unchanged(h, [w.companyId], async () => {
      let answer: Promise<Response>;
      try {
        answer = send(write(token));
        await waitForLockWaiters(h, 1);
        await hold.commit(["UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [user.userId]]);
      } finally {
        await hold.release();
      }
      refused(await answer, 'FORBIDDEN', what);
    });
    // The control: the job is theirs, so a PM's right was never what refused.
    const again = await write(await tokenOf(g, user));
    expect([again.status, again.body.error]).toEqual([what === 'the hand entry' ? 201 : 200, undefined]);
    expect((await stored(h, 'shifts', w.companyId, shiftId))!.status).toBe('ended');
  });
});

// ---------------------------------------------------------------------------
// G3-67
// ---------------------------------------------------------------------------

describe('G3-67 the outbox write fails', () => {
  interface Command {
    readonly events: readonly string[];
    readonly ok: number;
    prepare(at: Fresh): Promise<() => ReturnType<typeof call>>;
  }

  /** Worker1 on another job of this day, so that a job moved or reopened onto it clashes. */
  const holding = async ({ h, w }: Fresh, from: string) =>
    (await job(h, w, { status: 'active', workers: [w.worker1.userId], from })).jobId;

  const commands: Record<string, Command> = {
    'an assignment removal': {
      events: ['WorkerRemovedFromJob'],
      ok: 200,
      async prepare({ g, w }) {
        return () => call(g, 'post', `/jobs/${w.jobs.active}/assignments/${w.assignments.active}/remove`, w.tokens.ceo);
      },
    },
    "the closure port's close": {
      events: ['JobClosed'],
      ok: 200,
      async prepare({ g, w }) {
        return () => call(g, 'post', `/__close/${w.jobs.pending_closure}`, w.tokens.ceo, {});
      },
    },
    'an override on dates': {
      events: ['SchedulingConflictDetected', 'SchedulingConflictOverridden'],
      ok: 200,
      async prepare(at) {
        const on = fromToday();
        const other = await holding(at, on(1500));
        const moved = await job(at.h, at.w, { status: 'active', workers: [at.w.worker1.userId], from: on(1501) });
        const body = { scheduledDate: on(1500), scheduledEndDate: null, overrideConflicts: [{ workerId: at.w.worker1.userId, jobId: other }] };
        return () => call(at.g, 'post', `/jobs/${moved.jobId}/dates`, at.w.tokens.ceo, body);
      },
    },
    'an override on reopen': {
      events: ['SchedulingConflictDetected', 'SchedulingConflictOverridden'],
      ok: 200,
      async prepare(at) {
        const on = fromToday();
        const other = await holding(at, on(1600));
        const done = await job(at.h, at.w, { status: 'pending_closure', workers: [at.w.worker1.userId], from: on(1600) });
        const body = { overrideConflicts: [{ workerId: at.w.worker1.userId, jobId: other }] };
        return () => call(at.g, 'post', `/jobs/${done.jobId}/reopen`, at.w.tokens.ceo, body);
      },
    },
    'the approval of a cancellation request': {
      events: ['JobCancelled'],
      ok: 200,
      async prepare({ g, w }) {
        return () => call(g, 'post', `/cancellation-requests/${w.cancellationRequestId}/approve`, w.tokens.ceo, {});
      },
    },
  };

  it.each(Object.keys(commands))('G3-67: %s changes nothing when the outbox write fails, then succeeds', async (name) => {
    const at = await rows.fresh();
    const one = commands[name]!;
    const go = await one.prepare(at);
    await unchanged(at.h, [at.w.companyId], async () => {
      const res = await withRevoked(at.h, 'intelligence.event_outbox', 'INSERT', async () => go().then((x) => x));
      expect([res.status, res.body.data]).toEqual([500, undefined]);
    });
    const before = (await recordedEvents(at.h, at.w.companyId)).length;
    data(await go(), one.ok, name);
    const added = (await recordedEvents(at.h, at.w.companyId)).slice(before).map((e) => e.event_type);
    expect(added.sort()).toEqual([...one.events].sort());
  });
});

// ---------------------------------------------------------------------------
// G3-77, the intake half
// ---------------------------------------------------------------------------

describe('G3-77 closure against the intake of a submission', () => {
  type Locked = (uow: unknown, jobId: string) => Promise<string | { status: string } | null>;
  const statusOf = (found: Awaited<ReturnType<Locked>>) => (typeof found === 'object' && found !== null ? found.status : found);

  async function scene() {
    const at = await rows.fresh();
    const jobId = at.w.jobs.pending_closure;
    const r = await operationalRunner(at.h);
    const lock = r.index.lockJobForSubmission as Locked;
    const intake = (hold?: { reached(): void; release: Promise<void> }) =>
      r.unit('identity', at.w.ceo, async (uow) => {
        const found = await lock(uow, jobId);
        hold?.reached();
        await hold?.release;
        return statusOf(found);
      });
    const closure = (without?: 'lock') => call(at.g, 'post', `/__close/${jobId}`, at.w.tokens.ceo, without ? { without } : {});
    return { ...at, jobId, intake, closure };
  }

  it.each([
    ['lockForClosure', 'locked', undefined],
    ['close', 'closed', 'lock'],
  ] as const)('G3-77: %s first: the intake waits for it and finds the job closed', async (_what, at, without) => {
    const { h, intake, closure } = await scene();
    const held = deferred<void>();
    const release = deferred<void>();
    review.pause = async (where) => {
      if (where !== at) return;
      held.resolve();
      await release.promise;
    };
    let got: Promise<unknown>;
    try {
      const answer = send(closure(without));
      await bounded(held.promise, undefined, 'the closure did not get there');
      got = intake();
      got.catch(() => undefined);
      await waitForLockWaiters(h, 1);
      release.resolve();
      data(await answer);
    } finally {
      release.resolve();
      review.pause = undefined;
    }
    expect(await got).toBe('closed');
  });

  it.each([
    ['lockForClosure', undefined],
    ['close', 'lock'],
  ] as const)('G3-77: the intake first: %s waits for it', async (_what, without) => {
    const { h, w, jobId, intake, closure } = await scene();
    const held = deferred<void>();
    const release = deferred<void>();
    const got = intake({ reached: () => held.resolve(), release: release.promise });
    got.catch(() => undefined);
    let reached = false;
    review.pause = async () => {
      reached = true;
    };
    try {
      await bounded(held.promise, undefined, 'the job was not locked');
      const answer = send(closure(without));
      await waitForLockWaiters(h, 1);
      // Nothing of the closure has passed the job's lock.
      expect(reached).toBe(false);
      expect((await auditEntries(h, w.companyId, { type: 'job_closed', sourceObjectId: jobId })).length).toBe(0);
      release.resolve();
      data(await answer);
    } finally {
      release.resolve();
      review.pause = undefined;
    }
    expect(await got).toBe('pending_closure');
  });
});

describe('G3-77 the close’s own lock and the intake’s shared one', () => {
  it('G3-77: a start committing first: `close` with no `lockForClosure` before it waits, then refuses', async () => {
    const { h, g, w } = await rows.fresh();
    const jobId = w.jobs.pending_closure;
    const body = await startBody(h, jobId, { startedAt: await msIso(h, -600) });
    const hold = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE', [jobId]);
    let both: Promise<Response[]>;
    try {
      const started = send(worker.start(g, w.tokens.worker1, body));
      await waitForLockWaiters(h, 1);
      const closed = send(call(g, 'post', `/__close/${jobId}`, w.tokens.ceo, { without: 'lock' }));
      both = Promise.all([started, closed]);
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    const [started, closed] = await both;
    expect([started!.status, closed!.status, closed!.body.error?.code]).toEqual([201, 422, 'SHIFT_IN_PROGRESS']);
    expect((await stored(h, 'shifts', w.companyId, body.shiftId))!.status).toBe('in_progress');
    expect(await h.ownerQuery('SELECT status FROM operational.jobs WHERE job_id = $1', [jobId]).then((r) => r.rows)).toEqual([{ status: 'pending_closure' }]);
  });

  it('G3-77: while one intake holds the job, a second one finishes', async () => {
    const { h, w } = await rows.fresh();
    const r = await operationalRunner(h);
    const lock = r.index.lockJobForSubmission as (uow: unknown, jobId: string) => Promise<unknown>;
    const held = deferred<void>();
    const release = deferred<void>();
    const intake = (hold: boolean) =>
      r.unit('identity', w.ceo, async (uow) => {
        await lock(uow, w.jobs.active);
        if (hold) {
          held.resolve();
          await release.promise;
        }
        return 'done';
      });
    const first = intake(true);
    first.catch(() => undefined);
    let second: Promise<string> | undefined;
    try {
      await bounded(held.promise, undefined, 'the job was not locked');
      second = intake(false);
      second.catch(() => undefined);
      expect(await bounded(second, undefined, 'the second intake waited for the first')).toBe('done');
    } finally {
      release.resolve();
      await Promise.allSettled([first, second]);
    }
  });
});

// ---------------------------------------------------------------------------
// G3-67, the closure port and the history
// ---------------------------------------------------------------------------

describe('G3-67 the audit write of the closure port fails', () => {
  it.each([
    ['close', {}, 'job_closed'],
    ['recordBlocked', { blocked: { timesheet: 1, report: 0, expense: 0 } }, 'job_closure_blocked'],
  ] as const)('G3-67: `%s` changes nothing when the audit write fails, then succeeds', async (_name, body, type) => {
    const { h, g, w } = await rows.fresh();
    const jobId = w.jobs.pending_closure;
    const go = () => call(g, 'post', `/__close/${jobId}`, w.tokens.ceo, body);
    await unchanged(h, [w.companyId], async () => {
      const res = await withAuditInsertRevoked(h, async () => go().then((x) => x));
      expect([res.status, res.body.data]).toEqual([500, undefined]);
    });
    data(await go());
    expect(await auditEntries(h, w.companyId, { type, sourceObjectId: jobId })).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// G3-12, the role before anything sent
// ---------------------------------------------------------------------------

describe('G3-12 a worker and the management routes of 3.1 to 3.3', () => {
  const MANAGEMENT = [
    ...ROUTES.filter((r) => !r.roles.includes('worker')),
    ...ROUTES_32.filter((r) => !r.roles.includes('worker')),
    ...ROUTES_33.filter((r) => !r.roles.includes('worker')),
    { method: 'post' as const, path: '/limit-lifts' },
  ];

  it('G3-12: a worker is 403, never 400, with a bad query, body or id on any of them', async () => {
    const { g, w } = await rows.fresh();
    const wrong: unknown[] = [];
    for (const r of MANAGEMENT) {
      const good = r.path.replace(/:\w+/g, () => randomUUID());
      const bad = r.path.replace(/:\w+/g, 'gate');
      const body = r.method === 'get' ? undefined : { gate: 1 };
      for (const path of [`${good}?x=1`, good, bad]) {
        const res = await call(g, r.method as Method, path, w.tokens.worker1, body);
        if (res.status !== 403) wrong.push([r.method, r.path, path === good ? 'body' : path === bad ? 'id' : 'query', res.status]);
      }
    }
    expect(MANAGEMENT.length).toBeGreaterThan(50);
    expect(wrong).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// G3-10, the routes that are not Operational's
// ---------------------------------------------------------------------------

describe('G3-10 a worker and the routes of Identity and the tenant', () => {
  const SIGNED = [
    'GET /auth/me', 'GET /auth/me/two-factor', 'POST /auth/me/two-factor/replace', 'POST /auth/me/two-factor/replace/confirm',
    'POST /auth/me/two-factor/recovery-codes', 'POST /auth/sessions/revoke-all', 'GET /auth/users', 'POST /auth/users',
    'GET /auth/users/:userId', 'POST /auth/users/:userId/role', 'POST /auth/users/:userId/deactivate',
    'GET /auth/users/:userId/reactivation', 'POST /auth/users/:userId/reactivate', 'POST /auth/users/:userId/two-factor/reset',
    'POST /auth/users/:userId/sessions/revoke', 'POST /auth/users/:userId/invitation', 'GET /tenant/configuration',
    'PATCH /tenant/configuration',
  ];
  const PUBLIC = [
    'POST /auth/login', 'POST /auth/login/code', 'POST /auth/login/code/resend', 'POST /auth/two-factor/setup',
    'POST /auth/two-factor/setup/confirm', 'POST /auth/refresh', 'POST /auth/refresh/logout', 'POST /auth/password-reset',
    'POST /auth/password-reset/confirm',
  ];

  it('G3-10: the app registers these routes beside Operational’s and the Review Centre’s, and no other', async () => {
    const h = rows.harness();
    const index = await loadOperational();
    // The registered Operational, whose ports Review Centre provides: with fakes of them it is not required, and refused.
    const operational = index.operationalModule;
    const built = await h.buildApp({
      env: apiEnv(),
      modules: [
        createIdentityModule({ requireArchivedWork: providesArchivedWork(operational), provideCeoReentry: requiresCeoReentry(operational) }),
        tenantModule,
        operational,
        // Phase 4: registered too. Its routes are Phase 4's own rows.
        createReviewCentreModule({ usageCatalogue: noCatalogue, requireApprovalEffects: false }),
      ],
      emailTransport: recordingEmail().transport,
      passwordEngine: passwordEngine(),
    });
    // The application's own list, so that a module added to it is not missed here.
    expect(registered.map((m) => m.name)).toEqual(expect.arrayContaining(['identity', 'operational', 'review_centre', 'tenant']));
    const registries = built.registries!;
    const found: string[] = [];
    for (const mounted of registries.apiRouters.filter((m) => m.module !== 'operational' && m.module !== 'review_centre')) {
      const stack = (mounted.router as unknown as { stack: Array<{ name?: string; route?: { path: string; methods: Record<string, boolean> } }> }).stack;
      // A mounted router would hide routes; the one handler that is no route turns HEAD and OPTIONS away.
      expect(stack.filter((layer) => !layer.route && layer.name === 'router')).toEqual([]);
      expect([mounted.namespace, stack.filter((layer) => !layer.route).length]).toEqual([mounted.namespace, 1]);
      for (const { route } of stack) {
        if (route === undefined) continue;
        for (const method of Object.keys(route.methods)) found.push(`${method.toUpperCase()} ${mounted.namespace}${route.path}`);
      }
    }
    expect(found.sort()).toEqual([...SIGNED].sort());
    expect(registries.publicRoutes.map((r) => `${r.method} ${r.path}`).sort()).toEqual([...PUBLIC].sort());
    expect(registries.portalRouters).toEqual([]);
  });

  it('G3-10: a worker is shown no rate, classification or amount by any of them', async () => {
    const { h, g, w } = await rows.fresh();
    await seedJobRate(h, w.companyId, w.jobs.active, w.worker1.userId, w.ceo.userId, '6283.29');
    const answers: Array<{ name: string; status: number; text: string }> = [];
    const note = (name: string, res: Response) =>
      answers.push({ name, status: res.status, text: JSON.stringify([res.body, res.headers]) });
    const token = w.tokens.worker1;
    const bad = { rate: '1.00', classification: 'x', companyId: w.companyId, userId: w.worker2.userId };
    const look = async (name: string, path: string, as: string, body?: unknown) => {
      const method = name.split(' ')[0]!.toLowerCase() as Method;
      note(name, await call(g, method, path, as, method === 'get' ? undefined : body));
    };
    // Signing out everywhere ends the token, so it is last.
    const signed = SIGNED.filter((n) => n !== 'POST /auth/sessions/revoke-all');
    for (const name of signed) {
      const path = name.split(' ')[1]!;
      for (const id of path.includes(':userId') ? [w.worker1.userId, w.worker2.userId, randomUUID()] : ['']) {
        await look(name, path.replace(':userId', id), token, {});
        await look(name, `${path.replace(':userId', id)}?include=rate`, token, bad);
      }
    }
    const refusedRoutes = answers.filter((a) => a.name.includes('/users') || a.name.includes('/tenant') || a.name.includes('two-factor/'));
    expect(refusedRoutes.filter((a) => a.status !== 403).map((a) => [a.name, a.status])).toEqual([]);
    expect(answers.filter((a) => a.name === 'GET /auth/me' || a.name === 'GET /auth/me/two-factor').map((a) => a.status)).toEqual([200, 200, 200, 200]);

    // The public routes as the other worker, with their address, code and cookie, and with bad input. A code is sent
    // once a minute by the database's clock, so the resend straight after the sign-in is the refusal.
    const other = w.worker2;
    note('login bad', await g.post('/login', { email: other.email, password: 'wrong-password-gate', ...bad }));
    const challenge = await g.challenge(other);
    const resent = await g.post('/login/code/resend', { challenge });
    note('login/code/resend', resent);
    note('login/code bad', await g.post('/login/code', { challenge, code: '000000', ...bad }));
    const signedIn = await g.post('/login/code', { challenge, code: g.email.signInCode(other.email) });
    note('login/code', signedIn);
    note('two-factor/setup', await g.post('/two-factor/setup', bad));
    note('two-factor/setup/confirm', await g.post('/two-factor/setup/confirm', bad));
    const refreshed = await g.refresh(sessionOf(signedIn).cookie);
    note('refresh', refreshed);
    note('password-reset', await g.post('/password-reset', { email: other.email }));
    note('password-reset/confirm bad', await g.post('/password-reset/confirm', bad));
    const out = await g.post('/refresh/logout', undefined, { cookie: sessionOf(refreshed).cookie });
    note('logout', out);
    const health = await request(g.app).get('/health').set('Authorization', `Bearer ${token}`);
    note('health', health);
    expect(health.status).toBe(200);
    await look('POST /auth/sessions/revoke-all', '/auth/sessions/revoke-all', token, bad);
    expect([signedIn.status, refreshed.status, out.status, answers.at(-1)!.status]).toEqual([200, 200, 204, 204]);
    expect(answers.filter((a) => a.status >= 500 || a.status === 429).map((a) => [a.name, a.status])).toEqual([['login/code/resend', 429]]);

    // The markers of the seed, and no key of money. `ratelimit` headers are not one.
    const money = /7391\.17|6283\.29|5529\.07|4471\.53|"rate(?!limit)|"baseRate|"overrideRate|"classification|"paymentTerms|"value"/i;
    expect(answers.filter((a) => money.test(a.text)).map((a) => [a.name, a.text])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// G3-81, the commands that lock several workers
// ---------------------------------------------------------------------------

describe('G3-81 a stress run over shared workers', () => {
  const WAVES = 4;

  async function scene() {
    const at = await rows.fresh();
    const { h, g, w } = at;
    const dayOn = fromToday();
    const crew: Array<{ userId: string; token: string }> = [];
    for (let i = 0; i < 6; i += 1) {
      const user = await addWorker(h, w);
      crew.push({ userId: user.userId, token: (await g.signIn(user)).accessToken });
    }
    const before = await msIso(h, -86_400);
    const ago = (seconds: number) => new Date(new Date(before).getTime() + seconds * 1000).toISOString();
    /** Assigned a second apart in the order given, long enough ago to contain any record. */
    const assignAll = async (jobId: string, people: typeof crew) => {
      for (const [i, person] of people.entries()) {
        await seedAssignment(h, w.companyId, jobId, person.userId, w.ceo.userId, { assignedAt: ago(i) });
      }
    };
    const open = async (status: 'draft' | 'active', on: number, people: typeof crew) => {
      const { jobId } = await job(h, w, { from: dayOn(on) });
      await assignAll(jobId, people);
      if (status === 'active') await h.ownerQuery(`UPDATE operational.jobs SET status = 'scheduled' WHERE job_id = $1`, [jobId]);
      if (status === 'active') await h.ownerQuery(`UPDATE operational.jobs SET status = 'active' WHERE job_id = $1`, [jobId]);
      return jobId;
    };
    // A and B share every worker, assigned in opposite order.
    const a = await open('active', 100, crew);
    const b = await open('active', 200, [...crew].reverse());
    const c = await open('draft', 300, []);
    const d = await open('draft', 400, []);
    const spareSite = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
    const spareClient = await seedClient(h, w.companyId, w.ceo.userId);
    const clientSite = await seedSite(h, w.companyId, spareClient, w.ceo.userId, { assignedPmId: w.pm1.userId });
    const r = await operationalRunner(h);
    // A command locks its own sender first (4.10): from one account the commands would only queue behind each other.
    const ceos = [w.tokens.ceo];
    for (let i = 0; i < 7; i += 1) ceos.push((await addUser(h, g, w.companyId, 'ceo')).token);
    let turn = 0;
    const nextCeo = () => ceos[turn++ % ceos.length]!;
    /** An active job and one waiting to be reopened, on two days of their own, with the whole crew in opposite orders. */
    const pair = async (on: number) => {
      const p = await open('active', on, crew);
      const q = await open('active', on + 1, [...crew].reverse());
      await h.ownerQuery(`UPDATE operational.jobs SET status = 'pending_closure', completed_at = clock_timestamp() WHERE job_id = $1`, [q]);
      return { p, q, to: on + 1 };
    };
    return { ...at, dayOn, crew, a, b, c, d, open, spareSite, spareClient, clientSite, pair, nextCeo, runner: r };
  }

  type Scene = Awaited<ReturnType<typeof scene>>;
  interface Sent { readonly label: string; readonly status: number; readonly code: string | undefined }

  const q = async <T>(s: Scene, sql: string, values: unknown[] = [s.w.companyId]) => (await s.h.ownerQuery<T & object>(sql, values)).rows;

  /** Each entry starts from what the one before left, and the last leaves what is stored. */
  async function chain(s: Scene, sourceId: string, types: string[], key: string, from: unknown, stored: unknown) {
    let now = from;
    const entries = (await auditEntries(s.h, s.w.companyId, { sourceObjectId: sourceId })).filter((e) => types.includes(e.entry_type));
    for (const e of entries) {
      expect([sourceId, e.entry_type, (e.previous_value as Record<string, unknown>)[key]]).toEqual([sourceId, e.entry_type, now]);
      now = (e.new_value as Record<string, unknown>)[key];
    }
    expect([sourceId, key, now]).toEqual([sourceId, key, stored]);
  }

  async function run(seed: number, succeeded: Set<string>) {
    const s = await scene();
    const { h, g, w, crew, a, b, c, d, spareSite, spareClient, clientSite, dayOn } = s;
    /** The jobs cancelled or sent to closure, with the day each was made on. */
    const ending = new Map<string, number>();
    const prng = createPrng(seed);
    const all: Sent[] = [];
    const lockForSubmission = s.runner.index.lockJobForSubmission as (uow: unknown, jobId: string) => Promise<unknown>;
    const post = (path: string, body: unknown = {}) => call(g, 'post', path, s.nextCeo(), body);
    const dates = (jobId: string, on: number) => () => post(`/jobs/${jobId}/dates`, { scheduledDate: dayOn(on), scheduledEndDate: null });
    const home = new Map([[a, dayOn(100)], [b, dayOn(200)]]);
    const seededPm = w.pm1.userId;
    let openShifts: Array<{ token: string; shiftId: string }> = [];
    let lastOnC: string | undefined;

    for (let wave = 0; wave < WAVES; wave += 1) {
      // Between waves, alone: no open shift, A and B apart, B waiting to be reopened, the spares open for business.
      for (const one of openShifts) data(await worker.end(g, one.token, one.shiftId, await endBody(h)));
      openShifts = [];
      // B may still wait to be reopened, and takes no new dates until it is.
      data(await dates(a, 1000 + wave)());
      data(await dates(c, 4000 + wave)());
      data(await post(`/jobs/${b}/reopen`));
      data(await dates(b, 2000 + wave)());
      data(await post(`/jobs/${b}/pending-closure`));
      data(await post(`/sites/${spareSite}/status`, { status: 'active' }));
      data(await post(`/clients/${spareClient}/status`, { status: 'active' }));
      const removable = await seedAssignment(h, w.companyId, d, crew[wave % 3]!.userId, w.ceo.userId);
      const joining = await addWorker(h, w);
      const archived = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
      // Two active jobs of their own with two workers each, to be cancelled and sent to closure under their starts.
      const toCancel = await s.open('active', 7000 + wave * 2, crew.slice(0, 2));
      const toClose = await s.open('active', 7001 + wave * 2, crew.slice(2, 4));
      ending.set(toCancel, 7000 + wave * 2).set(toClose, 7001 + wave * 2);
      const onArchived = () => post('/jobs', newJob(w, { siteId: archived, scheduledDate: dayOn(3000 + wave) }));

      const ops: Array<[string, () => PromiseLike<{ status: number; body?: any }>]> = [
        // Both take every worker of their job; where either is allowed first, the other clashes.
        ['dates', dates(a, 2000 + wave)],
        ['dates', dates(b, 1000 + wave)],
        ['reopen', () => post(`/jobs/${b}/reopen`)],
        ['assign', () => post(`/jobs/${c}/assignments`, { workerId: crew[wave]!.userId })],
        ['dates', dates(c, 2000 + wave)],
        // Nothing else in the run can refuse these two.
        ['assign for certain', () => post(`/jobs/${d}/assignments`, { workerId: joining.userId })],
        // The same pair from a second account: one assignment and one entry.
        ['assign for certain', () => post(`/jobs/${d}/assignments`, { workerId: joining.userId })],
        ['remove for certain', () => post(`/jobs/${d}/assignments/${removable}/remove`)],
        ['remove', () => post(`/jobs/${a}/assignments/${randomUUID()}/remove`)],
        ['create job', () => post('/jobs', newJob(w, { siteId: spareSite, scheduledDate: dayOn(3100 + wave) }))],
        ['create job', () => post('/jobs', newJob(w, { siteId: clientSite, clientId: spareClient, scheduledDate: dayOn(3200 + wave) }))],
        ['create site', () => post('/sites', newSite(spareClient, { assignedPmId: w.pm1.userId }))],
        ['site status', () => post(`/sites/${spareSite}/status`, { status: 'inactive' })],
        ['client status', () => post(`/clients/${spareClient}/status`, { status: 'inactive' })],
        ['archive', () => post(`/sites/${archived}/archive`)],
        ['create on the archived', onArchived],
        ['pm change', () => post(`/jobs/${a}/pm`, { assignedPmId: wave % 2 ? w.pm1.userId : w.pm2.userId })],
        ['pm change', () => post(`/jobs/${b}/pm`, { assignedPmId: wave % 2 ? w.pm1.userId : w.pm2.userId })],
        ['pending closure', () => post(`/jobs/${toClose}/pending-closure`)],
        ['cancel', () => post(`/jobs/${toCancel}/cancel`, { reason: 'Gate stop' })],
        ...[a, b, toCancel, toClose].map((jobId): [string, () => PromiseLike<{ status: number }>] => [
          'intake',
          () => s.runner.unit('identity', w.ceo, (uow) => lockForSubmission(uow, jobId)).then(() => ({ status: 200 })),
        ]),
      ];
      // Moving P onto Q's day and reopening Q: either alone is free, so exactly one of each two must be refused.
      const pairs: Array<Array<Promise<Sent>>> = [];
      // Each pair is sent back to back, wherever it falls among the others.
      const together: Array<typeof ops> = [];
      for (let i = 0; i < 4; i += 1) {
        const { p, q: other, to } = await s.pair(6000 + wave * 8 + i * 2);
        const answers: Array<Promise<Sent>> = [];
        const keep = (label: string, op: () => ReturnType<typeof call>) => () => {
          const answer = op().then((res) => ({ label, status: res.status, code: res.body?.error?.code as string | undefined }));
          answers.push(answer);
          return answer.then(({ status, code }) => ({ status, body: { error: { code } } }));
        };
        const two: typeof ops = [['pair dates', keep('pair dates', dates(p, to))], ['pair reopen', keep('pair reopen', () => post(`/jobs/${other}/reopen`))]];
        together.push(prng.next() < 0.5 ? two : two.reverse());
        pairs.push(answers);
      }
      // A removal on A of one of the shared workers, who is not sent a record this wave.
      const leaving = (await q<{ assignment_id: string }>(
        s,
        `SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1 AND worker_id = $2 AND removed_at IS NULL`,
        [a, crew[5]!.userId],
      ))[0];
      if (leaving) ops.push(['remove', () => post(`/jobs/${a}/assignments/${leaving.assignment_id}/remove`)]);
      if (lastOnC !== undefined) {
        const last = lastOnC;
        ops.push(['remove', () => post(`/jobs/${c}/assignments/${last}/remove`)]);
      }
      for (const [i, person] of crew.slice(0, 5).entries()) {
        const jobId = i < 4 && prng.next() < 0.5 ? (i < 2 ? toCancel : toClose) : a;
        const startNow = await startBody(h, jobId);
        const record = await completedBody(h, i % 2 ? a : b);
        const entry = await handBody(h, person.userId);
        ops.push(
          ['start', () => worker.start(g, person.token, startNow).then((res) => {
            if (res.status === 201) openShifts.push({ token: person.token, shiftId: startNow.shiftId });
            return res;
          })],
          ['record', () => worker.start(g, person.token, record)],
          ['hand entry', () => hand(g, s.nextCeo(), i % 2 ? b : a, entry)],
        );
      }

      const groups = [...ops.map((op) => [op]), ...together]
        .map((group) => [prng.next(), group] as const)
        .sort((x, y) => x[0] - y[0])
        .map((x) => x[1]);
      // In batches of about 14, a pair never split: the pool has four connections and gives up on a fifth waiter after
      // five seconds, which a slow machine reaches with the whole wave behind the same locks.
      const total = groups.reduce((n, group) => n + group.length, 0);
      const size = total / Math.round(total / 14);
      const batches: Array<typeof ops> = [[]];
      let placed = 0;
      for (const group of groups) {
        if (placed >= batches.length * size) batches.push([]);
        batches.at(-1)!.push(...group);
        placed += group.length;
      }
      const got: Sent[] = [];
      for (const batch of batches) {
        const settled = await Promise.allSettled(batch.map(async ([label, op]): Promise<Sent> => {
          const res = await op();
          return { label, status: res.status, code: res.body?.error?.code };
        }));
        for (const one of settled) {
          if (one.status === 'rejected') throw one.reason;
          got.push(one.value);
        }
      }
      all.push(...got);
      expect(got.filter((r) => r.status >= 500)).toEqual([]);
      expect(got.filter((r) => r.label.endsWith('for certain') && r.status > 201)).toEqual([]);
      for (const two of pairs) {
        const answers = await Promise.all(two);
        expect(answers.map((r) => `${r.status} ${r.code ?? ''}`).sort()).toEqual(['200 ', '409 SCHEDULING_CONFLICT']);
      }
      lastOnC = (await q<{ assignment_id: string }>(
        s, `SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1 AND removed_at IS NULL LIMIT 1`, [c],
      ))[0]?.assignment_id;

      // No worker holds two jobs on one day: no override was ever sent.
      expect(await q(s, `
        SELECT x.worker_id, x.job_id, y.job_id AS other
          FROM operational.job_assignments x
          JOIN operational.jobs j ON j.company_id = x.company_id AND j.job_id = x.job_id
          JOIN operational.job_assignments y ON y.company_id = x.company_id AND y.worker_id = x.worker_id AND y.job_id > x.job_id AND y.removed_at IS NULL
          JOIN operational.jobs k ON k.company_id = y.company_id AND k.job_id = y.job_id
         WHERE x.company_id = $1 AND x.removed_at IS NULL AND x.worker_id = ANY($2)
           AND j.status IN ('draft', 'scheduled', 'active') AND k.status IN ('draft', 'scheduled', 'active')
           AND daterange(j.scheduled_date, coalesce(j.scheduled_end_date, j.scheduled_date), '[]')
            && daterange(k.scheduled_date, coalesce(k.scheduled_end_date, k.scheduled_date), '[]')`,
        [w.companyId, crew.map((p) => p.userId)])).toEqual([]);
      // No shift stands open on a finished job.
      expect(await q(s, `SELECT x.shift_id FROM operational.shifts x JOIN operational.jobs j USING (company_id, job_id)
                          WHERE x.company_id = $1 AND x.status = 'in_progress' AND j.status IN ('closed', 'cancelled')`)).toEqual([]);
    }

    expect(h.logs.raw().join('\n')).not.toMatch(/40P01|deadlock detected/);
    for (const r of all) if (r.status < 300) succeeded.add(r.label);
    expect(await q(s, `SELECT job_id, worker_id FROM operational.job_assignments WHERE company_id = $1 AND removed_at IS NULL
                        GROUP BY job_id, worker_id HAVING count(*) > 1`)).toEqual([]);

    // The entries, one to one with the changes. The seed wrote none.
    const entries = await auditEntries(h, w.companyId);
    for (const jobId of [a, b, c, d, ...ending.keys()]) {
      const of = (type: string) => entries.filter((e) => e.entry_type === type && e.job_id === jobId);
      const made = await q<{ assignment_id: string; assigned_at: string; removed: boolean }>(
        s, `SELECT assignment_id, removed_at IS NOT NULL AS removed FROM operational.job_assignments WHERE job_id = $1`, [jobId],
      );
      const seeded = jobId === a || jobId === b ? 6 : ending.has(jobId) ? 2 : jobId === d ? WAVES : 0;
      expect([jobId, of('job_worker_assigned').length]).toEqual([jobId, made.length - seeded]);
      expect([jobId, of('job_worker_removed').length]).toEqual([jobId, made.filter((m) => m.removed).length]);
      const [row] = await q<{ status: string; pm: string; from: string }>(
        s, `SELECT status, assigned_pm_id AS pm, scheduled_date::text AS from FROM operational.jobs WHERE job_id = $1`, [jobId],
      );
      const seededStatus = jobId === c || jobId === d ? 'draft' : 'active';
      await chain(s, jobId, ['job_pending_closure', 'job_reopened', 'job_cancelled', 'job_activated', 'job_scheduled'], 'status', seededStatus, row!.status);
      await chain(s, jobId, ['job_schedule_updated'], 'scheduledDate', home.get(jobId) ?? dayOn(ending.get(jobId) ?? (jobId === c ? 300 : 400)), row!.from);
      await chain(s, jobId, ['job_pm_reassigned'], 'assignedPmId', seededPm, row!.pm);
    }
    const [site] = await q<{ status: string }>(s, `SELECT status FROM operational.sites WHERE site_id = $1`, [spareSite]);
    const [client] = await q<{ status: string }>(s, `SELECT status FROM operational.clients WHERE client_id = $1`, [spareClient]);
    await chain(s, spareSite, ['site_status_changed'], 'status', 'active', site!.status);
    await chain(s, spareClient, ['client_status_changed'], 'status', 'active', client!.status);
    // Nothing new under an inactive parent, in the order the history was written.
    const active = { site: true, client: true };
    for (const e of entries) {
      const next = (e.new_value as { status?: string } | null)?.status === 'active';
      if (e.entry_type === 'site_status_changed' && e.source_object_id === spareSite) active.site = next;
      if (e.entry_type === 'client_status_changed' && e.source_object_id === spareClient) active.client = next;
      if (e.entry_type === 'job_created' && e.site_id === spareSite) expect(['a job at the inactive site', active.site]).toEqual(['a job at the inactive site', true]);
      if ((e.entry_type === 'job_created' || e.entry_type === 'site_created') && e.client_id === spareClient) {
        expect([e.entry_type, active.client]).toEqual([e.entry_type, true]);
      }
    }
    // Archived, or holding an open job: never both.
    expect(await q(s, `SELECT x.site_id FROM operational.sites x JOIN operational.jobs j USING (company_id, site_id)
                        WHERE x.company_id = $1 AND x.status = 'archived' AND j.status NOT IN ('closed', 'cancelled')`)).toEqual([]);
  }

  it('G3-81: assign, remove, dates, reopen, archive, inactivate, creation, client status, a PM change and intake, mixed with starts and hand entries', async () => {
    const succeeded = new Set<string>();
    await seededRuns('G3-81-closing', 3, async (prng) => run(Math.floor(prng.next() * 2 ** 31), succeeded));
    // The run is of commands that do things: each of these got through at least once.
    const needed = ['dates', 'reopen', 'assign', 'remove', 'start', 'record', 'hand entry', 'create job', 'create site', 'site status', 'client status', 'pm change', 'intake', 'pending closure', 'cancel', 'archive'];
    expect(needed.filter((label) => !succeeded.has(label))).toEqual([]);
  }, 300_000);
});
