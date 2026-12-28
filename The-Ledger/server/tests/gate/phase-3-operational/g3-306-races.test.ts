/**
 * Two commands that overlap in part 3.3: G3-73, 74, 77, 78, 80, 81, 83, 108, 158 (two workers, one id) and 164. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.10, 9.11. A row is held by the owner, each request is sent once the one
 * before is seen waiting, and only then released: no sleeps.
 */
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { bounded } from '../../support/latch.ts';
import { holdRowLock, seededRuns, waitForLockWaiters } from '../../support/phase1/race.ts';
import { start as send } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { call } from '../../support/phase3/api.ts';
import { addUser, addWorker, closer, data, type Closer } from '../../support/phase3/api-2.ts';
import { auditEntries } from '../../support/phase3/part-1.ts';
import {
  bench33, close, completedBody, decide, endBody, gate33, hand, handBody, instant, jobFor, msIso, refused33, seedAssignment, startBody, stored, worker,
} from '../../support/phase3/shifts.ts';

let review: Closer;
const rows = bench33(async (h) => {
  review = await closer();
  return gate33(h, { operational: { exposeClosurePort: true }, extraModules: [review.module] });
});

const LOCK_JOB = 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE';
const LOCK_WORKER = 'SELECT 1 FROM operational.worker_profiles WHERE user_id = $1 FOR NO KEY UPDATE';

/** Holds `lock`, sends each request once the one before is waiting, lets them go and answers in order. */
async function inTurn(lock: string, id: string, sends: Array<() => ReturnType<typeof call>>): Promise<Response[]> {
  const h = rows.harness();
  const hold = await holdThenCommit(h, lock, [id]);
  const answers: Array<Promise<Response>> = [];
  try {
    for (const one of sends) {
      answers.push(send(one()));
      await waitForLockWaiters(h, answers.length);
    }
  } finally {
    await hold.release();
  }
  return Promise.all(answers);
}

const outcome = (r: Response): [number, string | undefined] => [r.status, r.body?.error?.code];

async function scene(status: 'active' | 'scheduled' = 'active') {
  const at = await rows.fresh();
  const made = await jobFor(at.h, at.w, { status });
  return { ...at, made, jobId: made.jobId };
}

