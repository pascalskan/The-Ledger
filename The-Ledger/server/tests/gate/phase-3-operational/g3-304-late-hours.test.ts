/**
 * Late hours (D-27): G3-157, 159 to 162, 173 and 174. Spec: docs/backend/phases/PHASE-3-operational.md 4.6, 4.9, 4.14,
 * 5.8, 6.3, 6.4, 8.2, 9.12. Hours for a finished job are held, never refused; the CEO alone decides, with a reason.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { call, unchanged } from '../../support/phase3/api.ts';
import { addUser, data } from '../../support/phase3/api-2.ts';
import { removeAssignment, seedAssignment } from '../../support/phase3/part-2.ts';
import {
  bench33, close, completedBody, decide, finished, hand, handBody, instant, job, jobRow, keys33, mark, msIso, PORT_FIELDS, portRefusal, profile,
  refused33, seedHeld, seedShift, shifted, startBody, stored, textOf, worker,
} from '../../support/phase3/shifts.ts';
import type { World32 } from '../../support/phase3/api-2.ts';
import type { Harness } from '../../support/harness.ts';
import type { Gate33 } from '../../support/phase3/shifts.ts';

const rows = bench33();
const LATE_KEYS = ['breakMinutes', 'endedAt', 'startedAt', 'status', 'workerId'];
const statuses = ['closed', 'cancelled'] as const;

/** A worker's own late record on a closed job, and a PM's late hand entry on it. */
async function two(at: { h: Harness; g: Gate33; w: World32 }) {
  const { h, g, w } = at;
  const own = await completedBody(h, w.jobs.closed, { breakMinutes: 5, notes: 'Gate own late', deviceId: 'gate-late-device' });
  data(await worker.start(g, w.tokens.worker1, own), 201);
  const entry = await handBody(h, w.worker1.userId, { startedAt: await msIso(h, -20_000), endedAt: await msIso(h, -19_000) });
  data(await hand(g, w.tokens.pm1, w.jobs.closed, entry), 201);
  return { own, entry };
}

describe('G3-157 hours for a finished job are held', () => {
  it.each(statuses)('G3-157: a completed record on a %s job is held: no shift, the job unchanged, `late_hours_held`, no event, no port call', async (status) => {
    const { h, g, w } = await rows.fresh();
    const jobId = w.jobs[status];
    const body = await completedBody(h, jobId, { breakMinutes: 4 });
    const before = await jobRow(h, jobId);
    const trail = await mark(h, w.companyId);
    const calls = g.ender.calls.length;
    const view = data(await worker.start(g, w.tokens.worker1, body), 201);
    keys33(view, 'workerShift');
    expect([view.status, view.late, view.lateDecisionReason]).toEqual(['ended', 'held', null]);
    expect(await stored(h, 'shifts', w.companyId, body.shiftId)).toBeUndefined();
    const row = (await stored(h, 'held_shifts', w.companyId, body.shiftId))!;
    expect(row).toMatchObject({
      assignment_id: w.assignments[status], job_id: jobId, worker_id: w.worker1.userId, status: 'held', break_minutes: 4,
      recorded_by: w.worker1.userId, entry_reason: null, decided_by: null, decided_at: null, decision_reason: null,
    });
    expect([instant(row.started_at), instant(row.ended_at)]).toEqual([instant(body.startedAt), instant(body.endedAt)]);
    expect(await jobRow(h, jobId)).toBe(before);
    const audit = await trail.audit();
    expect(audit.map((e) => [e.entry_type, e.actor_id, e.source_object_id, e.job_id, e.previous_value])).toEqual([
      ['late_hours_held', w.worker1.userId, body.shiftId, jobId, null],
    ]);
    expect(Object.keys(audit[0]!.new_value as object).sort()).toEqual(LATE_KEYS);
    expect(audit[0]!.new_value).toMatchObject({ workerId: w.worker1.userId, breakMinutes: 4, status: 'held' });
    expect(audit[0]!.metadata.recordedBy).toBe(w.worker1.userId);
    expect(await trail.events()).toEqual([]);
    expect(g.ender.calls.length).toBe(calls);
  });

  it.each(statuses)('G3-157: a hand entry on a %s job is held and answers a HeldRecord with its reason', async (status) => {
    const { h, g, w } = await rows.fresh();
    const jobId = w.jobs[status];
    const body = await handBody(h, w.worker1.userId, { notes: 'Gate typed' });
    const trail = await mark(h, w.companyId);
    const view = data(await hand(g, w.tokens.pm1, jobId, body), 201);
    keys33(view, 'held');
    expect(view).toMatchObject({ status: 'held', entryReason: 'Gate hand reason', offlineQueued: false, notes: 'Gate typed', decidedBy: null, decidedAt: null });
    expect([view.recordedBy.userId, view.worker.userId]).toEqual([w.pm1.userId, w.worker1.userId]);
    const audit = await trail.audit();
    expect(audit.map((e) => [e.entry_type, e.actor_id, e.metadata.recordedBy])).toEqual([['late_hours_held', w.pm1.userId, w.pm1.userId]]);
    expect(await trail.events()).toEqual([]);
    expect(await stored(h, 'shifts', w.companyId, body.shiftId)).toBeUndefined();
  });

  it.each(statuses)('G3-30, 157: on a %s job a start is JOB_NOT_OPEN, the never-assigned are refused, and the times are checked', async (status) => {
    const { h, g, w } = await rows.fresh();
    const jobId = w.jobs[status];
    const second = (await g.signIn(w.worker2)).accessToken;
    await unchanged(h, [w.companyId], async () => {
      refused33(await worker.start(g, w.tokens.worker1, await startBody(h, jobId)), 'JOB_NOT_OPEN');
      refused33(await worker.start(g, second, await completedBody(h, jobId)), 'NOT_FOUND');
      refused33(await hand(g, w.tokens.pm1, jobId, await handBody(h, w.worker2.userId)), 'NOT_ASSIGNED');
      refused33(await worker.start(g, w.tokens.worker1, await completedBody(h, jobId, { endedAt: await msIso(h, 360) })), 'TIME_IN_FUTURE');
      refused33(await worker.start(g, w.tokens.worker1, await completedBody(h, jobId, { breakMinutes: 60 })), 'INVALID_INTERVAL');
    });
  });
});

