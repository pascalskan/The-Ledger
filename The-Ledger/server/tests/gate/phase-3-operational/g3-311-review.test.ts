/**
 * The major points of the strength review of part 3.3: price boundaries to the microsecond, a special rate removed
 * before the upload, what an acceptance hands on, repeats against a PM close, the list filters, the assignment choice,
 * the registered types and the amounts that must not be logged. Spec: docs/backend/phases/PHASE-3-operational.md 3.5,
 * 4.6, 4.9, 4.14, 6.3, 7, 8, 9.11, 9.12.
 */
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { seededRuns, waitForLockWaiters } from '../../support/phase1/race.ts';
import { start as send } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER } from '../../support/phase2/seed.ts';
import { withAuditInsertRevoked } from '../../support/unit-helpers.ts';
import { call, everyRow, unchanged } from '../../support/phase3/api.ts';
import { addUser, closer, data } from '../../support/phase3/api-2.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';
import {
  bench33, close, completedBody, decide, endBody, gate33, hand, handBody, instant, job, jobFor, msIso, rateAt, refused33, seedAssignment, seedHeld,
  seedShift, shifted, startBody, stored, profile, who, worker,
} from '../../support/phase3/shifts.ts';
import type { Harness } from '../../support/harness.ts';

const rows = bench33(async (h) => {
  const review = await closer();
  return gate33(h, { operational: { exposeClosurePort: true }, extraModules: [review.module] });
});

async function scene() {
  const at = await rows.fresh();
  const made = await jobFor(at.h, at.w);
  return { ...at, made, mine: who(at.w, made), jobId: made.jobId };
}

const iso = (value: unknown): string => new Date(value as string).toISOString();
/** One microsecond after a time given to the millisecond. */
const after = (ms: string): string => ms.replace(/Z$/, '001Z');

describe('G3-36, 172 the boundaries to the microsecond', () => {
  it.each(['base', 'special'] as const)('G3-36: a %s rate set at the end applies; set one microsecond later it does not', async (kind) => {
    for (const [atTheEnd, wanted] of [[true, 2222.22], [false, 1111.11]] as const) {
      const { h, g, w, jobId } = await scene();
      const endedAt = await msIso(h, -600);
      const on = kind === 'base' ? undefined : jobId;
      await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '1111.11', await msIso(h, -86_400), on);
      await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '2222.22', atTheEnd ? endedAt : after(endedAt), on);
      data(await worker.start(g, w.tokens.worker1, await completedBody(h, jobId, { startedAt: shifted(endedAt, -600), endedAt })), 201);
      expect([atTheEnd, Number(g.ender.calls.at(-1)!.input.rate)]).toEqual([atTheEnd, wanted]);
    }
  });

  it('G3-172: a held record one microsecond over the hour is valued at one second more', async () => {
    const { h, g, w } = await rows.fresh();
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '3600.00', await msIso(h, -86_400));
    const startedAt = await msIso(h, -10_000);
    const late = { companyId: w.companyId, jobId: w.jobs.closed, workerId: w.worker1.userId, assignmentId: w.assignments.closed, startedAt };
    for (const [endedAt, value] of [[shifted(startedAt, 3600), '3600.00'], [after(shifted(startedAt, 3600)), '3601.00']] as const) {
      const shiftId = await seedHeld(h, { ...late, endedAt });
      expect(data(await call(g, 'get', `/held-hours/${shiftId}`, w.tokens.ceo)).value).toBe(value);
    }
  });

  it('G3-171: a special rate removed between the end and the upload still prices the shift', async () => {
    const { h, g, w, jobId } = await scene();
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '5529.07', await msIso(h, -86_400), jobId);
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, null, await msIso(h, -1800), jobId);
    for (const [from, to, rate, source] of [[-7200, -3600, 5529.07, 'job_assignment_override'], [-1200, -600, 7391.17, 'worker_profile']] as const) {
      data(await worker.start(g, w.tokens.worker1, await completedBody(h, jobId, { startedAt: await msIso(h, from), endedAt: await msIso(h, to) })), 201);
      const got = g.ender.calls.at(-1)!.input;
      expect([Number(got.rate), got.rateSource]).toEqual([rate, source]);
    }
  });
});

