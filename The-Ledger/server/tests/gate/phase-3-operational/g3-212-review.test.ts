/**
 * Who may decide a request, what an approval compares, what a PM's cancel rests on, which jobs clash, and what each
 * command records: G3-13, 15, 66, 89, 119, 147 to 155, 178. Spec: docs/backend/phases/PHASE-3-operational.md 3.5,
 * 4.2, 4.3, 4.5, 4.10, 4.13, 5.3, 6, 7, 8.
 */
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_USER } from '../../support/phase2/seed.ts';
import { call, everyRow, unchanged } from '../../support/phase3/api.ts';
import {
  addUser, addWorker, bench, data, job, keys, loss, newCancellation, newRateRequest, refused, type World32,
} from '../../support/phase3/api-2.ts';
import { auditEntries, recordedEvents, seedWorkerRate } from '../../support/phase3/part-1.ts';
import { day, decideRequest, seedCancellationRequest, seedJobRate, seedRateRequest, type JobStatus } from '../../support/phase3/part-2.ts';

const rows = bench();

const LOCK_JOB = 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE';
const LOCK_WORKER = 'SELECT 1 FROM operational.worker_profiles WHERE user_id = $1 FOR NO KEY UPDATE';

describe('G3-147 to 151 who may read and decide a request', () => {
  it.each(['rate-requests', 'cancellation-requests'] as const)(
    'G3-151: %s: only the CEO approves and declines, only its requester withdraws, another PM does not see it',
    async (table) => {
      const { h, g, w } = await rows.fresh();
      const rate = table === 'rate-requests';
      const id = rate ? w.rateRequestId : w.cancellationRequestId;
      const path = `/${table}/${id}`;
      const approve = rate ? { normalRateId: w.rateId } : {};
      const { pm1, pm2, worker1, ceo } = w.tokens;
      const ask = rate ? newRateRequest(w) : newCancellation(w.spareActiveId);
      await unchanged(h, [w.companyId], async () => {
        for (const token of [pm1, pm2, worker1]) {
          refused(await call(g, 'post', `${path}/approve`, token, approve), 'FORBIDDEN', 'approve');
          refused(await call(g, 'post', `${path}/decline`, token, {}), 'FORBIDDEN', 'decline');
        }
        refused(await call(g, 'post', `${path}/withdraw`, pm2, {}), 'NOT_FOUND', 'another PM');
        for (const token of [ceo, worker1]) refused(await call(g, 'post', `${path}/withdraw`, token, {}), 'FORBIDDEN', 'withdraw');
        refused(await call(g, 'get', path, pm2), 'NOT_FOUND', 'another PM reads');
        refused(await call(g, 'get', path, worker1), 'FORBIDDEN', 'a worker reads');
        refused(await call(g, 'get', `/${table}`, worker1), 'FORBIDDEN', 'a worker lists');
        expect((await everyRow(g, `/${table}`, pm2, 100)).map((r) => r.requestId)).toEqual([]);
        for (const token of [ceo, worker1]) refused(await call(g, 'post', `/${table}`, token, ask), 'FORBIDDEN', 'ask');
        refused(await call(g, 'post', `/${table}`, pm2, ask), 'FORBIDDEN', 'another PM asks');
      });
      expect(data(await call(g, 'get', path, pm1)).status).toBe('pending');
      expect(data(await call(g, 'post', `${path}/withdraw`, pm1, {})).status).toBe('withdrawn');
    },
  );
});