describe('G3-157 a time before the year 1', () => {
  it.each(['0000-06-01T09:00:00Z', '0001-01-01T00:30:00+01:00', '0001-06-01T00:00:00Z', '0099-06-01T09:00:00Z'])('G3-157: a time of %s is 400 on every route that takes one, and writes nothing', async (when) => {
    const { h, g, w } = await rows.fresh();
    const later = '2026-03-02T10:00:00Z';
    await unchanged(h, [w.companyId], async () => {
      for (const jobId of [w.jobs.active, w.jobs.closed]) {
        refused33(await worker.start(g, w.tokens.worker1, await completedBody(h, jobId, { startedAt: when, endedAt: later })), 'VALIDATION_ERROR', 'record');
        refused33(await hand(g, w.tokens.pm1, jobId, await handBody(h, w.worker1.userId, { startedAt: when, endedAt: later })), 'VALIDATION_ERROR', 'hand');
      }
      refused33(await worker.start(g, w.tokens.worker1, await startBody(h, w.jobs.active, { startedAt: when })), 'VALIDATION_ERROR', 'start');
      refused33(await worker.end(g, w.tokens.worker1, randomUUID(), { endedAt: when, breakMinutes: 0, offlineQueued: false }), 'VALIDATION_ERROR', 'end');
      refused33(await close(g, w.tokens.pm1, w.jobs.active, randomUUID(), { endedAt: when, breakMinutes: 0, reason: 'gate' }), 'VALIDATION_ERROR', 'close');
    });
  });
});

