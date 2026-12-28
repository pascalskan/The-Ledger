/**
 * The rate at the end of a shift and in a held record: G3-36, 87, 120, 171 and 172. Spec:
 * docs/backend/phases/PHASE-3-operational.md 3.5, 4.6, 4.9, 6.3 ("HeldRecordDetail"), 9.5, 9.11, 9.12.
 */
import { describe, expect, it } from 'vitest';
import { call } from '../../support/phase3/api.ts';
import { addUser, data } from '../../support/phase3/api-2.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';
import {
  bench33, completedBody, decide, endBody, jobFor, msIso, rateAt, seedAssignment, shifted, startBody, worker,
} from '../../support/phase3/shifts.ts';
import type { Harness } from '../../support/harness.ts';
import type { World32 } from '../../support/phase3/api-2.ts';
import type { Gate33 } from '../../support/phase3/shifts.ts';

const rows = bench33();

/** Ends a new shift of worker1 on `jobId`, or sends it completed: what the port received. */
async function ended(at: { h: Harness; g: Gate33; w: World32 }, jobId: string, path: 'end' | 'completed record', fromSeconds = -600, toSeconds = -60) {
  const { h, g, w } = at;
  const startedAt = await msIso(h, fromSeconds);
  const endedAt = await msIso(h, toSeconds);
  if (path === 'completed record') {
    data(await worker.start(g, w.tokens.worker1, await completedBody(h, jobId, { startedAt, endedAt })), 201);
  } else {
    const body = await startBody(h, jobId, { startedAt });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    data(await worker.end(g, w.tokens.worker1, body.shiftId, await endBody(h, { endedAt })));
  }
  const got = g.ender.calls.at(-1)!.input;
  return [Number(got.rate), got.rateSource, got.rateSetBy, got.rateCurrency] as const;
}

const setSpecial = async (at: { g: Gate33 }, token: string, jobId: string, assignmentId: string, rate: string | null) =>
  data(await call(at.g, 'post', `/jobs/${jobId}/assignments/${assignmentId}/rate`, token, { rate }));

describe('G3-36 the rate in force at the pricing moment', () => {
  it('G3-36: a base rate set after the end does not reach the port; an end after it takes it', async () => {
    const at = await rows.fresh();
    const { h, g, w } = at;
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '1111.11', await msIso(h, -86_400));
    const { jobId } = await jobFor(h, w);
    data(await call(g, 'post', `/workers/${w.worker1.userId}/rate`, w.tokens.ceo, { rate: '2222.22' }));
    expect(await ended(at, jobId, 'end', -3600, -600)).toEqual([1111.11, 'worker_profile', w.ceo.userId, 'GBP']);
    expect((await ended(at, jobId, 'end', -600, 30))[0]).toBe(2222.22);
  });

  it('G3-36: between two changes the end time decides, not the start and not the latest row', async () => {
    const at = await rows.fresh();
    const { h, w } = at;
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '1111.11', await msIso(h, -86_400));
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '1212.12', await msIso(h, -7200));
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '1313.13', await msIso(h, -1800));
    const { jobId } = await jobFor(h, w);
    expect((await ended(at, jobId, 'completed record', -9000, -8000))[0]).toBe(1111.11);
    expect((await ended(at, jobId, 'completed record', -9000, -3600))[0]).toBe(1212.12);
    expect((await ended(at, jobId, 'completed record', -9000, -900))[0]).toBe(1313.13);
  });

  it('G3-36: a shift that ended before the first rate row takes the first', async () => {
    const at = await rows.fresh();
    const { h, w } = at;
    const { jobId } = await jobFor(h, w);
    expect((await ended(at, jobId, 'completed record', -30 * 86_400, -30 * 86_400 + 600))[0]).toBe(7391.17);
  });

  it('G3-36: a rate request approved after the end does not reprice it', async () => {
    const at = await rows.fresh();
    const { h, g, w } = at;
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '1111.11', await msIso(h, -86_400));
    const { jobId } = await jobFor(h, w);
    const current = (await h.ownerQuery<{ rate_id: string }>('SELECT rate_id FROM operational.worker_rates WHERE worker_id = $1 ORDER BY set_at DESC, seq DESC LIMIT 1', [w.worker1.userId])).rows[0]!.rate_id;
    const requestId = crypto.randomUUID();
    data(await call(g, 'post', '/rate-requests', w.tokens.pm1, { requestId, kind: 'special', jobId, workerId: w.worker1.userId, amount: '3333.33' }), 201);
    data(await call(g, 'post', `/rate-requests/${requestId}/approve`, w.tokens.ceo, { normalRateId: current, specialRateRowId: null }));
    expect((await ended(at, jobId, 'completed record', -3600, -600))[0]).toBe(1111.11);
    expect(await ended(at, jobId, 'completed record', -600, 30)).toEqual([3333.33, 'job_assignment_override', w.ceo.userId, 'GBP']);
  });
});

