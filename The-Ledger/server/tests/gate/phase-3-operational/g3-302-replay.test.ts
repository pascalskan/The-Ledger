/**
 * Creating twice for shifts and held records: every row of the replay table of 4.6, G3-25, 53 to 56 and 158. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.6, 4.14, 6.4, 9.4, 9.8, 9.12.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { unchanged } from '../../support/phase3/api.ts';
import { data } from '../../support/phase3/api-2.ts';
import { removeAssignment, seedAssignment } from '../../support/phase3/part-2.ts';
import {
  bench33, close, completedBody, decide, endBody, hand, handBody, instant, jobFor, keys33, mark, msIso, refused33, startBody, stored, typesOf, worker,
} from '../../support/phase3/shifts.ts';

const rows = bench33();

async function opened(more: Record<string, unknown> = {}) {
  const at = await rows.fresh();
  const made = await jobFor(at.h, at.w);
  const body = await startBody(at.h, made.jobId, { startedAt: await msIso(at.h, -3600), ...more });
  data(await worker.start(at.g, at.w.tokens.worker1, body), 201);
  return { ...at, made, jobId: made.jobId, body };
}

describe('G3-53 a start sent again', () => {
  it('G3-53: the same worker, job and start answers the shift whatever its status now, and writes nothing', async () => {
    const { h, g, w, body } = await opened();
    const again = () => worker.start(g, w.tokens.worker1, { ...body, offlineQueued: true, deviceId: 'gate-other-device' });
    await unchanged(h, [w.companyId], async () => expect(data(await again(), 200).status).toBe('in_progress'));
    data(await worker.end(g, w.tokens.worker1, body.shiftId, await endBody(h)));
    await unchanged(h, [w.companyId], async () => {
      const view = data(await again(), 200);
      expect([view.status, view.shiftId]).toEqual(['ended', body.shiftId]);
    });
  });

  it('G3-53: the same id with another job or start, or by another worker, is SHIFT_KEY_REUSED', async () => {
    const { h, g, w, jobId, body } = await opened();
    const other = (await jobFor(h, w)).jobId;
    await seedAssignment(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId);
    const second = (await g.signIn(w.worker2)).accessToken;
    await unchanged(h, [w.companyId], async () => {
      for (const more of [{ jobId: other }, { startedAt: await msIso(h, -3500) }]) {
        refused33(await worker.start(g, w.tokens.worker1, { ...body, ...more }), 'SHIFT_KEY_REUSED', Object.keys(more)[0]);
      }
      refused33(await worker.start(g, second, body), 'SHIFT_KEY_REUSED', 'worker');
      refused33(await worker.start(g, w.tokens.worker1, await completedBody(h, jobId, { shiftId: body.shiftId })), 'SHIFT_KEY_REUSED', 'completed, other start');
    });
  });
});

describe('G3-56 a completed record for an open shift is its end', () => {
  it('G3-56: it ends it once, with one entry and one event and one port call', async () => {
    const { h, g, w, jobId, body } = await opened();
    const completed = { ...body, endedAt: await msIso(h, -60), breakMinutes: 5, notes: 'Gate late end' };
    const trail = await mark(h, w.companyId);
    const before = g.ender.calls.length;
    const view = data(await worker.start(g, w.tokens.worker1, completed), 200);
    expect([view.status, view.breakMinutes, view.notes]).toEqual(['ended', 5, 'Gate late end']);
    expect(await typesOf(trail)).toEqual({ audit: ['shift_ended_timesheet_created'], events: ['ShiftEnded'] });
    expect(g.ender.calls.length).toBe(before + 1);
    const row = (await stored(h, 'shifts', w.companyId, body.shiftId))!;
    expect([row.status, instant(row.ended_at), row.break_minutes]).toEqual(['ended', instant(completed.endedAt), 5]);
    expect(jobId).toBeTruthy();
    await unchanged(h, [w.companyId], async () => {
      data(await worker.start(g, w.tokens.worker1, completed), 200);
      data(await worker.end(g, w.tokens.worker1, body.shiftId, { endedAt: completed.endedAt, breakMinutes: 5, notes: 'Gate late end', offlineQueued: false }), 200);
      for (const more of [{ endedAt: await msIso(h, -59) }, { breakMinutes: 6 }, { notes: 'Gate other' }, { notes: undefined }]) {
        refused33(await worker.start(g, w.tokens.worker1, { ...completed, ...more }), 'SHIFT_ALREADY_ENDED', JSON.stringify(more));
      }
    });
    expect(g.ender.calls.length).toBe(before + 1);
  });

  it('G3-56: the end of a completed record on an open shift gets the checks of an end', async () => {
    const { h, g, w, body } = await opened();
    await unchanged(h, [w.companyId], async () => {
      for (const [more, code] of [
        [{ endedAt: await msIso(h, 360) }, 'TIME_IN_FUTURE'],
        [{ endedAt: body.startedAt }, 'INVALID_INTERVAL'],
        [{ endedAt: await msIso(h, -60), breakMinutes: 120 }, 'INVALID_INTERVAL'],
      ] as const) {
        refused33(await worker.start(g, w.tokens.worker1, { ...body, breakMinutes: 0, ...more }), code);
      }
    });
  });
});

describe('G3-53 and 25 the end route', () => {
  it('G3-53: the same end, break and notes answers the shift; anything else, or a PM close, is SHIFT_ALREADY_ENDED; an unknown id is 404', async () => {
    const { h, g, w, body } = await opened();
    const end = await endBody(h, { breakMinutes: 3, notes: 'Gate end' });
    data(await worker.end(g, w.tokens.worker1, body.shiftId, end));
    await unchanged(h, [w.companyId], async () => {
      expect(data(await worker.end(g, w.tokens.worker1, body.shiftId, end)).status).toBe('ended');
      for (const more of [{ endedAt: await msIso(h, -20) }, { breakMinutes: 4 }, { notes: 'Gate other' }, { notes: undefined }]) {
        refused33(await worker.end(g, w.tokens.worker1, body.shiftId, { ...end, ...more }), 'SHIFT_ALREADY_ENDED', JSON.stringify(more));
      }
      refused33(await worker.end(g, w.tokens.worker1, randomUUID(), end), 'NOT_FOUND');
    });
  });

  it('G3-25: another worker\'s shift is 404 on the end route, 409 by a shared id on a job of theirs, 404 on one they never had', async () => {
    const { h, g, w, jobId, body } = await opened();
    await seedAssignment(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId);
    const notTheirs = (await jobFor(h, w)).jobId;
    const second = (await g.signIn(w.worker2)).accessToken;
    await unchanged(h, [w.companyId], async () => {
      refused33(await worker.end(g, second, body.shiftId, await endBody(h)), 'NOT_FOUND', 'end');
      refused33(await worker.start(g, second, body), 'SHIFT_KEY_REUSED', 'their job');
      refused33(await worker.start(g, second, { ...body, jobId: notTheirs }), 'NOT_FOUND', 'never assigned');
    });
    data(await worker.start(g, second, await startBody(h, jobId)), 201);
  });
});

describe('G3-54 a replay after the job has finished and the worker has gone', () => {
  it.each(['start', 'completed record'] as const)('G3-54: a saved %s is answered 200, not refused', async (kind) => {
    const { h, g, w } = await rows.fresh();
    const made = await jobFor(h, w);
    const body = kind === 'start' ? await startBody(h, made.jobId) : await completedBody(h, made.jobId);
    data(await worker.start(g, w.tokens.worker1, body), 201);
    if (kind === 'start') data(await worker.end(g, w.tokens.worker1, body.shiftId, await endBody(h)));
    await removeAssignment(h, w.companyId, made.assignments[0]!, w.ceo.userId);
    await h.ownerQuery(`UPDATE operational.jobs SET status = 'pending_closure', completed_at = now() WHERE job_id = $1`, [made.jobId]);
    await h.ownerQuery(`UPDATE operational.jobs SET status = 'closed', closed_at = now(), closed_by = $2 WHERE job_id = $1`, [made.jobId, w.ceo.userId]);
    await unchanged(h, [w.companyId], async () => {
      const view = data(await worker.start(g, w.tokens.worker1, body), 200);
      expect([view.shiftId, view.status, view.late]).toEqual([body.shiftId, 'ended', null]);
    });
  });
});

describe('G3-55 a queued finished shift while a newer one is open', () => {
  it('G3-55: it is stored as `ended`, and the open one stays open', async () => {
    const { h, g, w, jobId, body } = await opened();
    const old = await completedBody(h, jobId, { startedAt: await msIso(h, -20_000), endedAt: await msIso(h, -18_000) });
    expect(data(await worker.start(g, w.tokens.worker1, old), 201).status).toBe('ended');
    expect((await stored(h, 'shifts', w.companyId, body.shiftId))!.status).toBe('in_progress');
  });
});

describe('G3-158 a held record sent again', () => {
  async function heldOne(state: 'held' | 'accepted' | 'declined') {
    const at = await rows.fresh();
    const { h, g, w } = at;
    const jobId = w.jobs.closed;
    const body = await completedBody(h, jobId, { notes: 'Gate held words', breakMinutes: 2 });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    if (state !== 'held') data(await decide(g, w.tokens.ceo, body.shiftId, state === 'accepted' ? 'accept' : 'decline'));
    return { ...at, jobId, body };
  }

  it.each(['held', 'accepted', 'declined'] as const)('G3-158: while %s the same record answers 200 in its present state, and nothing is written', async (state) => {
    const { h, g, w, body } = await heldOne(state);
    const before = g.ender.calls.length;
    await unchanged(h, [w.companyId], async () => {
      const view = data(await worker.start(g, w.tokens.worker1, body), 200);
      keys33(view, 'workerShift');
      expect([view.status, view.late]).toEqual(['ended', state]);
      const end = { endedAt: body.endedAt, breakMinutes: 2, notes: 'Gate held words', offlineQueued: false };
      expect(data(await worker.end(g, w.tokens.worker1, body.shiftId, end), 200).late).toBe(state);
      refused33(await worker.end(g, w.tokens.worker1, body.shiftId, { ...end, breakMinutes: 3 }), 'SHIFT_ALREADY_ENDED');
      refused33(await worker.start(g, w.tokens.worker1, { ...body, endedAt: await msIso(h, -30) }), 'SHIFT_ALREADY_ENDED');
      const start = { shiftId: body.shiftId, jobId: body.jobId, startedAt: body.startedAt, offlineQueued: false };
      expect(data(await worker.start(g, w.tokens.worker1, start), 200).late).toBe(state);
    });
    expect(g.ender.calls.length).toBe(before);
  });

  it.each(['held', 'accepted', 'declined'] as const)('G3-158: while %s the same id for another worker, job or start is SHIFT_KEY_REUSED', async (state) => {
    const { h, g, w, body } = await heldOne(state);
    await seedAssignment(h, w.companyId, w.jobs.active, w.worker2.userId, w.ceo.userId);
    const second = (await g.signIn(w.worker2)).accessToken;
    await unchanged(h, [w.companyId], async () => {
      refused33(await worker.start(g, w.tokens.worker1, { ...body, startedAt: await msIso(h, -7000) }), 'SHIFT_KEY_REUSED', 'start');
      refused33(await worker.start(g, w.tokens.worker1, { ...body, jobId: w.jobs.cancelled }), 'SHIFT_KEY_REUSED', 'job');
      refused33(await worker.start(g, second, { ...body, jobId: w.jobs.active }), 'SHIFT_KEY_REUSED', 'worker');
      refused33(await worker.end(g, second, body.shiftId, await endBody(h)), 'NOT_FOUND', 'another\'s end');
    });
  });

  it('G3-158: a held hand entry sent again answers its HeldRecord; another end is SHIFT_KEY_REUSED', async () => {
    const { h, g, w } = await rows.fresh();
    const body = await handBody(h, w.worker1.userId);
    const made = data(await hand(g, w.tokens.pm1, w.jobs.closed, body), 201);
    keys33(made, 'held');
    await unchanged(h, [w.companyId], async () => {
      const again = data(await hand(g, w.tokens.pm1, w.jobs.closed, body), 200);
      expect([again.shiftId, again.status]).toEqual([body.shiftId, 'held']);
      refused33(await hand(g, w.tokens.pm1, w.jobs.closed, { ...body, endedAt: await msIso(h, -30) }), 'SHIFT_KEY_REUSED');
    });
    // A held id is no shift: the close route does not know it.
    await unchanged(h, [w.companyId], async () =>
      refused33(await close(g, w.tokens.ceo, w.jobs.closed, body.shiftId, { endedAt: body.endedAt, breakMinutes: 0, reason: 'gate' }), 'NOT_FOUND'),
    );
  });
});