describe('G3-159, 115 what an acceptance hands on', () => {
  it.each(['own record', 'hand entry'] as const)('G3-159, 115: at acceptance of a %s the port sees the record still held and gets every field; getShiftRecord reads it', async (kind) => {
    const { h, g, w } = await rows.fresh();
    const jobId = w.jobs.closed;
    const byHand = kind === 'hand entry';
    const startedAt = await msIso(h, -7200);
    const endedAt = shifted(startedAt, 3600);
    const body = byHand
      ? await handBody(h, w.worker1.userId, { startedAt, endedAt, breakMinutes: 6, notes: 'Gate late notes' })
      : await completedBody(h, jobId, { startedAt, endedAt, breakMinutes: 6, notes: 'Gate late notes', deviceId: 'gate-late', offlineQueued: true });
    data(await (byHand ? hand(g, w.tokens.pm1, jobId, body) : worker.start(g, w.tokens.worker1, body)), 201);
    const received = (await stored(h, 'held_shifts', w.companyId, body.shiftId))!.received_at;
    const overlaps = [randomUUID()];
    data(await decide(g, w.tokens.ceo, body.shiftId, 'accept', { reason: 'gate', confirmedOverlaps: overlaps }));
    const held = (await stored(h, 'held_shifts', w.companyId, body.shiftId))!;
    const assignment = (await h.ownerQuery<{ assigned_at: Date; removed_at: Date | null }>(
      'SELECT assigned_at, removed_at FROM operational.job_assignments WHERE assignment_id = $1', [w.assignments.closed],
    )).rows[0]!;
    const call1 = g.ender.calls.at(-1)!;
    expect(call1.held).toBe('held');
    const got = call1.input;
    const wanted = {
      shiftId: body.shiftId, jobId, assignmentId: w.assignments.closed, assignedAt: iso(assignment.assigned_at), workerId: w.worker1.userId,
      startedAt, endedAt, breakMinutes: 6, notes: 'Gate late notes', deviceId: byHand ? null : 'gate-late', offlineQueued: !byHand,
      startReceivedAt: iso(received), endReceivedAt: iso(received), pmClosed: byHand, pmClosedBy: byHand ? w.pm1.userId : null,
      pmCloseReason: byHand ? 'Gate hand reason' : null, recordedBy: byHand ? w.pm1.userId : w.worker1.userId,
      removedAt: assignment.removed_at === null ? null : iso(assignment.removed_at), rate: 7391.17, rateCurrency: 'GBP',
      rateSource: 'worker_profile', rateSetBy: w.ceo.userId,
      lateAcceptance: { heldShiftId: body.shiftId, acceptedBy: w.ceo.userId, acceptedAt: iso(held.decided_at), confirmedOverlaps: overlaps },
    };
    const plain = (v: any) => ({
      ...v, rate: Number(v.rate), assignedAt: iso(v.assignedAt), startedAt: iso(v.startedAt), endedAt: iso(v.endedAt),
      startReceivedAt: iso(v.startReceivedAt), endReceivedAt: iso(v.endReceivedAt), removedAt: v.removedAt === null ? null : iso(v.removedAt),
      lateAcceptance: { ...v.lateAcceptance, acceptedAt: iso(v.lateAcceptance.acceptedAt), confirmedOverlaps: [...v.lateAcceptance.confirmedOverlaps] },
    });
    expect(plain(got)).toEqual(wanted);

    const runner = await operationalRunner(h);
    const record = await runner.unit('identity', w.ceo, (uow) => (runner.index as any).getShiftRecord(uow, body.shiftId) as Promise<any>);
    const { rate: _rate, rateCurrency: _currency, lateAcceptance, ...rest } = wanted;
    const { confirmedOverlaps: _ids, ...acceptance } = lateAcceptance;
    expect({
      ...record, assignedAt: iso(record.assignedAt), startedAt: iso(record.startedAt), endedAt: iso(record.endedAt),
      startReceivedAt: iso(record.startReceivedAt), endReceivedAt: iso(record.endReceivedAt),
      removedAt: record.removedAt === null ? null : iso(record.removedAt),
      lateAcceptance: { ...record.lateAcceptance, acceptedAt: iso(record.lateAcceptance.acceptedAt) },
    }).toEqual({ ...rest, lateAcceptance: acceptance });
  });
});