describe('G3-150 the rates the CEO was shown', () => {
  const shown = async (g: Parameters<typeof call>[0], token: string, id: string) =>
    data(await call(g, 'get', `/rate-requests/${id}`, token)).current as { normalRateId: string; specialRateRowId: string | null };

  it('G3-150: a special request when only the normal rate changed: RATE_CHANGED', async () => {
    const { h, g, w } = await rows.fresh();
    const body = newRateRequest(w, { kind: 'special' });
    data(await call(g, 'post', '/rate-requests', w.tokens.pm1, body), 201);
    const seen = await shown(g, w.tokens.ceo, body.requestId);
    data(await call(g, 'post', `/workers/${w.worker1.userId}/rate`, w.tokens.ceo, { rate: '8855.55' }));
    await unchanged(h, [w.companyId], async () => {
      refused(
        await call(g, 'post', `/rate-requests/${body.requestId}/approve`, w.tokens.ceo, {
          normalRateId: seen.normalRateId, specialRateRowId: seen.specialRateRowId,
        }),
        'RATE_CHANGED',
      );
    });
  });

  const scene = async () => {
    const { h, g, w } = await rows.fresh();
    const worker = await addWorker(h, w, '8811.11');
    const { jobId } = await job(h, w, { workers: [worker.userId] });
    const requestId = await seedRateRequest(h, w.companyId, { jobId, workerId: worker.userId, requestedBy: w.pm1.userId });
    const read = await shown(g, w.tokens.ceo, requestId);
    const approve = () => call(g, 'post', `/rate-requests/${requestId}/approve`, w.tokens.ceo, { normalRateId: read.normalRateId });
    const count = async () =>
      (await h.ownerQuery('SELECT 1 FROM operational.worker_rates WHERE worker_id = $1', [worker.userId])).rows.length;
    return { h, g, w, worker, requestId, approve, count };
  };

  it('G3-150: the rate changes while the approval waits for the worker: RATE_CHANGED, and nothing of the approval', async () => {
    const { h, g, w, worker, requestId, approve, count } = await scene();
    const entries = (await auditEntries(h, w.companyId)).length;
    const hold = await holdThenCommit(h, LOCK_WORKER, [worker.userId]);
    let answer: Promise<Response>;
    try {
      answer = start(approve());
      await waitForLockWaiters(h, 1);
      await seedWorkerRate(h, w.companyId, worker.userId, w.ceo.userId, { rate: '8899.99' });
    } finally {
      await hold.release();
    }
    refused(await answer, 'RATE_CHANGED');
    expect([await count(), (await auditEntries(h, w.companyId)).length]).toEqual([2, entries]);
    expect(data(await call(g, 'get', `/rate-requests/${requestId}`, w.tokens.ceo)).status).toBe('pending');
  });

  it('G3-150: a second CEO changes the rate first, both waiting for the worker: the approval is RATE_CHANGED', async () => {
    const { h, g, w, worker, approve, count } = await scene();
    const second = await addUser(h, g, w.companyId, 'ceo');
    const hold = await holdThenCommit(h, LOCK_WORKER, [worker.userId]);
    let change: Promise<Response>;
    let answer: Promise<Response>;
    try {
      change = start(call(g, 'post', `/workers/${worker.userId}/rate`, second.token, { rate: '8899.99' }));
      await waitForLockWaiters(h, 1);
      answer = start(approve());
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    data(await change);
    refused(await answer, 'RATE_CHANGED');
    expect(await count()).toBe(2);
  });
});

describe('G3-176 the last place under the day limit', () => {
  it('G3-176: at 49, two new requests of one account at once: one is accepted', async () => {
    const { h, g, w } = await rows.fresh();
    // With the world's two, both kinds together.
    for (let i = 0; i < 47; i += 1) {
      const id = await seedCancellationRequest(h, w.companyId, { jobId: w.jobs.scheduled, requestedBy: w.pm1.userId });
      await decideRequest(h, 'cancellation_requests', w.companyId, id, 'withdrawn', w.pm1.userId);
    }
    const hold = await holdThenCommit(h, LOCK_USER, [w.pm1.userId]);
    let answers: Array<Promise<Response>> = [];
    try {
      answers = [
        start(call(g, 'post', '/rate-requests', w.tokens.pm1, newRateRequest(w, { kind: 'special' }))),
        start(call(g, 'post', '/cancellation-requests', w.tokens.pm1, newCancellation(w.spareActiveId))),
      ];
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    const got = await Promise.all(answers);
    expect(got.map((r) => [r.status, r.body.error?.code]).sort()).toEqual([[201, undefined], [429, 'REQUEST_LIMIT']]);
  });
});

describe("G3-119 a PM's cancel is judged by what is so under the job's lock", () => {
  it.each(['the job becomes active', 'a loss appears'] as const)('G3-119: %s while the cancel waits: 403', async (what) => {
    const { h, g, w } = await rows.fresh();
    const { jobId } = await job(h, w, { status: 'scheduled', workers: [w.worker1.userId] });
    const hold = await holdThenCommit(h, LOCK_JOB, [jobId]);
    let answer: Promise<Response>;
    try {
      answer = start(call(g, 'post', `/jobs/${jobId}/cancel`, w.tokens.pm1, { reason: 'Gate' }));
      await waitForLockWaiters(h, 1);
      if (what === 'a loss appears') g.reviewer.losses.set(jobId, [loss()]);
      else await hold.commit([`UPDATE operational.jobs SET status = 'active' WHERE job_id = $1`, [jobId]]);
    } finally {
      await hold.release();
    }
    refused(await answer, 'FORBIDDEN');
    expect(data(await call(g, 'get', `/jobs/${jobId}`, w.tokens.ceo)).status).toBe(what === 'a loss appears' ? 'scheduled' : 'active');
    expect(await auditEntries(h, w.companyId, { type: 'job_cancelled', sourceObjectId: jobId })).toEqual([]);
  });
});

describe('G3-178 which jobs count in a clash (4.5)', () => {
  it.each<[JobStatus, boolean]>([['draft', true], ['scheduled', true], ['active', true], ['pending_closure', false]])(
    'G3-178: the other job being %s: a clash %s',
    async (status, clashes) => {
      const { h, g, w } = await rows.fresh();
      const worker = await addWorker(h, w);
      const other = await job(h, w, { from: day(1700), status, workers: [worker.userId] });
      const target = await job(h, w, { from: day(1700) });
      const res = await call(g, 'post', `/jobs/${target.jobId}/assignments`, w.tokens.pm1, { workerId: worker.userId });
      if (!clashes) data(res, 201);
      else expect(refused(res, 'SCHEDULING_CONFLICT').clashes.map((c: any) => c.jobId)).toEqual([other.jobId]);
    },
  );
});

describe('G3-89 two workers who each clash', () => {
  it.each(['dates', 'reopen'] as const)('G3-89: %s: all pairs are shown until all are named, and each worker is recorded', async (command) => {
    const { h, g, w } = await rows.fresh();
    const one = await addWorker(h, w);
    const two = await addWorker(h, w);
    const first = await job(h, w, { from: day(1710), workers: [one.userId] });
    const second = await job(h, w, { from: day(1710), workers: [two.userId] });
    const target = await job(h, w, {
      from: day(command === 'dates' ? 1720 : 1710),
      status: command === 'dates' ? 'draft' : 'pending_closure',
      workers: [one.userId, two.userId],
    });
    const pairs = [{ workerId: one.userId, jobId: first.jobId }, { workerId: two.userId, jobId: second.jobId }]
      .sort((x, y) => (x.workerId < y.workerId ? -1 : 1));
    const body = command === 'dates' ? { scheduledDate: day(1710), scheduledEndDate: null } : {};
    const send = (named?: typeof pairs) =>
      call(g, 'post', `/jobs/${target.jobId}/${command}`, w.tokens.pm1, { ...body, ...(named ? { overrideConflicts: named } : {}) });
    const shown = (res: Response) =>
      refused(res, 'SCHEDULING_CONFLICT').clashes
        .map((c: any) => ({ workerId: c.workerId, jobId: c.jobId }))
        .sort((x: any, y: any) => (x.workerId < y.workerId ? -1 : 1));
    await unchanged(h, [w.companyId], async () => {
      for (const named of [undefined, [pairs[0]!], [pairs[1]!]]) expect(shown(await send(named))).toEqual(pairs);
    });
    data(await send(pairs));
    const overrides = await auditEntries(h, w.companyId, { type: 'scheduling_conflict_override', sourceObjectId: target.jobId });
    const expected = pairs.map((p) => ({ workerId: p.workerId, conflictingJobIds: [p.jobId] }));
    expect(overrides.map((e) => e.new_value)).toEqual(expected);
    const events = await recordedEvents(h, w.companyId, { sourceObjectId: target.jobId });
    for (const type of ['SchedulingConflictDetected', 'SchedulingConflictOverridden']) {
      const found = events.filter((e) => e.event_type === type).map((e) => e.payload)
        .sort((x: any, y: any) => (x.workerId < y.workerId ? -1 : 1));
      expect(found).toEqual(expected.map((e) => ({ jobId: target.jobId, ...e })));
    }
  });
});

describe("G3-15 a PM's assignment answers over a planted special rate", () => {
  it('G3-15: assign, the same again and remove answer the exact keys of a PM', async () => {
    const { h, g, w } = await rows.fresh();
    const { jobId } = await job(h, w);
    await seedJobRate(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId, '8833.33');
    const list = `/jobs/${jobId}/assignments`;
    const made = data(await call(g, 'post', list, w.tokens.pm1, { workerId: w.worker2.userId }), 201);
    keys(made, 'assignmentForPm');
    keys(data(await call(g, 'post', list, w.tokens.pm1, { workerId: w.worker2.userId })), 'assignmentForPm');
    keys(data(await call(g, 'post', `${list}/${made.assignmentId}/remove`, w.tokens.pm1)), 'assignmentForPm');
  });
});

describe('G3-66 the exact entries and events of a command', () => {
  /** What a command added, with everything an entry and an event say. */
  async function added(w: World32, jobId: string, work: () => Promise<unknown>) {
    const h = rows.harness();
    const entries = async () => (await auditEntries(h, w.companyId)).filter((e) => e.job_id === jobId);
    const events = async () => recordedEvents(h, w.companyId, { sourceObjectId: jobId });
    const [before, sent] = [(await entries()).length, (await events()).length];
    await work();
    return {
      entries: (await entries()).slice(before).map((e) => [
        e.entry_type, e.actor_id, e.actor_role, e.source_object_type, e.source_object_id, e.site_id, e.client_id, e.previous_value, e.new_value,
      ]),
      // Two events of one command have no order of their own: by name.
      events: (await events()).slice(sent).map((e) => [e.event_type, e.actor_id, e.job_id, e.payload])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    };
  }
  const entry = (w: World32, jobId: string, type: string, by: 'pm' | 'ceo', previous: unknown, next: unknown) => [
    type, by === 'pm' ? w.pm1.userId : w.ceo.userId, by, 'Job', jobId, w.siteId, w.clientId, previous, next,
  ];

  it('G3-66: removing a worker, declaring pending closure and reopening', async () => {
    const { h, g, w } = await rows.fresh();
    const { jobId, assignments } = await job(h, w, { status: 'active', workers: [w.worker1.userId, w.worker2.userId] });
    const post = async (path: string) => data(await call(g, 'post', `/jobs/${jobId}${path}`, w.tokens.pm1, {}));
    const gone = { assignmentId: assignments[1], workerId: w.worker2.userId };
    expect(await added(w, jobId, () => post(`/assignments/${assignments[1]}/remove`))).toEqual({
      entries: [entry(w, jobId, 'job_worker_removed', 'pm', null, { ...gone, itemsUntil: expect.any(String) })],
      events: [['WorkerRemovedFromJob', w.pm1.userId, jobId, { jobId, ...gone }]],
    });
    let completedAt = '';
    const closing = await added(w, jobId, async () => {
      completedAt = (await post('/pending-closure')).completedAt;
    });
    expect(closing).toEqual({
      entries: [entry(w, jobId, 'job_pending_closure', 'pm', { status: 'active' }, { status: 'pending_closure', completedAt })],
      events: [['JobPendingClosure', w.pm1.userId, jobId, { jobId, completedAt }]],
    });
    expect(await added(w, jobId, () => post('/reopen'))).toEqual({
      entries: [entry(w, jobId, 'job_reopened', 'pm', { status: 'pending_closure' }, { status: 'active' })],
      events: [],
    });
  });

  it('G3-66: a special rate set, changed and removed', async () => {
    const { h, g, w } = await rows.fresh();
    const { jobId, assignments } = await job(h, w, { workers: [w.worker1.userId] });
    const set = (rate: string | null) => async () =>
      data(await call(g, 'post', `/jobs/${jobId}/assignments/${assignments[0]}/rate`, w.tokens.ceo, { rate }));
    const value = (rate: string | null) => ({ rate, currency: rate === null ? null : 'GBP' });
    for (const [from, to] of [[null, '31.07'], ['31.07', '32.09'], ['32.09', null]] as const) {
      expect(await added(w, jobId, set(to))).toEqual({
        entries: [entry(w, jobId, 'job_assignment_rate_changed', 'ceo', value(from), { workerId: w.worker1.userId, ...value(to) })],
        events: [],
      });
    }
    const all = await auditEntries(h, w.companyId, { type: 'job_assignment_rate_changed', sourceObjectId: jobId });
    expect(all.map((e) => [e.metadata.assignmentId, e.metadata.rateRequestId])).toEqual(all.map(() => [assignments[0], undefined]));
  });

  it('G3-66: dates moved onto a clash by name', async () => {
    const { h, g, w } = await rows.fresh();
    const worker = await addWorker(h, w);
    const other = await job(h, w, { from: day(1730), workers: [worker.userId] });
    const target = await job(h, w, { from: day(1740), workers: [worker.userId] });
    const found = { workerId: worker.userId, conflictingJobIds: [other.jobId] };
    const moved = await added(w, target.jobId, async () =>
      data(await call(g, 'post', `/jobs/${target.jobId}/dates`, w.tokens.pm1, {
        scheduledDate: day(1730), scheduledEndDate: null, overrideConflicts: [{ workerId: worker.userId, jobId: other.jobId }],
      })));
    expect(moved.entries).toEqual([
      entry(w, target.jobId, 'job_schedule_updated', 'pm', { scheduledDate: day(1740), scheduledEndDate: null }, {
        scheduledDate: day(1730), scheduledEndDate: null, workerIds: [worker.userId],
      }),
      entry(w, target.jobId, 'scheduling_conflict_override', 'pm', null, found),
    ]);
    expect(moved.events).toEqual(
      ['SchedulingConflictDetected', 'SchedulingConflictOverridden'].map((type) => [type, w.pm1.userId, target.jobId, { jobId: target.jobId, ...found }]),
    );
  });
});