describe('G3-159 the CEO accepts', () => {
  it.each(['own record', 'hand entry'] as const)('G3-159: a %s becomes an ended shift with its values and receipt time, through the port', async (kind) => {
    const { h, g, w } = await rows.fresh();
    const { own, entry } = await two({ h, g, w });
    const sent = kind === 'own record' ? own : entry;
    const recorder = kind === 'own record' ? w.worker1.userId : w.pm1.userId;
    const received = await textOf(h, 'held_shifts', 'received_at', sent.shiftId);
    const job0 = await jobRow(h, w.jobs.closed);
    const overlaps = [randomUUID(), randomUUID()];
    const trail = await mark(h, w.companyId);
    const calls = g.ender.calls.length;
    const view = data(await decide(g, w.tokens.ceo, sent.shiftId, 'accept', { reason: 'Gate yes', confirmedOverlaps: overlaps }));
    keys33(view, 'heldDetail');
    expect([view.status, view.decisionReason, view.decidedBy.userId]).toEqual(['accepted', 'Gate yes', w.ceo.userId]);

    const shift = (await stored(h, 'shifts', w.companyId, sent.shiftId))!;
    const held = (await stored(h, 'held_shifts', w.companyId, sent.shiftId))!;
    expect(shift).toMatchObject({
      status: 'ended', job_id: w.jobs.closed, worker_id: w.worker1.userId, assignment_id: w.assignments.closed, recorded_by: recorder,
      break_minutes: held.break_minutes, notes: held.notes, device_id: held.device_id, offline_queued: held.offline_queued,
      pm_closed: kind === 'hand entry', pm_closed_by: kind === 'hand entry' ? w.pm1.userId : null,
      pm_close_reason: kind === 'hand entry' ? 'Gate hand reason' : null,
    });
    expect([await textOf(h, 'shifts', 'started_at', sent.shiftId), await textOf(h, 'shifts', 'ended_at', sent.shiftId)]).toEqual([
      await textOf(h, 'held_shifts', 'started_at', sent.shiftId), await textOf(h, 'held_shifts', 'ended_at', sent.shiftId),
    ]);
    expect([await textOf(h, 'shifts', 'start_received_at', sent.shiftId), await textOf(h, 'shifts', 'end_received_at', sent.shiftId)]).toEqual([received, received]);
    expect(await textOf(h, 'held_shifts', 'received_at', sent.shiftId)).toBe(received);
    expect([held.status, held.decided_by, held.decision_reason]).toEqual(['accepted', w.ceo.userId, 'Gate yes']);
    expect(await jobRow(h, w.jobs.closed)).toBe(job0);

    expect(g.ender.calls.length).toBe(calls + 1);
    const got = g.ender.calls.at(-1)!;
    expect(got.seen).toMatchObject({ status: 'ended' });
    expect(Object.keys(got.input).sort()).toEqual([...PORT_FIELDS].sort());
    expect(got.input).toMatchObject({ shiftId: sent.shiftId, recordedBy: recorder, pmClosed: kind === 'hand entry', rateSource: 'worker_profile' });
    const late = got.input.lateAcceptance;
    expect(Object.keys(late).sort()).toEqual(['acceptedAt', 'acceptedBy', 'confirmedOverlaps', 'heldShiftId']);
    expect([got.input.pmClosedBy, got.input.pmCloseReason]).toEqual(kind === 'hand entry' ? [w.pm1.userId, 'Gate hand reason'] : [null, null]);
    expect([late.heldShiftId, late.acceptedBy, [...late.confirmedOverlaps]]).toEqual([sent.shiftId, w.ceo.userId, overlaps]);
    expect(instant(late.acceptedAt)).toBe(instant(held.decided_at));

    const audit = await trail.audit();
    expect(audit.map((e) => e.metadata.recordedBy)).toEqual(audit.map(() => recorder));
    const path = kind === 'own record' ? ['shift_started'] : ['shift_recorded_manually'];
    expect(audit.map((e) => e.entry_type).sort()).toEqual(['late_hours_accepted', 'shift_ended_timesheet_created', ...path].sort());
    expect(audit.map((e) => e.actor_id)).toEqual(audit.map(() => w.ceo.userId));
    const decided = audit.find((e) => e.entry_type === 'late_hours_accepted')!;
    expect([decided.previous_value, Object.keys(decided.new_value as object).sort(), (decided.new_value as any).status, decided.metadata.recordedBy]).toEqual(
      [{ status: 'held' }, LATE_KEYS, 'accepted', recorder],
    );
    expect(JSON.stringify(audit)).not.toContain('Gate yes');
    expect((await trail.events()).map((e) => [e.event_type, e.source_object_id])).toEqual([['ShiftEnded', sent.shiftId]]);
  });

  it('G3-159: without `confirmedOverlaps` the port gets an empty list', async () => {
    const { h, g, w } = await rows.fresh();
    const { own } = await two({ h, g, w });
    data(await decide(g, w.tokens.ceo, own.shiftId, 'accept'));
    expect([...g.ender.calls.at(-1)!.input.lateAcceptance.confirmedOverlaps]).toEqual([]);
  });

  it('G3-159: more than 5,000 confirmed overlaps, or one that is no uuid, is 400 and writes nothing', async () => {
    const { h, g, w } = await rows.fresh();
    const { own } = await two({ h, g, w });
    await unchanged(h, [w.companyId], async () => {
      for (const confirmedOverlaps of [Array.from({ length: 5001 }, () => randomUUID()), ['gate']]) {
        refused33(await decide(g, w.tokens.ceo, own.shiftId, 'accept', { reason: 'gate', confirmedOverlaps }), 'VALIDATION_ERROR');
      }
    });
    data(await decide(g, w.tokens.ceo, own.shiftId, 'accept', { reason: 'gate', confirmedOverlaps: Array.from({ length: 5000 }, () => randomUUID()) }));
  });
});