const openCount = async (companyId: string) =>
  (await rows.harness().ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM operational.shifts WHERE company_id = $1 AND status = 'in_progress'`, [companyId])).rows[0]!.n;
const jobStatus = async (jobId: string) =>
  (await rows.harness().ownerQuery<{ status: string }>('SELECT status FROM operational.jobs WHERE job_id = $1', [jobId])).rows[0]!.status;

describe('G3-73 two starts of one worker', () => {
  it('G3-73: the same id answers one shift; another id is SHIFT_ALREADY_OPEN; one open row', async () => {
    for (const same of [true, false]) {
      const { h, g, w, jobId } = await scene();
      const first = await startBody(h, jobId);
      const second = same ? first : await startBody(h, jobId);
      // Both wait on the worker's own rows: they are one person's requests, so only the outcome is asked.
      const [a, b] = await inTurn(LOCK_WORKER, w.worker1.userId, [
        () => worker.start(g, w.tokens.worker1, first),
        () => worker.start(g, w.tokens.worker1, second),
      ]);
      expect([outcome(a!)[0], ...outcome(b!)]).toEqual(same ? [201, 200, undefined] : [201, 409, 'SHIFT_ALREADY_OPEN']);
      expect(await openCount(w.companyId)).toBe(1);
    }
  });
});

describe('G3-74 cancel against a start', () => {
  it.each(['the cancel', 'the start'] as const)('G3-74: %s first: never a cancelled job with an open shift', async (first) => {
    const { h, g, w, jobId } = await scene();
    const body = await startBody(h, jobId);
    const cancel = () => call(g, 'post', `/jobs/${jobId}/cancel`, w.tokens.ceo, { reason: 'Gate stop' });
    const begin = () => worker.start(g, w.tokens.worker1, body);
    const [a, b] = await inTurn(LOCK_JOB, jobId, first === 'the cancel' ? [cancel, begin] : [begin, cancel]);
    if (first === 'the cancel') {
      expect([outcome(a!), outcome(b!)]).toEqual([[200, undefined], [422, 'JOB_NOT_OPEN']]);
      expect([await jobStatus(jobId), await openCount(w.companyId)]).toEqual(['cancelled', 0]);
    } else {
      expect([outcome(a!), outcome(b!)]).toEqual([[201, undefined], [422, 'SHIFT_IN_PROGRESS']]);
      expect([await jobStatus(jobId), await openCount(w.companyId)]).toEqual(['active', 1]);
    }
  });
});

describe('G3-43, 81 a start against the declaration of pending closure', () => {
  const declare = (g: Parameters<typeof call>[0], token: string, jobId: string) => call(g, 'post', `/jobs/${jobId}/pending-closure`, token, {});

  it('G3-43: the start first: the declaration waits and is SHIFT_IN_PROGRESS', async () => {
    const { h, g, w, jobId } = await scene();
    const body = await startBody(h, jobId);
    const [a, b] = await inTurn(LOCK_JOB, jobId, [() => worker.start(g, w.tokens.worker1, body), () => declare(g, w.tokens.ceo, jobId)]);
    expect([outcome(a!), outcome(b!)]).toEqual([[201, undefined], [422, 'SHIFT_IN_PROGRESS']]);
    expect([await jobStatus(jobId), await openCount(w.companyId)]).toEqual(['active', 1]);
  });

  // 5.5: on a job pending closure a start is taken where it began before the declaration, and refused where it did not.
  it.each([
    ['one begun before it is taken', -600, [201, undefined], 1],
    ['one begun after it is INVALID_TRANSITION', 120, [422, 'INVALID_TRANSITION'], 0],
  ] as const)('G3-43: declared first: a start waiting for the job: %s', async (_name, seconds, expected, open) => {
    const { h, g, w, jobId } = await scene();
    const body = await startBody(h, jobId, { startedAt: await msIso(h, seconds) });
    const [a, b] = await inTurn(LOCK_JOB, jobId, [() => declare(g, w.tokens.ceo, jobId), () => worker.start(g, w.tokens.worker1, body)]);
    expect([outcome(a!), outcome(b!)]).toEqual([[200, undefined], expected]);
    expect([await jobStatus(jobId), await openCount(w.companyId)]).toEqual(['pending_closure', open]);
  });
});

describe('G3-77 closure against a start and a completed record', () => {
  async function pending() {
    const at = await scene();
    await at.h.ownerQuery(`UPDATE operational.jobs SET status = 'pending_closure', completed_at = clock_timestamp() WHERE job_id = $1`, [at.jobId]);
    const startedAt = await msIso(at.h, -600);
    return { ...at, startedAt, closure: () => call(at.g, 'post', `/__close/${at.jobId}`, at.w.tokens.ceo, {}) };
  }

  it.each(['the closure', 'the record'] as const)('G3-77: %s first: a record that lost the race is held, never a shift on a closed job', async (first) => {
    const { h, g, w, jobId, startedAt, closure } = await pending();
    const body = await completedBody(h, jobId, { startedAt, endedAt: await msIso(h, -300) });
    const record = () => worker.start(g, w.tokens.worker1, body);
    const got = await inTurn(LOCK_JOB, jobId, first === 'the closure' ? [closure, record] : [record, closure]);
    expect(got.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await jobStatus(jobId)).toBe('closed');
    const shift = await stored(h, 'shifts', w.companyId, body.shiftId);
    const held = await stored(h, 'held_shifts', w.companyId, body.shiftId);
    if (first === 'the closure') expect([shift, held?.status]).toEqual([undefined, 'held']);
    else expect([shift?.status, held]).toEqual(['ended', undefined]);
  });

  it.each(['the closure', 'the start'] as const)('G3-77: %s first: a closed job takes no open shift', async (first) => {
    const { h, g, w, jobId, startedAt, closure } = await pending();
    const body = await startBody(h, jobId, { startedAt });
    const begin = () => worker.start(g, w.tokens.worker1, body);
    const [a, b] = await inTurn(LOCK_JOB, jobId, first === 'the closure' ? [closure, begin] : [begin, closure]);
    if (first === 'the closure') {
      expect([outcome(a!), outcome(b!)]).toEqual([[200, undefined], [422, 'JOB_NOT_OPEN']]);
      expect(await openCount(w.companyId)).toBe(0);
    } else {
      expect([outcome(a!), outcome(b!)]).toEqual([[201, undefined], [422, 'SHIFT_IN_PROGRESS']]);
      expect(await jobStatus(jobId)).toBe('pending_closure');
    }
  });
});

describe('G3-78 and 129 removal against a shift', () => {
  it.each(['the removal', 'the start'] as const)('G3-78: %s first: one of removal and start is refused', async (first) => {
    const { h, g, w, made, jobId } = await scene();
    const body = await startBody(h, jobId);
    const remove = () => call(g, 'post', `/jobs/${jobId}/assignments/${made.assignments[0]}/remove`, w.tokens.pm1);
    const begin = () => worker.start(g, w.tokens.worker1, body);
    const [a, b] = await inTurn(LOCK_JOB, jobId, first === 'the removal' ? [remove, begin] : [begin, remove]);
    expect([outcome(a!), outcome(b!)]).toEqual(
      first === 'the removal' ? [[200, undefined], [422, 'NOT_ASSIGNED']] : [[201, undefined], [422, 'SHIFT_IN_PROGRESS']],
    );
  });

  it.each(['the removal', 'the record'] as const)('G3-78: %s first: removal and a completed record both succeed', async (first) => {
    const { h, g, w, made, jobId } = await scene();
    // Starts after `assignedAt`, so the removed assignment still contains its start.
    const startedAt = await msIso(h, 0);
    const body = await completedBody(h, jobId, { startedAt, endedAt: await msIso(h, 60) });
    const remove = () => call(g, 'post', `/jobs/${jobId}/assignments/${made.assignments[0]}/remove`, w.tokens.pm1);
    const record = () => worker.start(g, w.tokens.worker1, body);
    const got = await inTurn(LOCK_JOB, jobId, first === 'the removal' ? [remove, record] : [record, remove]);
    expect(got.map((r) => r.status).sort()).toEqual([200, 201]);
    expect((await stored(h, 'shifts', w.companyId, body.shiftId))!.assignment_id).toBe(made.assignments[0]);
  });
});

describe('G3-80 a shift end against a base rate change', () => {
  it.each(['the change', 'the end'] as const)('G3-80: %s first: an end 4 minutes ahead is priced at its receipt', async (first) => {
    const { h, g, w, jobId } = await scene();
    const body = await startBody(h, jobId);
    data(await worker.start(g, w.tokens.worker1, body), 201);
    const end = await endBody(h, { endedAt: await msIso(h, 240) });
    const finish = () => worker.end(g, w.tokens.worker1, body.shiftId, end);
    const change = () => call(g, 'post', `/workers/${w.worker1.userId}/rate`, w.tokens.ceo, { rate: '2222.22' });
    const got = await inTurn(LOCK_WORKER, w.worker1.userId, first === 'the change' ? [change, finish] : [finish, change]);
    expect(got.map((r) => r.status)).toEqual([200, 200]);
    expect(Number(g.ender.calls.find((c) => c.input.shiftId === body.shiftId)!.input.rate)).toBe(first === 'the change' ? 2222.22 : 7391.17);
  });
});

describe('G3-83 and 108 a crew starting', () => {
  it('G3-83: two first starts on one scheduled job both succeed, the job is activated once, and nothing deadlocks', async () => {
    const { h, g, w, jobId } = await scene('scheduled');
    await seedAssignment(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId);
    const second = (await g.signIn(w.worker2)).accessToken;
    const a = await startBody(h, jobId);
    const b = await startBody(h, jobId);
    const got = await inTurn(LOCK_JOB, jobId, [() => worker.start(g, w.tokens.worker1, a), () => worker.start(g, second, b)]);
    expect(got.map(outcome)).toEqual([[201, undefined], [201, undefined]]);
    expect(await jobStatus(jobId)).toBe('active');
    expect((await auditEntries(h, w.companyId, { type: 'job_activated' })).filter((e) => e.source_object_id === jobId).length).toBe(1);
    expect(await openCount(w.companyId)).toBe(2);
  });

  it('G3-108: on an active job a second worker does not wait for the first, while a cancellation does', async () => {
    const { h, g, w, jobId } = await scene();
    await seedAssignment(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId);
    const second = (await g.signIn(w.worker2)).accessToken;
    const a = await startBody(h, jobId);
    const b = await startBody(h, jobId);
    // The first is held on the worker's profile, after its job lock.
    const hold = await holdThenCommit(h, LOCK_WORKER, [w.worker1.userId]);
    let first: Promise<Response>;
    let cancel: Promise<Response>;
    try {
      first = send(worker.start(g, w.tokens.worker1, a));
      await waitForLockWaiters(h, 1);
      data(await bounded(send(worker.start(g, second, b)), undefined, 'the second start'), 201);
      cancel = send(call(g, 'post', `/jobs/${jobId}/cancel`, w.tokens.ceo, { reason: 'Gate stop' }));
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    data(await first, 201);
    refused33(await cancel, 'SHIFT_IN_PROGRESS');
  });
});

describe('G3-158 one shift id from two workers', () => {
  it('G3-158: one to an open job and one to a finished job: one is stored, the other is SHIFT_KEY_REUSED', async () => {
    const { h, g, w, jobId } = await scene();
    const other = await addWorker(h, w);
    await seedAssignment(h, w.companyId, jobId, other.userId, w.ceo.userId);
    const token = (await g.signIn(other)).accessToken;
    const shiftId = randomUUID();
    const open = await completedBody(h, jobId, { shiftId });
    const done = await completedBody(h, w.jobs.closed, { shiftId });
    // Both wait for this uncommitted key, which is then given up.
    const hold = await holdRowLock(h, 'INSERT INTO operational.shift_keys (company_id, shift_id) VALUES ($1, $2)', [w.companyId, shiftId]);
    let answers: Array<Promise<Response>>;
    try {
      answers = [send(worker.start(g, w.tokens.worker1, done)), send(worker.start(g, token, open))];
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    const got = (await Promise.all(answers)).map(outcome);
    expect(got.map((o) => o[0]).sort()).toEqual([201, 409]);
    expect(got.map((o) => o[1]).filter(Boolean)).toEqual(['SHIFT_KEY_REUSED']);
    const both = [await stored(h, 'shifts', w.companyId, shiftId), await stored(h, 'held_shifts', w.companyId, shiftId)];
    expect(both.filter((r) => r !== undefined).length).toBe(1);
  });
});

describe('G3-164 decisions that overlap', () => {
  async function held() {
    const at = await rows.fresh();
    const body = await completedBody(at.h, at.w.jobs.closed);
    data(await worker.start(at.g, at.w.tokens.worker1, body), 201);
    const second = await addUser(at.h, at.g, at.w.companyId, 'ceo');
    const calls = () => at.g.ender.calls.filter((c) => c.input.shiftId === body.shiftId).length;
    return { ...at, body, second: second.token, calls };
  }
  const LOCK_HELD = 'SELECT 1 FROM operational.held_shifts WHERE shift_id = $1 FOR NO KEY UPDATE';

  it.each([
    ['accept', 'decline'], ['decline', 'accept'], ['accept', 'accept'],
  ] as const)('G3-164: %s against %s: one decision stands, a shift and a port call only for an acceptance', async (one, two) => {
    const { h, g, w, body, second, calls } = await held();
    const got = await inTurn(LOCK_HELD, body.shiftId, [() => decide(g, w.tokens.ceo, body.shiftId, one), () => decide(g, second, body.shiftId, two)]);
    expect(got.map(outcome)).toEqual([[200, undefined], [409, 'ALREADY_DECIDED']]);
    const shift = await stored(h, 'shifts', w.companyId, body.shiftId);
    expect([shift !== undefined, calls()]).toEqual(one === 'accept' ? [true, 1] : [false, 0]);
    expect((await stored(h, 'held_shifts', w.companyId, body.shiftId))!.status).toBe(one === 'accept' ? 'accepted' : 'declined');
  });

  it.each(['the acceptance', 'the repeat'] as const)('G3-164: an acceptance against the record sent again, %s first', async (first) => {
    const { h, g, w, body, calls } = await held();
    const accept = () => decide(g, w.tokens.ceo, body.shiftId, 'accept');
    const repeat = () => worker.start(g, w.tokens.worker1, body);
    // Both take the worker's profile NKU (4.10), the repeat as a completed record.
    const got = await inTurn(LOCK_WORKER, w.worker1.userId, first === 'the acceptance' ? [accept, repeat] : [repeat, accept]);
    expect(got.map((r) => r.status)).toEqual([200, 200]);
    expect(calls()).toBe(1);
    expect(instant((await stored(h, 'shifts', w.companyId, body.shiftId))!.started_at)).toBe(instant(body.startedAt));
  });
});

describe('G3-73 a shift end against a PM close', () => {
  const LOCK_SHIFT = 'SELECT 1 FROM operational.shifts WHERE shift_id = $1 FOR NO KEY UPDATE';

  it.each(['the end', 'the close'] as const)('G3-73: %s first: the shift is ended once, the other is SHIFT_ALREADY_ENDED, one port call', async (first) => {
    const { h, g, w, jobId } = await scene();
    const body = await startBody(h, jobId, { startedAt: await msIso(h, -3600) });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    const end = await endBody(h);
    const finish = () => worker.end(g, w.tokens.worker1, body.shiftId, end);
    const closing = () => close(g, w.tokens.pm1, jobId, body.shiftId, { endedAt: end.endedAt, breakMinutes: 0, reason: 'gate' });
    // Both hold the worker's profile `S`, so both wait for the shift itself.
    const got = await inTurn(LOCK_SHIFT, body.shiftId, first === 'the end' ? [finish, closing] : [closing, finish]);
    expect(got.map(outcome)).toEqual([[200, undefined], [409, 'SHIFT_ALREADY_ENDED']]);
    expect((await stored(h, 'shifts', w.companyId, body.shiftId))!.pm_closed).toBe(first === 'the close');
    expect(g.ender.calls.filter((c) => c.input.shiftId === body.shiftId).length).toBe(1);
  });
});

describe('G3-81 a stress run', () => {
  it('G3-81: a mix of starts, records, ends, closes, hand entries, a cancellation and pending closure never deadlocks', async () => {
    await seededRuns('G3-81', 3, async (prng) => {
      const { h, g, w, jobId } = await scene();
      const crew = [{ userId: w.worker1.userId, token: w.tokens.worker1 }];
      for (let i = 0; i < 3; i += 1) {
        const user = await addWorker(h, w);
        await seedAssignment(h, w.companyId, jobId, user.userId, w.ceo.userId);
        crew.push({ userId: user.userId, token: (await g.signIn(user)).accessToken });
      }
      const opened = [] as Array<{ token: string; shiftId: string }>;
      for (const person of crew.slice(0, 2)) {
        const body = await startBody(h, jobId);
        data(await worker.start(g, person.token, body), 201);
        opened.push({ token: person.token, shiftId: body.shiftId });
      }
      const ops: Array<() => ReturnType<typeof call>> = [];
      for (const person of crew) {
        const s = await startBody(h, jobId);
        const c = await completedBody(h, jobId);
        const e = await handBody(h, person.userId);
        ops.push(() => worker.start(g, person.token, s), () => worker.start(g, person.token, c), () => hand(g, w.tokens.pm1, jobId, e));
      }
      const end = await endBody(h);
      ops.push(
        () => worker.end(g, opened[0]!.token, opened[0]!.shiftId, end),
        () => close(g, w.tokens.pm1, jobId, opened[1]!.shiftId, { endedAt: end.endedAt, breakMinutes: 0, reason: 'gate' }),
        () => call(g, 'post', `/jobs/${jobId}/cancel`, w.tokens.ceo, { reason: 'Gate stop' }),
        () => call(g, 'post', `/jobs/${jobId}/pending-closure`, w.tokens.pm1, {}),
      );
      const order = [...ops].sort(() => prng.next() - 0.5);
      const got = await Promise.all(order.map((op) => send(op())));
      expect(got.filter((r) => r.status >= 500).map(outcome)).toEqual([]);
    });
  }, 120_000);
});