describe('G3-54, 112 repeats against a PM close', () => {
  it('G3-54: a completed record for a shift the PM closed is SHIFT_ALREADY_ENDED, the same times included, and writes nothing', async () => {
    const { h, g, w, mine, jobId } = await scene();
    const startedAt = await msIso(h, -7200);
    const shiftId = await seedShift(h, { ...mine, startedAt, endedAt: null });
    const endedAt = await msIso(h, -3600);
    data(await close(g, w.tokens.pm1, jobId, shiftId, { endedAt, breakMinutes: 0, reason: 'gate' }));
    await unchanged(h, [w.companyId], async () => {
      for (const end of [endedAt, await msIso(h, -1800)]) {
        refused33(await worker.start(g, w.tokens.worker1, await completedBody(h, jobId, { shiftId, startedAt, endedAt: end })), 'SHIFT_ALREADY_ENDED');
      }
    });
  });

  it('G3-112: the close sent again by the job\'s new manager is not the first manager\'s to repeat: PM1 is 403, the CEO\'s repeat is 200', async () => {
    const { h, g, w, mine, jobId } = await scene();
    const shiftId = await seedShift(h, { ...mine, endedAt: null });
    const body = { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' };
    data(await close(g, w.tokens.pm1, jobId, shiftId, body));
    await unchanged(h, [w.companyId], async () => {
      data(await close(g, w.tokens.pm1, jobId, shiftId, body));
      // Another manager, whose job it is not.
      refused33(await close(g, w.tokens.pm2, jobId, shiftId, body), 'FORBIDDEN');
    });
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, w.pm2.userId]);
    await unchanged(h, [w.companyId], async () => {
      refused33(await close(g, w.tokens.pm1, jobId, shiftId, body), 'FORBIDDEN');
      data(await close(g, w.tokens.ceo, jobId, shiftId, body));
    });
  });

  it('G3-58: a record that starts exactly at `completed_at` is refused; one a millisecond before is taken', async () => {
    const { h, g, w, jobId } = await scene();
    const completedAt = await msIso(h, -1800);
    await h.ownerQuery(`UPDATE operational.jobs SET status = 'pending_closure', completed_at = $2 WHERE job_id = $1`, [jobId, completedAt]);
    const record = (startedAt: string) => completedBody(h, jobId, { startedAt, endedAt: shifted(completedAt, 600) });
    await unchanged(h, [w.companyId], async () => refused33(await worker.start(g, w.tokens.worker1, await record(completedAt)), 'INVALID_TRANSITION'));
    data(await worker.start(g, w.tokens.worker1, await record(shifted(completedAt, -0.001))), 201);
  });
});

describe('G3-44, 109 the list filters and what an end keeps', () => {
  it('G3-109: `?status=` on both lists; held and declined records are `ended` in *My shifts* and absent from a job\'s shifts', async () => {
    const { h, g, w, mine, jobId } = await scene();
    const open = await seedShift(h, { ...mine, startedAt: await msIso(h, -100), endedAt: null });
    const ended = await seedShift(h, { ...mine, startedAt: await msIso(h, -9000) });
    const late = { companyId: w.companyId, jobId: w.jobs.closed, workerId: w.worker1.userId, assignmentId: w.assignments.closed };
    const held = await seedHeld(h, { ...late, startedAt: await msIso(h, -20_000) });
    const list = async (path: string, token: string) => (await everyRow(g, path, token, 100)).map((r) => r.shiftId);
    expect(await list('/workers/me/shifts?status=in_progress', w.tokens.worker1)).toEqual([open]);
    expect(await list('/workers/me/shifts?status=ended', w.tokens.worker1)).toEqual([ended, held]);
    expect(await list(`/jobs/${jobId}/shifts?status=in_progress`, w.tokens.pm1)).toEqual([open]);
    expect(await list(`/jobs/${jobId}/shifts?status=ended`, w.tokens.pm1)).toEqual([ended]);
    expect(await list(`/jobs/${w.jobs.closed}/shifts`, w.tokens.ceo)).not.toContain(held);
  });

  it.each([[true, false, true], [false, true, true], [false, false, false]] as const)(
    'G3-44: a start queued %s and an end queued %s make `offlineQueued` %s; an end without a device id keeps the start\'s',
    async (atStart, atEnd, wanted) => {
      const { h, g, w, jobId } = await scene();
      const body = await startBody(h, jobId, { offlineQueued: atStart, deviceId: 'gate-start-device' });
      data(await worker.start(g, w.tokens.worker1, body), 201);
      data(await worker.end(g, w.tokens.worker1, body.shiftId, await endBody(h, { offlineQueued: atEnd })));
      const row = (await stored(h, 'shifts', w.companyId, body.shiftId))!;
      expect([row.offline_queued, row.device_id]).toEqual([wanted, 'gate-start-device']);
      const got = g.ender.calls.at(-1)!.input;
      expect([got.offlineQueued, got.deviceId]).toEqual([wanted, 'gate-start-device']);
    },
  );
});