describe('G3-160 the port refuses an acceptance', () => {
  const records = [{ submissionId: randomUUID(), jobId: randomUUID(), startedAt: '2026-03-02T09:00:00.000Z', endedAt: '2026-03-02T10:00:00.000Z' }];
  it.each([
    ['OVERLAP_NOT_CONFIRMED', 409, { records }],
    ['VALIDATION_ERROR', 400, undefined],
    ['OWN_SUBMISSION', 403, undefined],
    ['APPROVAL_UNAVAILABLE', 503, undefined],
    ['INTERNAL', 500, undefined],
  ] as const)('G3-160: a port answering %s (%s) leaves the record held and writes nothing; accepting then succeeds', async (code, status, details) => {
    const { h, g, w } = await rows.fresh();
    const { own, entry } = await two({ h, g, w });
    for (const sent of [own, entry]) {
      g.ender.failure = code === 'INTERNAL' ? new Error('gate: plain') : portRefusal(code, status, details);
      try {
        await unchanged(h, [w.companyId], async () => {
          const res = await decide(g, w.tokens.ceo, sent.shiftId, 'accept');
          expect([res.status, res.body.data]).toEqual([status, undefined]);
          if (code !== 'INTERNAL') expect([res.body.error.code, res.body.error.details ?? {}]).toEqual([code, details ?? {}]);
          else expect(res.body.error.details ?? {}).toEqual({});
        });
      } finally {
        g.ender.failure = undefined;
      }
      expect((await stored(h, 'held_shifts', w.companyId, sent.shiftId))!.status).toBe('held');
      data(await decide(g, w.tokens.ceo, sent.shiftId, 'accept'));
    }
  });

  it('G3-160: a port that answers null to a late acceptance is 500, the record stays held, and accepting then succeeds', async () => {
    const { h, g, w } = await rows.fresh();
    const { own, entry } = await two({ h, g, w });
    for (const sent of [own, entry]) {
      g.ender.nothing = true;
      try {
        await unchanged(h, [w.companyId], async () => expect((await decide(g, w.tokens.ceo, sent.shiftId, 'accept')).status).toBe(500));
      } finally {
        g.ender.nothing = false;
      }
      expect((await stored(h, 'held_shifts', w.companyId, sent.shiftId))!.status).toBe('held');
      data(await decide(g, w.tokens.ceo, sent.shiftId, 'accept'));
    }
  });

  it('G3-160, 126: while approval is unavailable an acceptance is 503 and writes nothing, and a decline still works', async () => {
    const { h, g, w } = await rows.fresh();
    // The app is shared by the file: the fake is restored whatever happens.
    g.ender.failure = portRefusal('APPROVAL_UNAVAILABLE', 503);
    try {
      const { worker1, ceo } = w.tokens;
      const body = await completedBody(h, w.jobs.closed);
      data(await worker.start(g, worker1, body), 201);
      await unchanged(h, [w.companyId], async () => refused33(await decide(g, ceo, body.shiftId, 'accept'), 'APPROVAL_UNAVAILABLE'));
      // A decline needs no timesheet.
      data(await decide(g, ceo, body.shiftId, 'decline'));
    } finally {
      g.ender.failure = undefined;
    }
  });
});