describe('G3-120 the special rate of a job and worker', () => {
  async function prepared(history: 'once' | 'twice' | 'removed' | 'never') {
    const at = await rows.fresh();
    const { h, g, w } = at;
    const { user: second, token } = await addUser(h, g, w.companyId, 'ceo');
    const made = await jobFor(h, w);
    const list = `/jobs/${made.jobId}/assignments`;
    let assignment = made.assignments[0]!;
    const again = async () => {
      data(await call(g, 'post', `${list}/${assignment}/remove`, w.tokens.ceo));
      assignment = data(await call(g, 'post', list, w.tokens.ceo, { workerId: w.worker1.userId }), 201).assignmentId;
    };
    if (history !== 'never') await setSpecial(at, token, made.jobId, assignment, '5529.07');
    if (history === 'once') await again();
    if (history === 'twice') {
      await again();
      await again();
    }
    if (history === 'removed') await setSpecial(at, w.tokens.ceo, made.jobId, assignment, null);
    return { at, made, second };
  }

  it.each(['once', 'twice', 'removed', 'never'] as const)('G3-120: after the special rate was %s, an end and a completed record price the same', async (history) => {
    for (const path of ['end', 'completed record'] as const) {
      const { at, made, second } = await prepared(history);
      const special = history === 'once' || history === 'twice';
      expect([path, ...(await ended(at, made.jobId, path, -30, 60))]).toEqual(
        [path, ...(special ? [5529.07, 'job_assignment_override', second.userId, 'GBP'] : [7391.17, 'worker_profile', at.w.ceo.userId, 'GBP'])],
      );
    }
  });
});

describe('G3-87 removed, re-assigned and the special rate changed between', () => {
  it('G3-87: each record is priced by the special rate in force at its end, under its own assignment', async () => {
    const at = await rows.fresh();
    const { h, g, w } = at;
    const made = await jobFor(h, w, { workers: [] });
    const assign = async (from: number, to?: number) => {
      const id = await seedAssignment(h, w.companyId, made.jobId, w.worker1.userId, w.ceo.userId, { assignedAt: await msIso(h, from) });
      if (to !== undefined) {
        await h.ownerQuery(`UPDATE operational.job_assignments SET removed_at = $2, items_until = $2, removed_by = $3 WHERE assignment_id = $1`, [id, await msIso(h, to), w.ceo.userId]);
      }
      return id;
    };
    const first = await assign(-10_000, -5000);
    const second = await assign(-4000);
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '11.11', await msIso(h, -9500), made.jobId);
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '22.22', await msIso(h, -4500), made.jobId);
    for (const [from, to, assignment, rate] of [[-8000, -6000, first, 11.11], [-3000, -2000, second, 22.22]] as const) {
      const body = await completedBody(h, made.jobId, { startedAt: await msIso(h, from), endedAt: await msIso(h, to) });
      data(await worker.start(g, w.tokens.worker1, body), 201);
      const got = g.ender.calls.at(-1)!.input;
      expect([got.assignmentId, Number(got.rate), got.rateSource]).toEqual([assignment, rate, 'job_assignment_override']);
    }
  });
});

const detail = async (g: Gate33, token: string, shiftId: string) => data(await call(g, 'get', `/held-hours/${shiftId}`, token));

describe('G3-171 the pricing moment is the receipt time when the device says later', () => {
  it('G3-171: a shift end 4 minutes ahead: a special rate set after it changes neither the port\'s rate nor getShiftRecord', async () => {
    const at = await rows.fresh();
    const { h, g, w } = at;
    const made = await jobFor(h, w);
    const body = await startBody(h, made.jobId);
    data(await worker.start(g, w.tokens.worker1, body), 201);
    data(await worker.end(g, w.tokens.worker1, body.shiftId, await endBody(h, { endedAt: await msIso(h, 240) })));
    expect(Number(g.ender.calls.at(-1)!.input.rate)).toBe(7391.17);
    const { user: second, token } = await addUser(h, g, w.companyId, 'ceo');
    await setSpecial(at, token, made.jobId, made.assignments[0]!, '5529.07');
    const runner = await operationalRunner(h);
    const record = await runner.unit('identity', w.ceo, (uow) => (runner.index.getShiftRecord as (u: unknown, id: string) => Promise<any>)(uow, body.shiftId));
    expect([record.rateSource, record.rateSetBy]).toEqual(['worker_profile', w.ceo.userId]);
    expect(second.userId).not.toBe(w.ceo.userId);
  });

  it('G3-171: a held record 4 minutes ahead: a base rate set after it is in neither the detail nor the acceptance', async () => {
    const at = await rows.fresh();
    const { h, g, w } = at;
    const body = await completedBody(h, w.jobs.closed, { startedAt: await msIso(h, -60), endedAt: await msIso(h, 240) });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    data(await call(g, 'post', `/workers/${w.worker1.userId}/rate`, w.tokens.ceo, { rate: '2222.22' }));
    const before = await detail(g, w.tokens.ceo, body.shiftId);
    expect([Number(before.rate), before.rateSource]).toEqual([7391.17, 'worker_profile']);
    data(await decide(g, w.tokens.ceo, body.shiftId, 'accept'));
    expect(Number(g.ender.calls.at(-1)!.input.rate)).toBe(7391.17);
  });
});

describe('G3-172 the value of a held record', () => {
  it.each([
    ['3600.00', 3600.5, 30, '1801.00'],
    ['10.01', 1800, 0, '5.01'],
    ['3600.00', 3599.001, 0, '3600.00'],
    ['100.00', 5400, 15, '125.00'],
  ])('G3-172: %s for %s seconds less %s minutes is %s', async (rate, seconds, breakMinutes, value) => {
    const at = await rows.fresh();
    const { h, g, w } = at;
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, rate, await msIso(h, -86_400));
    const startedAt = await msIso(h, -10_000);
    const body = await completedBody(h, w.jobs.closed, { startedAt, endedAt: shifted(startedAt, seconds), breakMinutes });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    const got = await detail(g, w.tokens.ceo, body.shiftId);
    expect([got.rate, got.value, got.rateCurrency]).toEqual([rate, value, 'GBP']);
  });
});