describe('G3-84 which assignment, again', () => {
  async function reassigned(finishedJob: boolean, current: boolean) {
    const at = await rows.fresh();
    const { h, w } = at;
    const made = await job(h, w, { status: 'active', workers: [] });
    const boundary = await msIso(h, -5000);
    const assign = async (from: string, to?: string) => {
      const id = await seedAssignment(h, w.companyId, made.jobId, w.worker1.userId, w.ceo.userId, { assignedAt: from });
      if (to !== undefined) await h.ownerQuery('UPDATE operational.job_assignments SET removed_at = $2, items_until = $2, removed_by = $3 WHERE assignment_id = $1', [id, to, w.ceo.userId]);
      return id;
    };
    const first = await assign(await msIso(h, -20_000), boundary);
    const second = await assign(current ? boundary : await msIso(h, -4000), current ? undefined : await msIso(h, -3000));
    if (finishedJob) await h.ownerQuery(`UPDATE operational.jobs SET status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = $2, cancellation_reason = 'gate' WHERE job_id = $1`, [made.jobId, w.ceo.userId]);
    return { at, jobId: made.jobId, first, second, boundary };
  }

  it('G3-84: a hand entry that starts inside an earlier assignment takes that one, after a re-assignment', async () => {
    const { at, jobId, first } = await reassigned(false, true);
    const { h, g, w } = at;
    const body = await handBody(h, w.worker1.userId, { startedAt: await msIso(h, -9000), endedAt: await msIso(h, -8000) });
    data(await hand(g, w.tokens.pm1, jobId, body), 201);
    expect((await stored(h, 'shifts', w.companyId, body.shiftId))!.assignment_id).toBe(first);
  });

  it('G3-84: a record that starts exactly at `removed_at` is not inside that assignment', async () => {
    const { at, jobId, first, second, boundary } = await reassigned(false, true);
    const { h, g, w } = at;
    for (const [startedAt, assignment] of [[boundary, second], [shifted(boundary, -0.001), first]] as const) {
      const body = await completedBody(h, jobId, { startedAt, endedAt: shifted(boundary, 600) });
      data(await worker.start(g, w.tokens.worker1, body), 201);
      expect((await stored(h, 'shifts', w.companyId, body.shiftId))!.assignment_id).toBe(assignment);
    }
  });

  it('G3-84: on a finished job with two removed assignments a held record takes the one it started in, else the later', async () => {
    const { at, jobId, first, second } = await reassigned(true, false);
    const { h, g, w } = at;
    for (const [from, assignment] of [[-9000, first], [-3500, second], [-1000, second]] as const) {
      const body = await completedBody(h, jobId, { startedAt: await msIso(h, from), endedAt: await msIso(h, from + 200) });
      data(await worker.start(g, w.tokens.worker1, body), 201);
      expect([from, (await stored(h, 'held_shifts', w.companyId, body.shiftId))!.assignment_id]).toEqual([from, assignment]);
    }
  });
});