describe('G3-161 who decides, and once', () => {
  it('G3-161: a decline writes `late_hours_declined` only; the same again is 200; the other is ALREADY_DECIDED', async () => {
    const { h, g, w } = await rows.fresh();
    const { own, entry } = await two({ h, g, w });
    const trail = await mark(h, w.companyId);
    const calls = g.ender.calls.length;
    const view = data(await decide(g, w.tokens.ceo, own.shiftId, 'decline', { reason: 'Gate no' }));
    keys33(view, 'heldDetail');
    expect([view.status, view.decisionReason]).toEqual(['declined', 'Gate no']);
    const audit = await trail.audit();
    expect(audit.map((e) => [e.entry_type, e.actor_id, e.source_object_id, e.metadata.recordedBy, e.previous_value])).toEqual([
      ['late_hours_declined', w.ceo.userId, own.shiftId, w.worker1.userId, { status: 'held' }],
    ]);
    expect(audit[0]!.new_value).toMatchObject({ status: 'declined', workerId: w.worker1.userId });
    expect(Object.keys(audit[0]!.new_value as object).sort()).toEqual(LATE_KEYS);
    expect(await trail.events()).toEqual([]);
    expect(await stored(h, 'shifts', w.companyId, own.shiftId)).toBeUndefined();
    expect(g.ender.calls.length).toBe(calls);
    const row = (await stored(h, 'held_shifts', w.companyId, own.shiftId))!;
    expect([row.status, row.decided_by, row.decision_reason]).toEqual(['declined', w.ceo.userId, 'Gate no']);

    const { token: second } = await addUser(h, g, w.companyId, 'ceo');
    await unchanged(h, [w.companyId], async () => {
      // The same decision by the same person, whatever the reason now: the row stands.
      expect(data(await decide(g, w.tokens.ceo, own.shiftId, 'decline', { reason: 'Gate again' })).decisionReason).toBe('Gate no');
      refused33(await decide(g, w.tokens.ceo, own.shiftId, 'accept'), 'ALREADY_DECIDED');
      refused33(await decide(g, second, own.shiftId, 'decline'), 'ALREADY_DECIDED', 'another person, the same decision');
    });
    data(await decide(g, w.tokens.ceo, entry.shiftId, 'accept'));
    await unchanged(h, [w.companyId], async () => {
      data(await decide(g, w.tokens.ceo, entry.shiftId, 'accept'));
      refused33(await decide(g, w.tokens.ceo, entry.shiftId, 'decline'), 'ALREADY_DECIDED');
      refused33(await decide(g, second, entry.shiftId, 'accept'), 'ALREADY_DECIDED');
    });
  });

  it.each(['accept', 'decline'] as const)('G3-161: %s needs a reason of 1 to 1000; a PM, the job\'s own included, and the worker are 403', async (verb) => {
    const { h, g, w } = await rows.fresh();
    const { own, entry } = await two({ h, g, w });
    await unchanged(h, [w.companyId], async () => {
      for (const body of [{}, { reason: '' }, { reason: '   ' }, { reason: 'a'.repeat(1001) }, { reason: 'gate', status: 'accepted' }]) {
        refused33(await decide(g, w.tokens.ceo, own.shiftId, verb, body), 'VALIDATION_ERROR', JSON.stringify(body).slice(0, 40));
      }
      // PM1 manages the job and typed `entry`.
      for (const [who, token] of [['pm1', w.tokens.pm1], ['pm2', w.tokens.pm2], ['worker', w.tokens.worker1]] as const) {
        for (const sent of [own, entry]) refused33(await decide(g, token, sent.shiftId, verb), 'FORBIDDEN', who);
      }
    });
    data(await decide(g, w.tokens.ceo, own.shiftId, verb, { reason: 'a'.repeat(1000) }));
  });

  it.each(['accept', 'decline'] as const)('G3-161: a CEO may not %s their own hours, but may hours they typed for another', async (verb) => {
    const { h, g, w } = await rows.fresh();
    await profile(h, w.companyId, w.ceo.userId, w.ceo.userId);
    const made = await job(h, w, { status: 'closed', workers: [w.ceo.userId] });
    const mine = await seedHeld(h, { companyId: w.companyId, jobId: made.jobId, workerId: w.ceo.userId, assignmentId: made.assignments[0]! });
    await unchanged(h, [w.companyId], async () => refused33(await decide(g, w.tokens.ceo, mine, verb), 'OWN_PAY'));
    const typed = await handBody(h, w.worker1.userId);
    data(await hand(g, w.tokens.ceo, w.jobs.closed, typed), 201);
    data(await decide(g, w.tokens.ceo, typed.shiftId, verb));
    // Another CEO decides the first one's own; then the first is told it is decided before that it is their own.
    const { token: second } = await addUser(h, g, w.companyId, 'ceo');
    data(await decide(g, second, mine, 'decline'));
    await unchanged(h, [w.companyId], async () => refused33(await decide(g, w.tokens.ceo, mine, 'accept'), 'ALREADY_DECIDED'));
  });

  it.each(['archived', 'removed'] as const)('G3-161: an %s worker\'s hours are accepted like any other', async (state) => {
    const { h, g, w } = await rows.fresh();
    const { own } = await two({ h, g, w });
    if (state === 'archived') {
      await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [w.worker1.userId]);
    } else {
      await removeAssignment(h, w.companyId, w.assignments.closed, w.ceo.userId);
    }
    data(await decide(g, w.tokens.ceo, own.shiftId, 'accept'));
    expect((await stored(h, 'shifts', w.companyId, own.shiftId))!.status).toBe('ended');
  });

  it('G3-161: an unknown id, another company\'s and a shift id that was never held are 404', async () => {
    const { h, g, w } = await rows.fresh();
    const other = await rows.fresh();
    const theirs = await completedBody(h, other.w.jobs.closed);
    data(await worker.start(g, other.w.tokens.worker1, theirs), 201);
    const shiftId = await seedShift(h, { companyId: w.companyId, jobId: w.jobs.active, workerId: w.worker1.userId, assignmentId: w.assignments.active });
    await unchanged(h, [w.companyId, other.w.companyId], async () => {
      for (const id of [randomUUID(), theirs.shiftId, shiftId]) {
        for (const verb of ['accept', 'decline'] as const) refused33(await decide(g, w.tokens.ceo, id, verb), 'NOT_FOUND', verb);
        refused33(await call(g, 'get', `/held-hours/${id}`, w.tokens.ceo), 'NOT_FOUND', 'read');
      }
    });
  });
});

