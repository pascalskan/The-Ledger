/**
 * Starting, ending, completed records, PM close and hand entry: G3-29, 34, 35, 44, 45, 52, 57 to 60, 84 to 86, 88, 105 and
 * 112. Spec: docs/backend/phases/PHASE-3-operational.md 4.2, 4.5, 4.6, 4.9, 5.5, 6.1 to 6.4, 8, 9.8.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { call, unchanged } from '../../support/phase3/api.ts';
import { data } from '../../support/phase3/api-2.ts';
import { removeAssignment, seedAssignment } from '../../support/phase3/part-2.ts';
import {
  bench33, close, completedBody, dbIso, endBody, gate33, hand, handBody, instant, jobFor, keys33, mark, msIso, PORT_FIELDS, refused33,
  startBody, stored, typesOf, who, worker, seedShift,
} from '../../support/phase3/shifts.ts';

const rows = bench33();
const startOpen = async (statusJob: 'active' | 'scheduled' | 'draft' = 'active') => {
  const at = await rows.fresh();
  const made = await jobFor(at.h, at.w, { status: statusJob });
  return { ...at, made, jobId: made.jobId };
};

describe('G3-59 the start and the end of a shift: the stored row, the view, the entries and the events', () => {
  it('G3-59: a start stores one open shift and writes `shift_started` and `ShiftStarted` only', async () => {
    const { h, g, w, made, jobId } = await startOpen();
    const body = await startBody(h, jobId, { deviceId: 'gate-device-1', offlineQueued: true });
    const trail = await mark(h, w.companyId);
    const before = await dbIso(h);
    const view = data(await worker.start(g, w.tokens.worker1, body), 201);
    keys33(view, 'workerShift');
    expect(view).toMatchObject({
      shiftId: body.shiftId, jobId, status: 'in_progress', endedAt: null, breakMinutes: 0, notes: null, pmClosed: false, offlineQueued: true,
      late: null, lateDecisionReason: null,
    });
    expect(instant(view.startedAt)).toBe(instant(body.startedAt));
    const row = (await stored(h, 'shifts', w.companyId, body.shiftId))!;
    expect(row).toMatchObject({
      assignment_id: made.assignments[0], job_id: jobId, worker_id: w.worker1.userId, status: 'in_progress', ended_at: null, break_minutes: 0,
      device_id: 'gate-device-1', offline_queued: true, end_received_at: null, pm_closed: false, pm_closed_by: null, recorded_by: w.worker1.userId,
    });
    expect(instant(row.start_received_at)).toBeGreaterThanOrEqual(instant(before));
    const audit = await trail.audit();
    expect(audit.map((e) => [e.entry_type, e.actor_id, e.actor_role, e.source_object_id, e.job_id, e.previous_value])).toEqual([
      ['shift_started', w.worker1.userId, 'worker', body.shiftId, jobId, null],
    ]);
    const value = audit[0]!.new_value as Record<string, unknown>;
    expect(Object.keys(value).sort()).toEqual(['offlineQueued', 'startedAt']);
    expect([value.offlineQueued, instant(value.startedAt)]).toEqual([true, instant(body.startedAt)]);
    const events = await trail.events();
    expect(events.map((e) => [e.event_type, e.source_object_id, e.job_id])).toEqual([['ShiftStarted', body.shiftId, jobId]]);
    expect(Object.keys(events[0]!.payload).sort()).toEqual(['jobId', 'shiftId', 'startedAt', 'workerId']);
    expect(events[0]!.payload).toMatchObject({ jobId, shiftId: body.shiftId, workerId: w.worker1.userId });
    expect(g.ender.calls).toEqual([]);
  });

  it('G3-59, 45: an end writes `shift_ended_timesheet_created` and `ShiftEnded`, and the port gets every field of 4.9', async () => {
    const { h, g, w, made, jobId } = await startOpen();
    const body = await startBody(h, jobId, { deviceId: 'gate-device-1' });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    const end = await endBody(h, { breakMinutes: 0, notes: 'Gate end words', deviceId: 'gate-device-2' });
    const trail = await mark(h, w.companyId);
    const before = g.ender.calls.length;
    const view = data(await worker.end(g, w.tokens.worker1, body.shiftId, end));
    keys33(view, 'workerShift');
    expect(view).toMatchObject({ status: 'ended', notes: 'Gate end words', pmClosed: false, late: null });
    const row = (await stored(h, 'shifts', w.companyId, body.shiftId))!;
    expect([row.status, instant(row.ended_at), row.break_minutes, row.notes, row.device_id, row.pm_closed]).toEqual([
      'ended', instant(end.endedAt), 0, 'Gate end words', 'gate-device-2', false,
    ]);
    expect(row.end_received_at).not.toBeNull();
    const audit = await trail.audit();
    // With a port that answers an id the destination is not asserted: the plan states it only as `timesheet` from Phase 4.
    expect(audit.map((e) => [e.entry_type, e.actor_id, e.source_object_id, e.job_id])).toEqual([
      ['shift_ended_timesheet_created', w.worker1.userId, body.shiftId, jobId],
    ]);
    expect(Object.keys(audit[0]!.new_value as object).sort()).toEqual(['breakMinutes', 'endedAt', 'pmClosed']);
    expect((audit[0]!.new_value as any).pmClosed).toBe(false);
    expect(audit[0]!.previous_value).toBeNull();
    const events = await trail.events();
    expect(events.map((e) => e.event_type)).toEqual(['ShiftEnded']);
    expect(Object.keys(events[0]!.payload).sort()).toEqual(['endedAt', 'jobId', 'pmClosed', 'shiftId', 'startedAt', 'workerId']);

    expect(g.ender.calls.length).toBe(before + 1);
    const got = g.ender.calls.at(-1)!;
    // The row is written first, in the same unit.
    expect(got.seen).toMatchObject({ status: 'ended' });
    expect(Object.keys(got.input).sort()).toEqual([...PORT_FIELDS].sort());
    expect(got.input).toMatchObject({
      shiftId: body.shiftId, jobId, assignmentId: made.assignments[0], workerId: w.worker1.userId, breakMinutes: 0, notes: 'Gate end words',
      deviceId: 'gate-device-2', offlineQueued: false, pmClosed: false, pmClosedBy: null, pmCloseReason: null, recordedBy: w.worker1.userId,
      removedAt: null, rateSource: 'worker_profile', rateSetBy: w.ceo.userId, rateCurrency: 'GBP', lateAcceptance: null,
    });
    expect(Number(got.input.rate)).toBe(7391.17);
    expect([instant(got.input.startedAt), instant(got.input.endedAt)]).toEqual([instant(body.startedAt), instant(end.endedAt)]);
    expect(instant(got.input.startReceivedAt)).toBe(instant(row.start_received_at));
    expect(instant(got.input.endReceivedAt)).toBe(instant(row.end_received_at));
  });

  it('G3-59: a completed record for a new id writes both entries and `ShiftEnded` without `ShiftStarted`', async () => {
    const { h, g, w, jobId } = await startOpen();
    const body = await completedBody(h, jobId, { breakMinutes: 15, notes: 'Gate two\nlines', deviceId: 'gate-d' });
    const trail = await mark(h, w.companyId);
    const view = data(await worker.start(g, w.tokens.worker1, body), 201);
    expect(view).toMatchObject({ status: 'ended', breakMinutes: 15, notes: 'Gate two\nlines' });
    expect(await typesOf(trail)).toEqual({ audit: ['shift_ended_timesheet_created', 'shift_started'], events: ['ShiftEnded'] });
    expect(g.ender.calls.at(-1)!.input).toMatchObject({ shiftId: body.shiftId, pmClosed: false });
  });

  it('G3-59: before Phase 4 the production placeholder leaves both destination fields null and says so', async () => {
    const h = rows.harness();
    const g = await gate33(h, { placeholder: true });
    const { w } = await rows.fresh();
    const { jobId } = await jobFor(h, w);
    const body = await completedBody(h, jobId);
    // The session of the first app serves the second: a second sign-in at once would be refused.
    const token = w.tokens.worker1;
    const trail = await mark(h, w.companyId);
    data(await worker.start(g, token, body), 201);
    const ended = (await trail.audit()).find((e) => e.entry_type === 'shift_ended_timesheet_created')!;
    expect([ended.destination_object_type, ended.destination_object_id]).toEqual([null, null]);
    expect(ended.metadata.timesheet).toBe('not_created_before_phase_4');
  });
});

describe('G3-57 and 58 which job states take a record', () => {
  it.each(['start', 'completed record', 'hand entry'] as const)('G3-57: the first %s on a scheduled job activates it once', async (kind) => {
    const { h, g, w, jobId } = await startOpen('scheduled');
    const trail = await mark(h, w.companyId);
    let shiftId: string;
    let actor = w.worker1.userId;
    if (kind === 'hand entry') {
      const body = await handBody(h, w.worker1.userId);
      shiftId = body.shiftId;
      actor = w.pm1.userId;
      data(await hand(g, w.tokens.pm1, jobId, body), 201);
    } else {
      const body = kind === 'start' ? await startBody(h, jobId) : await completedBody(h, jobId);
      shiftId = body.shiftId;
      data(await worker.start(g, w.tokens.worker1, body), 201);
    }
    const audit = await trail.audit();
    const activated = audit.filter((e) => e.entry_type === 'job_activated');
    expect(activated.map((e) => [e.actor_id, e.source_object_id, e.job_id, e.previous_value, e.new_value])).toEqual([
      [actor, jobId, jobId, { status: 'scheduled' }, { status: 'active' }],
    ]);
    const events = (await trail.events()).filter((e) => e.event_type === 'JobActivated');
    expect(events.map((e) => [e.source_object_id, e.payload])).toEqual([[jobId, { jobId, shiftId }]]);
    expect((await h.ownerQuery<{ status: string }>('SELECT status FROM operational.jobs WHERE job_id = $1', [jobId])).rows[0]!.status).toBe('active');
    // A second record on the now active job activates nothing.
    const again = await mark(h, w.companyId);
    data(await hand(g, w.tokens.pm1, jobId, await handBody(h, w.worker1.userId)), 201);
    expect((await typesOf(again)).audit).not.toContain('job_activated');
    expect((await typesOf(again)).events).not.toContain('JobActivated');
  });

  it.each(['start', 'completed record', 'hand entry'] as const)('G3-57: a %s on a draft job is INVALID_TRANSITION and writes nothing', async (kind) => {
    const { h, g, w, jobId } = await startOpen('draft');
    await unchanged(h, [w.companyId], async () => {
      const res =
        kind === 'hand entry'
          ? await hand(g, w.tokens.pm1, jobId, await handBody(h, w.worker1.userId))
          : await worker.start(g, w.tokens.worker1, kind === 'start' ? await startBody(h, jobId) : await completedBody(h, jobId));
      refused33(res, 'INVALID_TRANSITION');
    });
  });

  it.each(['start', 'completed record', 'hand entry'] as const)(
    'G3-58: on a pending_closure job a %s that began after `completed_at` is refused and one that began before it is taken',
    async (kind) => {
      const { h, g, w, jobId } = await startOpen();
      await h.ownerQuery(`UPDATE operational.jobs SET status = 'pending_closure', completed_at = clock_timestamp() - interval '30 minutes' WHERE job_id = $1`, [jobId]);
      const send = async (from: number, to: number) => {
        const times = { startedAt: await msIso(h, from), endedAt: await msIso(h, to) };
        if (kind === 'hand entry') return hand(g, w.tokens.pm1, jobId, await handBody(h, w.worker1.userId, times));
        const body = kind === 'start' ? await startBody(h, jobId, { startedAt: times.startedAt }) : await completedBody(h, jobId, times);
        return worker.start(g, w.tokens.worker1, body);
      };
      await unchanged(h, [w.companyId], async () => refused33(await send(-600, -300), 'INVALID_TRANSITION'));
      data(await send(-7200, -3600), 201);
    },
  );
});

describe('G3-52 times and breaks', () => {
  it('G3-52: 6 minutes ahead is TIME_IN_FUTURE, 4 minutes is taken; an end before the start and a break as long are INVALID_INTERVAL; a month old is taken', async () => {
    const { h, g, w, jobId } = await startOpen();
    const send = async (more: Record<string, unknown>) => worker.start(g, w.tokens.worker1, await completedBody(h, jobId, more));
    await unchanged(h, [w.companyId], async () => {
      refused33(await send({ startedAt: await msIso(h, -60), endedAt: await msIso(h, 360) }), 'TIME_IN_FUTURE', 'end');
      refused33(await worker.start(g, w.tokens.worker1, await startBody(h, jobId, { startedAt: await msIso(h, 360) })), 'TIME_IN_FUTURE', 'start');
      refused33(await send({ startedAt: await msIso(h, -3600), endedAt: await msIso(h, -7200) }), 'INVALID_INTERVAL', 'before');
      const at = await msIso(h, -3600);
      refused33(await send({ startedAt: at, endedAt: at }), 'INVALID_INTERVAL', 'equal');
      refused33(await send({ breakMinutes: 60 }), 'INVALID_INTERVAL', 'break');
    });
    data(await send({ breakMinutes: 59 }), 201);
    data(await send({ startedAt: await msIso(h, -30 * 86_400), endedAt: await msIso(h, -30 * 86_400 + 3600) }), 201);
    data(await send({ startedAt: await msIso(h, -60), endedAt: await msIso(h, 240) }), 201);
  });

  it('G3-52: an end of an open shift gets the same checks, and the shift stays open', async () => {
    const { h, g, w, jobId } = await startOpen();
    const body = await startBody(h, jobId, { startedAt: await msIso(h, -3600) });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    await unchanged(h, [w.companyId], async () => {
      for (const [more, code] of [
        [{ endedAt: await msIso(h, 360) }, 'TIME_IN_FUTURE'],
        [{ endedAt: await msIso(h, -7200) }, 'INVALID_INTERVAL'],
        [{ breakMinutes: 90 }, 'INVALID_INTERVAL'],
      ] as const) {
        refused33(await worker.end(g, w.tokens.worker1, body.shiftId, await endBody(h, more)), code);
      }
    });
    data(await worker.end(g, w.tokens.worker1, body.shiftId, await endBody(h)));
  });

  it.each([
    ['2026-03-29, the clocks go forward', '2026-03-29T00:30:00.000Z', '2026-03-29T01:30:00.000Z', 60],
    ['2026-03-29, over the whole gap', '2026-03-29T00:00:00.000Z', '2026-03-29T02:00:00.000Z', 120],
    ['2026-10-25, the hour repeats', '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z', 60],
    ['2026-10-25, one side in summer time with an offset', '2026-10-25T01:30:00.000+01:00', '2026-10-25T01:30:00.000+00:00', 60],
  ])('G3-52: %s: the interval is counted in instants, and stored as given', async (_name, startedAt, endedAt, minutes) => {
    const { h, g, w, jobId } = await startOpen();
    await unchanged(h, [w.companyId], async () =>
      refused33(await worker.start(g, w.tokens.worker1, await completedBody(h, jobId, { startedAt, endedAt, breakMinutes: minutes })), 'INVALID_INTERVAL'),
    );
    const body = await completedBody(h, jobId, { startedAt, endedAt, breakMinutes: minutes - 1 });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    const row = (await stored(h, 'shifts', w.companyId, body.shiftId))!;
    expect([instant(row.started_at), instant(row.ended_at)]).toEqual([instant(startedAt), instant(endedAt)]);
  });
});

describe('G3-60 a worker route takes no money and no person', () => {
  it.each(['pmClosed', 'rate', 'workerId', 'recordedBy', 'startReceivedAt', 'assignmentId'])('G3-60: `%s` is 400 and writes nothing', async (key) => {
    const { h, g, w, jobId } = await startOpen();
    await unchanged(h, [w.companyId], async () => {
      for (const body of [await startBody(h, jobId), await completedBody(h, jobId)]) {
        refused33(await worker.start(g, w.tokens.worker1, { ...body, [key]: 'x' }), 'VALIDATION_ERROR', key);
      }
    });
    const body = await startBody(h, jobId);
    data(await worker.start(g, w.tokens.worker1, body), 201);
    await unchanged(h, [w.companyId], async () =>
      refused33(await worker.end(g, w.tokens.worker1, body.shiftId, { ...(await endBody(h)), [key]: 'x' }), 'VALIDATION_ERROR', key),
    );
  });

  it('G3-60: `breakMinutes` and `notes` on a start are unknown fields', async () => {
    const { h, g, w, jobId } = await startOpen();
    await unchanged(h, [w.companyId], async () => {
      for (const more of [{ breakMinutes: 0 }, { notes: 'gate' }]) {
        refused33(await worker.start(g, w.tokens.worker1, await startBody(h, jobId, more)), 'VALIDATION_ERROR');
      }
    });
    data(await worker.start(g, w.tokens.worker1, await startBody(h, jobId)), 201);
  });
});

describe('G3-29 and 35 one open shift', () => {
  it('G3-29: a second start is SHIFT_ALREADY_OPEN on the same job and on another; after the end it is taken', async () => {
    const { h, g, w, jobId } = await startOpen();
    const other = (await jobFor(h, w)).jobId;
    const first = await startBody(h, jobId);
    data(await worker.start(g, w.tokens.worker1, first), 201);
    await unchanged(h, [w.companyId], async () => {
      for (const id of [jobId, other]) refused33(await worker.start(g, w.tokens.worker1, await startBody(h, id)), 'SHIFT_ALREADY_OPEN');
    });
    data(await worker.end(g, w.tokens.worker1, first.shiftId, await endBody(h)));
    data(await worker.start(g, w.tokens.worker1, await startBody(h, other)), 201);
  });

  it('G3-35: a worker with an open shift cannot be removed by the job\'s PM or the CEO', async () => {
    const { h, g, w, made, jobId } = await startOpen();
    const body = await startBody(h, jobId);
    data(await worker.start(g, w.tokens.worker1, body), 201);
    const remove = (token: string) => call(g, 'post', `/jobs/${jobId}/assignments/${made.assignments[0]}/remove`, token);
    await unchanged(h, [w.companyId], async () => {
      for (const token of [w.tokens.pm1, w.tokens.ceo]) refused33(await remove(token), 'SHIFT_IN_PROGRESS');
    });
    data(await worker.end(g, w.tokens.worker1, body.shiftId, await endBody(h)));
    data(await remove(w.tokens.pm1));
  });
});

describe('G3-44 the port fails', () => {
  it.each(['end', 'completed record', 'hand entry', 'PM close'] as const)(
    'G3-44: a failing `shiftEnded` leaves nothing of the %s, and the retry succeeds',
    async (path) => {
      const { h, g, w, jobId } = await startOpen();
      const start = await startBody(h, jobId, { startedAt: await msIso(h, -3600) });
      if (path === 'end' || path === 'PM close') data(await worker.start(g, w.tokens.worker1, start), 201);
      const end = await endBody(h);
      const completed = await completedBody(h, jobId);
      const entry = await handBody(h, w.worker1.userId);
      const send = () =>
        ({
          end: () => worker.end(g, w.tokens.worker1, start.shiftId, end),
          'completed record': () => worker.start(g, w.tokens.worker1, completed),
          'hand entry': () => hand(g, w.tokens.pm1, jobId, entry),
          'PM close': () => close(g, w.tokens.pm1, jobId, start.shiftId, { endedAt: end.endedAt, breakMinutes: 0, reason: 'Gate close' }),
        })[path]();
      g.ender.failure = new Error('gate: the hook failed');
      try {
        await unchanged(h, [w.companyId], async () => {
          expect((await send()).status).toBe(500);
        });
      } finally {
        g.ender.failure = undefined;
      }
      data(await send(), path === 'end' || path === 'PM close' ? 200 : 201);
    },
  );
});

describe('G3-112 and 105 PM close and hand entry', () => {
  it('G3-112: a PM close stores who and why, writes two entries and `ShiftEnded`, repeats on equal values only', async () => {
    const { h, g, w, jobId } = await startOpen();
    const start = await startBody(h, jobId, { startedAt: await msIso(h, -7200) });
    data(await worker.start(g, w.tokens.worker1, start), 201);
    const body = { endedAt: await msIso(h, -600), breakMinutes: 5, reason: 'Gate close reason' };
    const trail = await mark(h, w.companyId);
    const view = data(await close(g, w.tokens.pm1, jobId, start.shiftId, body));
    keys33(view, 'shift');
    expect(view).toMatchObject({ status: 'ended', breakMinutes: 5, pmClosed: true, pmCloseReason: 'Gate close reason' });
    expect([view.pmClosedBy.userId, view.recordedBy.userId, view.worker.userId]).toEqual([w.pm1.userId, w.worker1.userId, w.worker1.userId]);
    const row = (await stored(h, 'shifts', w.companyId, start.shiftId))!;
    expect([row.status, row.pm_closed, row.pm_closed_by, row.pm_close_reason, row.break_minutes, instant(row.ended_at)]).toEqual([
      'ended', true, w.pm1.userId, 'Gate close reason', 5, instant(body.endedAt),
    ]);
    const audit = await trail.audit();
    expect(audit.map((e) => e.entry_type).sort()).toEqual(['shift_ended_timesheet_created', 'shift_pm_closed']);
    const closed = audit.find((e) => e.entry_type === 'shift_pm_closed')!;
    expect([closed.actor_id, closed.previous_value, Object.keys(closed.new_value as object).sort()]).toEqual([
      w.pm1.userId, null, ['breakMinutes', 'endedAt'],
    ]);
    expect(JSON.stringify(audit)).not.toContain('Gate close reason');
    expect((audit.find((e) => e.entry_type === 'shift_ended_timesheet_created')!.new_value as any).pmClosed).toBe(true);
    expect((await trail.events()).map((e) => [e.event_type, e.payload.pmClosed])).toEqual([['ShiftEnded', true]]);
    expect(g.ender.calls.at(-1)!.input).toMatchObject({
      pmClosed: true, pmClosedBy: w.pm1.userId, pmCloseReason: 'Gate close reason', recordedBy: w.worker1.userId,
    });

    await unchanged(h, [w.companyId], async () => {
      data(await close(g, w.tokens.pm1, jobId, start.shiftId, body), 200);
      for (const more of [{ reason: 'Gate other reason' }, { breakMinutes: 6 }, { endedAt: await msIso(h, -500) }]) {
        refused33(await close(g, w.tokens.pm1, jobId, start.shiftId, { ...body, ...more }), 'SHIFT_ALREADY_ENDED');
      }
      // The worker's own end after a close.
      refused33(await worker.end(g, w.tokens.worker1, start.shiftId, { endedAt: body.endedAt, breakMinutes: 5, offlineQueued: false }), 'SHIFT_ALREADY_ENDED');
    });
  });

  it('G3-112: a hand entry is `pm_closed`, not queued, recorded by the manager, with its two entries', async () => {
    const { h, g, w, jobId } = await startOpen();
    const body = await handBody(h, w.worker1.userId, { notes: 'Gate hand notes', breakMinutes: 10 });
    const trail = await mark(h, w.companyId);
    const view = data(await hand(g, w.tokens.pm1, jobId, body), 201);
    keys33(view, 'shift');
    expect(view).toMatchObject({ status: 'ended', offlineQueued: false, pmClosed: true, pmCloseReason: 'Gate hand reason', notes: 'Gate hand notes', deviceId: null });
    expect([view.recordedBy.userId, view.pmClosedBy.userId, view.worker.userId]).toEqual([w.pm1.userId, w.pm1.userId, w.worker1.userId]);
    const row = (await stored(h, 'shifts', w.companyId, body.shiftId))!;
    expect([row.recorded_by, row.pm_closed, row.offline_queued, row.break_minutes]).toEqual([w.pm1.userId, true, false, 10]);
    const audit = await trail.audit();
    expect(audit.map((e) => e.entry_type).sort()).toEqual(['shift_ended_timesheet_created', 'shift_recorded_manually']);
    const manual = audit.find((e) => e.entry_type === 'shift_recorded_manually')!;
    expect([manual.actor_id, Object.keys(manual.new_value as object).sort()]).toEqual([w.pm1.userId, ['breakMinutes', 'endedAt', 'startedAt']]);
    expect((await trail.events()).map((e) => e.event_type)).toEqual(['ShiftEnded']);
  });

  it('G3-105: a hand entry sent again is the same shift only with the same values; otherwise SHIFT_KEY_REUSED', async () => {
    const { h, g, w, jobId } = await startOpen();
    const body = await handBody(h, w.worker1.userId, { breakMinutes: 10 });
    data(await hand(g, w.tokens.pm1, jobId, body), 201);
    await unchanged(h, [w.companyId], async () => {
      data(await hand(g, w.tokens.pm1, jobId, body), 200);
      for (const more of [
        { endedAt: await msIso(h, -3500) },
        { breakMinutes: 11 },
        { startedAt: await msIso(h, -7100) },
      ]) {
        refused33(await hand(g, w.tokens.pm1, jobId, { ...body, ...more }), 'SHIFT_KEY_REUSED', Object.keys(more)[0]);
      }
      // The same id by another person, and for another worker.
      refused33(await hand(g, w.tokens.ceo, jobId, body), 'SHIFT_KEY_REUSED', 'another recorder');
      // The repeat is judged before the assignment (4.6, check 2 before check 4).
      refused33(await hand(g, w.tokens.pm1, jobId, { ...body, workerId: w.worker2.userId }), 'SHIFT_KEY_REUSED', 'another worker');
    });
  });

  it('G3-105: a hand entry never ends an open shift that has its id', async () => {
    const { h, g, w, made } = await startOpen();
    const startedAt = await msIso(h, -7200);
    const shiftId = await seedShift(h, { ...who(w, made), startedAt, endedAt: null });
    await unchanged(h, [w.companyId], async () =>
      refused33(await hand(g, w.tokens.pm1, made.jobId, { ...(await handBody(h, w.worker1.userId, { startedAt })), shiftId }), 'SHIFT_KEY_REUSED'),
    );
  });
});

describe('G3-34, 84 to 86, 88 which assignment a record belongs to', () => {
  const twoHoursAgo = async (h: Parameters<typeof msIso>[0]) => msIso(h, -7200);

  it('G3-84: removed while offline: a start is NOT_ASSIGNED; the completed record is taken on the ended assignment', async () => {
    const { h, g, w, jobId } = await startOpen();
    const old = await seedAssignment(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId, { assignedAt: await msIso(h, -86_400) });
    await removeAssignment(h, w.companyId, old, w.ceo.userId);
    const token = (await g.signIn(w.worker2)).accessToken;
    await unchanged(h, [w.companyId], async () => refused33(await worker.start(g, token, await startBody(h, jobId)), 'NOT_ASSIGNED'));
    const body = await completedBody(h, jobId);
    data(await worker.start(g, token, body), 201);
    expect((await stored(h, 'shifts', w.companyId, body.shiftId))!.assignment_id).toBe(old);
    expect(g.ender.calls.at(-1)!.input.removedAt).not.toBeNull();
    // A record that starts after the removal qualifies for no assignment on an open job.
    await unchanged(h, [w.companyId], async () =>
      refused33(await worker.start(g, token, await completedBody(h, jobId, { startedAt: await msIso(h, 60), endedAt: await msIso(h, 120) })), 'NOT_ASSIGNED'),
    );
  });

  it.each(['closed', 'cancelled'] as const)('G3-84: on a %s job a record that starts after the removal is held on the most recent assignment', async (status) => {
    const { h, g, w } = await rows.fresh();
    await removeAssignment(h, w.companyId, w.assignments[status], w.ceo.userId);
    const body = await completedBody(h, w.jobs[status], { startedAt: await msIso(h, 60), endedAt: await msIso(h, 120) });
    const view = data(await worker.start(g, w.tokens.worker1, body), 201);
    expect(view.late).toBe('held');
    expect((await stored(h, 'held_shifts', w.companyId, body.shiftId))!.assignment_id).toBe(w.assignments[status]);
  });

  it('G3-85, 86: a record that starts before `assignedAt` is taken on the current assignment, and the port gets both', async () => {
    const { h, g, w, made, jobId } = await startOpen();
    const startedAt = await twoHoursAgo(h);
    const body = await completedBody(h, jobId, { startedAt });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    const got = g.ender.calls.at(-1)!.input;
    expect(got.assignmentId).toBe(made.assignments[0]);
    expect(instant(got.assignedAt)).toBeGreaterThan(instant(got.startedAt));
    const entry = await handBody(h, w.worker1.userId);
    data(await hand(g, w.tokens.pm1, jobId, entry), 201);
    expect((await stored(h, 'shifts', w.companyId, entry.shiftId))!.assignment_id).toBe(made.assignments[0]);
  });

  it('G3-86: a hand entry after a removal takes the most recent assignment', async () => {
    const { h, g, w, jobId } = await startOpen();
    const old = await seedAssignment(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId, { assignedAt: await msIso(h, -200_000) });
    await h.ownerQuery(`UPDATE operational.job_assignments SET removed_at = clock_timestamp() - interval '150000 seconds', removed_by = $2 WHERE assignment_id = $1`, [old, w.ceo.userId]);
    const late = await seedAssignment(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId, { assignedAt: await msIso(h, -100_000) });
    await h.ownerQuery(`UPDATE operational.job_assignments SET removed_at = clock_timestamp() - interval '40000 seconds', removed_by = $2 WHERE assignment_id = $1`, [late, w.ceo.userId]);
    // Starts after both removals: neither contains it, and none is current.
    const body = await handBody(h, w.worker2.userId);
    data(await hand(g, w.tokens.pm1, jobId, body), 201);
    expect((await stored(h, 'shifts', w.companyId, body.shiftId))!.assignment_id).toBe(late);
  });

  it('G3-34, 88: never assigned: 404 for the worker, NOT_ASSIGNED for a hand entry, 404 for an unknown worker or job; nothing written', async () => {
    const { h, g, w, jobId } = await startOpen();
    const token = (await g.signIn(w.worker2)).accessToken;
    await unchanged(h, [w.companyId], async () => {
      refused33(await worker.start(g, token, await startBody(h, jobId)), 'NOT_FOUND', 'start');
      refused33(await worker.start(g, token, await completedBody(h, jobId)), 'NOT_FOUND', 'completed');
      refused33(await worker.start(g, w.tokens.worker1, await startBody(h, randomUUID())), 'NOT_FOUND', 'unknown job');
      refused33(await hand(g, w.tokens.pm1, jobId, await handBody(h, w.worker2.userId)), 'NOT_ASSIGNED', 'hand');
      refused33(await hand(g, w.tokens.pm1, jobId, await handBody(h, randomUUID())), 'NOT_FOUND', 'unknown worker');
    });
    data(await worker.start(g, w.tokens.worker1, await startBody(h, jobId)), 201);
  });
});