describe('G3-174 an overlap typed by a manager', () => {
  it('G3-174: a shift and a held record that a manager typed or closed are listed with the manager as recorder', async () => {
    const { h, g, w, mine } = await scene();
    const startedAt = await msIso(h, -7200);
    const late = { companyId: w.companyId, jobId: w.jobs.closed, workerId: w.worker1.userId, assignmentId: w.assignments.closed, startedAt };
    const subject = await seedHeld(h, late);
    const typed = await seedShift(h, { ...mine, startedAt, recordedBy: w.pm1.userId, pmClosedBy: w.pm1.userId, pmCloseReason: 'gate' });
    const typedHeld = await seedHeld(h, { ...late, recordedBy: w.pm1.userId });
    const got = data(await call(g, 'get', `/held-hours/${subject}`, w.tokens.ceo));
    expect(got.overlaps.map((o: any) => [o.shiftId, o.status, o.recordedBy.userId]).sort()).toEqual(
      [[typed, 'ended', w.pm1.userId], [typedHeld, 'held', w.pm1.userId]].sort(),
    );
  });
});

describe('G3-66 the registered types and events of part 3.3', () => {
  it('G3-66: each is registered to the module, with a job', async () => {
    const { h } = await rows.fresh();
    const { operationalModule } = (await operationalRunner(h)).index;
    const audit = operationalModule.auditEntryTypes ?? [];
    const events = operationalModule.producesEvents ?? [];
    for (const [registered, wanted] of [
      [audit, ['job_activated', 'shift_started', 'shift_ended_timesheet_created', 'shift_pm_closed', 'shift_recorded_manually', 'late_hours_held', 'late_hours_accepted', 'late_hours_declined']],
      [events, ['JobActivated', 'ShiftStarted', 'ShiftEnded']],
    ] as const) {
      expect(wanted.map((type) => [type, registered.find((r) => r.type === type)?.jobRequired])).toEqual(wanted.map((type) => [type, true]));
    }
  });
});

describe('G3-177 setting and approving a rate', () => {
  const amounts = /4242\.42|5151\.51|6161\.61/;
  const places = async (h: Harness, companyId: string, bodies: unknown[]) =>
    [...bodies, ...(await recordedEvents(h, companyId)), ...h.logs.lines()].filter((p) => amounts.test(JSON.stringify(p)));

  it('G3-177: no amount in logs, events or errors when a rate is set or a request approved, a failing audit write included', async () => {
    const { h, g, w, jobId, made } = await scene();
    const { token } = await addUser(h, g, w.companyId, 'ceo');
    h.logs.clear();
    const set = () => call(g, 'post', `/workers/${w.worker1.userId}/rate`, w.tokens.ceo, { rate: '4242.42' });
    const special = () => call(g, 'post', `/jobs/${jobId}/assignments/${made.assignments[0]}/rate`, w.tokens.ceo, { rate: '5151.51' });
    const failures = [await withAuditInsertRevoked(h, async () => set()), await withAuditInsertRevoked(h, async () => special())];
    expect(failures.map((r) => r.status)).toEqual([500, 500]);
    data(await set());
    data(await special());
    const requestId = randomUUID();
    data(await call(g, 'post', '/rate-requests', w.tokens.pm1, { requestId, kind: 'special', jobId, workerId: w.worker1.userId, amount: '6161.61' }), 201);
    const current = (await h.ownerQuery<{ rate_id: string }>('SELECT rate_id FROM operational.worker_rates WHERE worker_id = $1 ORDER BY set_at DESC, seq DESC LIMIT 1', [w.worker1.userId])).rows[0]!.rate_id;
    const row = (await h.ownerQuery<{ job_rate_id: string }>('SELECT job_rate_id FROM operational.job_worker_rates WHERE job_id = $1 ORDER BY set_at DESC, seq DESC LIMIT 1', [jobId])).rows[0]!.job_rate_id;
    const approve = () => call(g, 'post', `/rate-requests/${requestId}/approve`, token, { normalRateId: current, specialRateRowId: row });
    const failed = await withAuditInsertRevoked(h, async () => approve());
    expect(failed.status).toBe(500);
    data(await approve());
    expect(await places(h, w.companyId, [...failures, failed].map((r) => r.body))).toEqual([]);
    // Amounts are values of the rate and request entries only (8).
    const others = (await auditEntries(h, w.companyId)).filter((e) => !/rate/.test(e.entry_type));
    expect(others.filter((e) => amounts.test(JSON.stringify(e)))).toEqual([]);
  });
});