describe('G3-162 what each role reads of a held record', () => {
  it('G3-162: the CEO gets rate and value, each PM the plain record, the worker marks and only a decline\'s reason', async () => {
    const { h, g, w } = await rows.fresh();
    const { own, entry } = await two({ h, g, w });
    const open = await completedBody(h, w.jobs.cancelled);
    data(await worker.start(g, w.tokens.worker1, open), 201);
    data(await call(g, 'post', `/workers/${w.worker1.userId}/rate`, w.tokens.ceo, { rate: '2222.22' }));
    data(await decide(g, w.tokens.ceo, own.shiftId, 'decline', { reason: 'Gate decline words' }));
    data(await decide(g, w.tokens.ceo, entry.shiftId, 'accept', { reason: 'Gate accept words' }));

    const full = data(await call(g, 'get', `/held-hours/${own.shiftId}`, w.tokens.ceo));
    keys33(full, 'heldDetail');
    // One hour less five minutes at the rate in force when it ended.
    expect([full.rate, full.rateSource, full.rateCurrency, full.value]).toEqual(['7391.17', 'worker_profile', 'GBP', '6775.24']);
    for (const token of [w.tokens.pm1, w.tokens.pm2]) {
      const one = data(await call(g, 'get', `/held-hours/${own.shiftId}`, token));
      keys33(one, 'held');
      const list = data(await call(g, 'get', '/held-hours', token));
      expect(list.map((r: any) => r.shiftId).sort()).toEqual([own.shiftId, entry.shiftId, open.shiftId].sort());
      for (const r of list) keys33(r, 'held');
      expect(JSON.stringify([one, list])).not.toMatch(/7391\.17|2222\.22|6775\.24|Gate decline words|Gate accept words/);
    }
    const mine = data(await worker.list(g, w.tokens.worker1));
    for (const r of mine) keys33(r, 'workerShift');
    const marks = mine.map((r: any) => [r.shiftId, r.late, r.lateDecisionReason]);
    expect(marks.sort()).toEqual(
      [[own.shiftId, 'declined', 'Gate decline words'], [entry.shiftId, 'accepted', null], [open.shiftId, 'held', null]].sort(),
    );
    expect(mine.find((r: any) => r.shiftId === entry.shiftId).pmClosed).toBe(true);
    expect(JSON.stringify(mine)).not.toMatch(/7391\.17|2222\.22|6775\.24|Gate accept words|"rate|"value/);
  });
});

/** A job with a past assignment that was removed, moved to `closed` or `cancelled` with stated times. */
async function timeline(h: Harness, w: World32, status: 'closed' | 'cancelled') {
  const made = await job(h, w);
  const assignedAt = await msIso(h, -10_000);
  const removedAt = await msIso(h, -5000);
  const assignmentId = await seedAssignment(h, w.companyId, made.jobId, w.worker1.userId, w.ceo.userId, { assignedAt });
  await h.ownerQuery('UPDATE operational.job_assignments SET removed_at = $2, items_until = $2, removed_by = $3 WHERE assignment_id = $1', [assignmentId, removedAt, w.ceo.userId]);
  const completedAt = status === 'closed' ? await msIso(h, -7000) : null;
  const move = (set: string, values: unknown[] = []) => h.ownerQuery(`UPDATE operational.jobs SET ${set} WHERE job_id = $1`, [made.jobId, ...values]);
  await move(`status = 'scheduled'`);
  await move(`status = 'active'`);
  if (status === 'closed') {
    await move(`status = 'pending_closure', completed_at = $2`, [completedAt]);
    await move(`status = 'closed', closed_at = now(), closed_by = $2`, [w.ceo.userId]);
  } else {
    await move(`status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'gate'`, [w.ceo.userId]);
  }
  return { who: { companyId: w.companyId, jobId: made.jobId, workerId: w.worker1.userId, assignmentId }, assignedAt, removedAt, completedAt };
}

describe('G3-173 the flags of a held record', () => {
  it.each(statuses)('G3-173: on a %s job each flag is true exactly in its case', async (status) => {
    const { h, g, w } = await rows.fresh();
    const t = await timeline(h, w, status);
    const cases = [
      ['inside', -9000, -8000, false, false, false],
      ['before the assignment', -11_000, -8000, true, false, false],
      ['after completion only', -8000, -6000, false, false, status === 'closed'],
      ['after the removal too', -8000, -4000, false, true, status === 'closed'],
      // Ends exactly at the removal, and exactly at the completion.
      ['at the removal', -9000, -5000, false, false, status === 'closed'],
      ['at the completion', -9000, -7000, false, false, false],
    ] as const;
    for (const [name, from, to, before, after, completion] of cases) {
      const startedAt = name === 'before the assignment' ? shifted(t.assignedAt, -1000) : shifted(t.assignedAt, from + 10_000);
      const endedAt = shifted(t.assignedAt, to + 10_000);
      const shiftId = await seedHeld(h, { ...t.who, startedAt, endedAt });
      const got = data(await call(g, 'get', `/held-hours/${shiftId}`, w.tokens.ceo));
      expect([name, got.startsBeforeAssignment, got.endsAfterRemoval, got.endsAfterCompletion]).toEqual([name, before, after, completion]);
      expect([name, got.jobStatus, instant(got.assignedAt), instant(got.removedAt)]).toEqual([name, status, instant(t.assignedAt), instant(t.removedAt)]);
      expect([got.completedAt === null ? null : instant(got.completedAt), got.closedAt === null, got.cancelledAt === null]).toEqual(
        status === 'closed' ? [instant(t.completedAt), false, true] : [null, true, false],
      );
    }
  });
});