describe('G3-100 a repeat of the close of one\'s own shift', () => {
  it('G3-100: the manager whose shift another closed sends the same close: OWN_PAY, and nothing is written', async () => {
    const { h, g, w } = await rows.fresh();
    await profile(h, w.companyId, w.pm1.userId, w.ceo.userId);
    const made = await job(h, w, { status: 'active', workers: [w.pm1.userId], assignedPmId: w.pm1.userId });
    const shiftId = await seedShift(h, { ...who(w, made), workerId: w.pm1.userId, endedAt: null });
    const body = { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' };
    data(await close(g, w.tokens.ceo, made.jobId, shiftId, body));
    await unchanged(h, [w.companyId], async () => refused33(await close(g, w.tokens.pm1, made.jobId, shiftId, body), 'OWN_PAY'));
  });
});

describe('G3-22 a CEO made a manager while their hand entry waits', () => {
  it('G3-22: the entry on a job another manages is 403 and writes nothing', async () => {
    const { h, g, w, jobId } = await scene();
    const { user, token } = await addUser(h, g, w.companyId, 'ceo');
    const body = await handBody(h, w.worker1.userId);
    // The lock a change of role takes, which the command waits for.
    const hold = await holdThenCommit(h, LOCK_GUARD_AND_USER, [user.userId]);
    let answer: Promise<Response>;
    try {
      answer = send(hand(g, token, jobId, body));
      await waitForLockWaiters(h, 1);
      await hold.commit(["UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [user.userId]]);
    } catch (error) {
      await hold.release();
      throw error;
    }
    expect((await answer).status).toBe(403);
    expect(await stored(h, 'shifts', w.companyId, body.shiftId)).toBeUndefined();
  });
});

describe('G3-81 a stress run with closure, a rate change and a decision', () => {
  it('G3-81: ends, records, a hand entry, pending closure and closing, a rate change and two decisions never deadlock', async () => {
    await seededRuns('G3-81b', 3, async (prng) => {
      const { h, g, w, jobId } = await scene();
      const closing = await job(h, w, { status: 'pending_closure', workers: [w.worker1.userId] });
      await h.ownerQuery(`UPDATE operational.jobs SET completed_at = clock_timestamp() WHERE job_id = $1`, [closing.jobId]);
      const late = { companyId: w.companyId, jobId: w.jobs.closed, workerId: w.worker1.userId, assignmentId: w.assignments.closed };
      const held = await seedHeld(h, late);
      const opened = await startBody(h, jobId);
      data(await worker.start(g, w.tokens.worker1, opened), 201);
      const end = await endBody(h);
      const record = await completedBody(h, jobId);
      const lateRecord = await completedBody(h, closing.jobId, { startedAt: await msIso(h, -7200), endedAt: await msIso(h, -3600) });
      const typed = await handBody(h, w.worker1.userId);
      const ops: Array<() => ReturnType<typeof call>> = [
        () => worker.end(g, w.tokens.worker1, opened.shiftId, end),
        () => worker.start(g, w.tokens.worker1, record),
        () => worker.start(g, w.tokens.worker1, lateRecord),
        () => hand(g, w.tokens.pm1, closing.jobId, typed),
        () => call(g, 'post', `/__close/${closing.jobId}`, w.tokens.ceo, {}),
        () => call(g, 'post', `/jobs/${jobId}/pending-closure`, w.tokens.pm1, {}),
        () => call(g, 'post', `/workers/${w.worker1.userId}/rate`, w.tokens.ceo, { rate: '19.19' }),
        () => decide(g, w.tokens.ceo, held, 'accept'),
        () => decide(g, w.tokens.ceo, held, 'decline'),
      ];
      const got = await Promise.all([...ops].sort(() => prng.next() - 0.5).map((op) => send(op())));
      expect(got.filter((r) => r.status >= 500).map((r) => [r.status, r.body.error?.code])).toEqual([]);
    });
  }, 120_000);
});