describe('G3-174 what a held record overlaps', () => {
  it('G3-174: the worker\'s ended and open shifts and other held records that intersect, a declined record as `declined`, once each, never itself, touching or another\'s', async () => {
    const { h, g, w } = await rows.fresh();
    const at = (seconds: number) => shifted(base, seconds);
    const base = await msIso(h, -20_000);
    const closed = finished(w);
    const active = { companyId: w.companyId, jobId: w.jobs.active, workerId: w.worker1.userId, assignmentId: w.assignments.active };
    const subject = await seedHeld(h, { ...closed, startedAt: at(1000), endedAt: at(2000) });
    const endedShift = await seedShift(h, { ...active, startedAt: at(500), endedAt: at(1500) });
    const identical = await seedHeld(h, { ...closed, startedAt: at(1000), endedAt: at(2000) });
    const inside = await seedHeld(h, { ...finished(w, 'cancelled'), startedAt: at(1100), endedAt: at(1200) });
    const openShift = await seedShift(h, { ...active, startedAt: at(1900), endedAt: null });
    // Not listed: touching on either side, another worker's, open from the end on. A declined record is listed (1.1.4).
    await seedShift(h, { ...active, startedAt: at(0), endedAt: at(1000) });
    await seedShift(h, { ...active, startedAt: at(2000), endedAt: at(3000) });
    const declined = await seedHeld(h, { ...closed, startedAt: at(1000), endedAt: at(2000) });
    data(await decide(g, w.tokens.ceo, declined, 'decline'));
    const other = await job(h, w, { status: 'active', workers: [w.worker2.userId] });
    await seedShift(h, { companyId: w.companyId, jobId: other.jobId, workerId: w.worker2.userId, assignmentId: other.assignments[0]!, startedAt: at(1000), endedAt: at(2000) });

    const read = async () => data(await call(g, 'get', `/held-hours/${subject}`, w.tokens.ceo));
    let got = await read();
    for (const o of got.overlaps) keys33(o, 'overlap');
    const list = () => got.overlaps.map((o: any) => [o.shiftId, o.status, o.endedAt === null]).sort();
    expect(list()).toEqual(
      [
        [endedShift, 'ended', false], [identical, 'held', false], [inside, 'held', false], [openShift, 'in_progress', true],
        [declined, 'declined', false],
      ].sort(),
    );
    expect(got.overlapsTruncated).toBe(false);
    expect(got.overlaps.map((o: any) => o.recordedBy.userId)).toEqual(got.overlaps.map(() => w.worker1.userId));
    // Newest first.
    const starts = got.overlaps.map((o: any) => instant(o.startedAt));
    expect(starts).toEqual([...starts].sort((x: number, y: number) => y - x));
    data(await decide(g, w.tokens.ceo, identical, 'accept'));
    got = await read();
    expect(got.overlaps.filter((o: any) => o.shiftId === identical).map((o: any) => o.status)).toEqual(['ended']);
  });

  it('G3-174: hours the CEO declined and a PM types again are held beside the declined record, shown; accepting names nothing for it', async () => {
    const { h, g, w } = await rows.fresh();
    const times = { startedAt: await msIso(h, -20_000), endedAt: await msIso(h, -19_000) };
    const typed = async () => {
      const entry = await handBody(h, w.worker1.userId, times);
      data(await hand(g, w.tokens.pm1, w.jobs.closed, entry), 201);
      return entry.shiftId;
    };
    const refused = await typed();
    data(await decide(g, w.tokens.ceo, refused, 'decline'));
    const again = await typed();
    const got = data(await call(g, 'get', `/held-hours/${again}`, w.tokens.ceo));
    keys33(got, 'heldDetail');
    expect(got.overlaps.map((o: any) => [o.shiftId, o.status, instant(o.startedAt), instant(o.endedAt), o.recordedBy.userId])).toEqual([
      [refused, 'declined', instant(times.startedAt), instant(times.endedAt), w.pm1.userId],
    ]);

    const calls = g.ender.calls.length;
    const accepted = data(await decide(g, w.tokens.ceo, again, 'accept', { reason: 'Gate yes' }));
    expect(accepted.status).toBe('accepted');
    // Nothing had to be confirmed: the port is handed no name.
    expect(g.ender.calls.length).toBe(calls + 1);
    expect([...g.ender.calls.at(-1)!.input.lateAcceptance.confirmedOverlaps]).toEqual([]);
    expect((await stored(h, 'held_shifts', w.companyId, refused))?.status).toBe('declined');
    expect(await stored(h, 'shifts', w.companyId, refused)).toBeUndefined();
  });

  it('G3-174: an open shift that starts where the held record ends is not an overlap; one a millisecond earlier is', async () => {
    const { h, g, w } = await rows.fresh();
    const base = await msIso(h, -20_000);
    const subject = await seedHeld(h, { ...finished(w), startedAt: base, endedAt: shifted(base, 1000) });
    const active = { companyId: w.companyId, jobId: w.jobs.active, workerId: w.worker1.userId, assignmentId: w.assignments.active };
    const open = await seedShift(h, { ...active, startedAt: shifted(base, 1000), endedAt: null });
    const read = async () => data(await call(g, 'get', `/held-hours/${subject}`, w.tokens.ceo)).overlaps.map((o: any) => o.shiftId);
    expect(await read()).toEqual([]);
    await h.ownerQuery(`UPDATE operational.shifts SET status = 'ended', ended_at = started_at + interval '1 second', end_received_at = now() WHERE shift_id = $1`, [open]);
    const second = await seedShift(h, { ...active, startedAt: shifted(base, 999.999), endedAt: null });
    expect(await read()).toEqual([second]);
  });

  it('G3-174: at most 200, newest first, `overlapsTruncated` says there are more', async () => {
    const { h, g, w } = await rows.fresh();
    const base = await msIso(h, -100_000);
    const closed = finished(w);
    const subject = await seedHeld(h, { ...closed, startedAt: base, endedAt: shifted(base, 50_000) });
    const make = async (i: number) => seedShift(h, {
      companyId: w.companyId, jobId: w.jobs.active, workerId: w.worker1.userId, assignmentId: w.assignments.active,
      startedAt: shifted(base, 10 + i * 100), endedAt: shifted(base, 60 + i * 100),
    });
    const ids: string[] = [];
    for (let i = 0; i < 200; i += 1) ids.push(await make(i));
    const read = async () => data(await call(g, 'get', `/held-hours/${subject}`, w.tokens.ceo));
    expect([(await read()).overlaps.length, (await read()).overlapsTruncated]).toEqual([200, false]);
    ids.push(await make(200));
    const got = await read();
    expect([got.overlaps.length, got.overlapsTruncated]).toEqual([200, true]);
    expect(got.overlaps.map((o: any) => o.shiftId)).toEqual(ids.slice(1).reverse());
  });
});
