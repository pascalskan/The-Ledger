/**
 * What the independent strength review of part 3.3 found the other rows could not notice: the lists of two workers and
 * two jobs, the pricing moment of a close and of a hand entry, a manager changed while a command waits, every entry and
 * payload whole, and the time checks of the manager's commands. Spec: docs/backend/phases/PHASE-3-operational.md 4.3,
 * 4.6, 4.9, 4.14, 6.3, 7, 8, 9.12.
 */
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start as send } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { call, everyRow, unchanged } from '../../support/phase3/api.ts';
import { addUser, data } from '../../support/phase3/api-2.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { seedAssignment } from '../../support/phase3/part-2.ts';
import {
  bench33, close, completedBody, decide, endBody, finished, hand, handBody, instant, job, mark, msIso, rateAt, refused33, seedDecision, seedHeld,
  seedShift, startBody, stored, who, worker,
} from '../../support/phase3/shifts.ts';

const rows = bench33();
const iso = (value: unknown): string => new Date(value as string).toISOString();

/** Worker1 and worker2 on an `active` job of PM1. */
async function scene(status: 'active' | 'scheduled' = 'active') {
  const at = await rows.fresh();
  const made = await job(at.h, at.w, { status, workers: [at.w.worker1.userId, at.w.worker2.userId] });
  const mine = who(at.w, made);
  const theirs = { ...mine, workerId: at.w.worker2.userId, assignmentId: made.assignments[1]! };
  const second = (await at.g.signIn(at.w.worker2)).accessToken;
  return { ...at, made, jobId: made.jobId, mine, theirs, second };
}
type Scene = Awaited<ReturnType<typeof scene>>;

describe('G3-59, 109 the lists hold exactly their own', () => {
  it('G3-59, 109: each worker\'s shifts and each job\'s shifts, with another worker\'s open, ended, held and declined records beside them', async () => {
    const s = await scene();
    const { h, g, w, mine, theirs } = s;
    await profileOfWorker2(s);
    const other = await job(h, w, { status: 'active', workers: [w.worker1.userId] });
    const elsewhere = who(w, other);
    const late = finished(w);
    const lateTheirs = { ...late, workerId: w.worker2.userId, assignmentId: await lateAssignment(s) };
    const at = async (seconds: number) => ({ startedAt: await msIso(h, seconds) });
    const open = await seedShift(h, { ...mine, ...(await at(-100)), endedAt: null });
    const ended = await seedShift(h, { ...mine, ...(await at(-9000)) });
    const away = await seedShift(h, { ...elsewhere, ...(await at(-9500)) });
    const theirOpen = await seedShift(h, { ...theirs, ...(await at(-200)), endedAt: null });
    const theirEnded = await seedShift(h, { ...theirs, ...(await at(-9100)) });
    const held = await seedHeld(h, { ...late, ...(await at(-20_000)) });
    const declined = await seedHeld(h, { ...late, ...(await at(-30_000)) });
    const theirHeld = await seedHeld(h, { ...lateTheirs, ...(await at(-21_000)) });
    const theirDeclined = await seedHeld(h, { ...lateTheirs, ...(await at(-31_000)) });
    for (const id of [declined, theirDeclined]) await seedDecision(h, w.companyId, id, 'declined', w.ceo.userId);
    const list = async (path: string, token: string) => (await everyRow(g, path, token, 100)).map((r) => r.shiftId);
    expect(await list('/workers/me/shifts', w.tokens.worker1)).toEqual([open, ended, away, held, declined]);
    expect(await list('/workers/me/shifts', s.second)).toEqual([theirOpen, theirEnded, theirHeld, theirDeclined]);
    expect(await list(`/jobs/${s.jobId}/shifts`, w.tokens.pm1)).toEqual([open, theirOpen, ended, theirEnded]);
    expect(await list(`/jobs/${other.jobId}/shifts`, w.tokens.pm1)).toEqual([away]);
  });
});

async function profileOfWorker2({ h, w }: Scene): Promise<void> {
  await h.ownerQuery(
    `INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $3) ON CONFLICT DO NOTHING`,
    [w.companyId, w.worker2.userId, w.ceo.userId],
  );
}
async function lateAssignment({ h, w }: Scene): Promise<string> {
  // A finished job takes no new assignment through the application; the owner adds the one it had.
  return seedAssignment(h, w.companyId, w.jobs.closed, w.worker2.userId, w.ceo.userId);
}

/** A rate of 1111.11 long ago, and 2222.22 by a second CEO half an hour ago: between the end and the receipt. */
async function changedSinceTheEnd({ h, g, w }: { h: Scene['h']; g: Scene['g']; w: Scene['w'] }) {
  await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '1111.11', await msIso(h, -86_400));
  const second = await addUser(h, g, w.companyId, 'ceo');
  await rateAt(h, w.companyId, w.worker1.userId, second.user.userId, '2222.22', await msIso(h, -1800));
}

describe('G3-45, 171 what the port receives, priced at the end', () => {
  it.each(['completed record', 'hand entry', 'PM close'] as const)('G3-45, 171: every field of a %s, with a rate change between its end and its receipt', async (path) => {
    const s = await scene();
    const { h, g, w, jobId, mine } = s;
    await changedSinceTheEnd(s);
    const startedAt = await msIso(h, -7200);
    const endedAt = await msIso(h, -3600);
    let shiftId: string;
    if (path === 'completed record') {
      const body = await completedBody(h, jobId, { startedAt, endedAt, breakMinutes: 3, notes: 'Gate c', deviceId: 'gate-c' });
      shiftId = body.shiftId;
      data(await worker.start(g, w.tokens.worker1, body), 201);
    } else if (path === 'hand entry') {
      const body = await handBody(h, w.worker1.userId, { startedAt, endedAt, breakMinutes: 3, notes: 'Gate c' });
      shiftId = body.shiftId;
      data(await hand(g, w.tokens.pm1, jobId, body), 201);
    } else {
      shiftId = await seedShift(h, { ...mine, startedAt, endedAt: null, notes: 'Gate c', deviceId: 'gate-c' });
      data(await close(g, w.tokens.pm1, jobId, shiftId, { endedAt, breakMinutes: 3, reason: 'Gate close' }));
    }
    const row = (await stored(h, 'shifts', w.companyId, shiftId))!;
    const assigned = (await h.ownerQuery<{ assigned_at: Date }>('SELECT assigned_at FROM operational.job_assignments WHERE assignment_id = $1', [mine.assignmentId])).rows[0]!.assigned_at;
    const got = g.ender.calls.at(-1)!.input;
    const byManager = path !== 'completed record';
    const times = ['assignedAt', 'startedAt', 'endedAt', 'startReceivedAt', 'endReceivedAt'] as const;
    expect({ ...got, rate: Number(got.rate), ...Object.fromEntries(times.map((t) => [t, iso(got[t])])) }).toEqual({
      shiftId, jobId, assignmentId: mine.assignmentId, assignedAt: iso(assigned), workerId: w.worker1.userId, startedAt, endedAt, breakMinutes: 3,
      notes: 'Gate c', deviceId: path === 'hand entry' ? null : 'gate-c', offlineQueued: false, startReceivedAt: iso(row.start_received_at),
      endReceivedAt: iso(row.end_received_at), pmClosed: byManager, pmClosedBy: byManager ? w.pm1.userId : null,
      pmCloseReason: path === 'PM close' ? 'Gate close' : path === 'hand entry' ? 'Gate hand reason' : null,
      recordedBy: path === 'hand entry' ? w.pm1.userId : w.worker1.userId, removedAt: null, rate: 1111.11, rateCurrency: 'GBP',
      rateSource: 'worker_profile', rateSetBy: w.ceo.userId, lateAcceptance: null,
    });
  });

  it('G3-171, 172: a held record with a rate change between its end and its receipt is priced at its end, in the detail and at acceptance', async () => {
    const at = await rows.fresh();
    const { h, g, w } = at;
    await changedSinceTheEnd(at);
    const startedAt = await msIso(h, -7200);
    const body = await completedBody(h, w.jobs.closed, { startedAt, endedAt: new Date(instant(startedAt) + 3_600_000).toISOString() });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    const got = data(await call(g, 'get', `/held-hours/${body.shiftId}`, w.tokens.ceo));
    // The view names no setter (6.3); the port does, below.
    expect([got.rate, got.value, got.rateSource]).toEqual(['1111.11', '1111.11', 'worker_profile']);
    data(await decide(g, w.tokens.ceo, body.shiftId, 'accept'));
    const sent = g.ender.calls.at(-1)!.input;
    expect([Number(sent.rate), sent.rateSource, sent.rateSetBy]).toEqual([1111.11, 'worker_profile', w.ceo.userId]);
  });
});

describe('G3-22 the job\'s manager changes while a command waits for the job', () => {
  it.each(['hand entry', 'PM close'] as const)('G3-22: PM1\'s %s, waiting on the job while it goes to PM2, is 403 and writes nothing', async (path) => {
    const s = await scene();
    const { h, g, w, jobId, mine } = s;
    const shiftId = await seedShift(h, { ...mine, endedAt: null });
    const body = await handBody(h, w.worker2.userId);
    const closeWith = { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' };
    const written = async () => [
      (await h.ownerQuery('SELECT t::text AS row FROM operational.shifts t WHERE company_id = $1 ORDER BY 1', [w.companyId])).rows,
      (await h.ownerQuery('SELECT t::text AS row FROM operational.shift_keys t WHERE company_id = $1 ORDER BY 1', [w.companyId])).rows,
      (await auditEntries(h, w.companyId)).length,
      (await recordedEvents(h, w.companyId)).length,
    ];
    const before = await written();
    const hold = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE', [jobId]);
    let answer: Promise<Response>;
    try {
      answer = send(path === 'hand entry' ? hand(g, w.tokens.pm1, jobId, body) : close(g, w.tokens.pm1, jobId, shiftId, closeWith));
      await waitForLockWaiters(h, 1);
      await hold.commit(['UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, w.pm2.userId]]);
    } catch (error) {
      await hold.release();
      throw error;
    }
    refused33(await answer, 'FORBIDDEN');
    expect(await written()).toEqual(before);
  });
});

describe('G3-66 every entry and every payload, whole', () => {
  const refs = async ({ h }: Scene, jobId: string) =>
    (await h.ownerQuery<{ site_id: string; client_id: string }>('SELECT site_id, client_id FROM operational.jobs WHERE job_id = $1', [jobId])).rows[0]!;

  async function expectations(s: Scene, jobId: string, shiftId: string, actor: { userId: string }, role: 'worker' | 'pm' | 'ceo') {
    const { site_id, client_id } = await refs(s, jobId);
    const entry = (entry_type: string, new_value: unknown, more: Record<string, unknown> = {}) => ({
      entry_type, actor_id: actor.userId, actor_role: role, source_object_type: 'Shift', source_object_id: shiftId, destination_object_type: null,
      destination_object_id: null, job_id: jobId, site_id, client_id, previous_value: null, new_value, metadata: {}, ...more,
    });
    const event = (event_type: string, payload: unknown, more: Record<string, unknown> = {}) => ({
      event_type, source_module: 'operational', actor_id: actor.userId, source_object_type: 'Shift', source_object_id: shiftId, job_id: jobId,
      payload, ...more,
    });
    return { entry, event };
  }
  /** The entries without the platform's `requestId`, which every entry of a request carries. */
  const entries = async (trail: { audit(): Promise<Array<{ entry_type: string; metadata: Record<string, unknown> }>> }) =>
    (await trail.audit()).map((e) => {
      const { requestId, ...metadata } = e.metadata;
      expect(typeof requestId).toBe('string');
      return { ...e, metadata };
    });
  const sorted = <T>(list: T[], key: (item: T) => string): T[] => [...list].sort((x, y) => key(x).localeCompare(key(y)));
  const timesheet = (s: Scene) => ({ destination_object_type: 'Timesheet', destination_object_id: s.g.ender.made.at(-1)! });

  it('G3-66: a first start on a scheduled job, then its end', async () => {
    const s = await scene('scheduled');
    const { h, g, w, jobId } = s;
    const startedAt = await msIso(h, -3600);
    const body = await startBody(h, jobId, { startedAt, offlineQueued: true });
    let trail = await mark(h, w.companyId);
    data(await worker.start(g, w.tokens.worker1, body), 201);
    let { entry, event } = await expectations(s, jobId, body.shiftId, w.worker1, 'worker');
    expect(sorted(await entries(trail), (e) => e.entry_type)).toEqual([
      entry('job_activated', { status: 'active' }, { source_object_type: 'Job', source_object_id: jobId, previous_value: { status: 'scheduled' } }),
      entry('shift_started', { startedAt, offlineQueued: true }),
    ]);
    expect(await trail.events()).toEqual([
      event('JobActivated', { jobId, shiftId: body.shiftId }, { source_object_type: 'Job', source_object_id: jobId }),
      event('ShiftStarted', { shiftId: body.shiftId, jobId, workerId: w.worker1.userId, startedAt }),
    ]);
    const end = await endBody(h, { breakMinutes: 2 });
    trail = await mark(h, w.companyId);
    data(await worker.end(g, w.tokens.worker1, body.shiftId, end));
    ({ entry, event } = await expectations(s, jobId, body.shiftId, w.worker1, 'worker'));
    expect(await entries(trail)).toEqual([entry('shift_ended_timesheet_created', { endedAt: end.endedAt, breakMinutes: 2, pmClosed: false }, timesheet(s))]);
    expect(await trail.events()).toEqual([
      event('ShiftEnded', { shiftId: body.shiftId, jobId, workerId: w.worker1.userId, startedAt, endedAt: end.endedAt, pmClosed: false }),
    ]);
  });

  it('G3-66: a PM close', async () => {
    const s = await scene();
    const { h, g, w, jobId, mine } = s;
    const startedAt = await msIso(h, -3600);
    const shiftId = await seedShift(h, { ...mine, startedAt, endedAt: null });
    const endedAt = await msIso(h, -60);
    const trail = await mark(h, w.companyId);
    data(await close(g, w.tokens.pm1, jobId, shiftId, { endedAt, breakMinutes: 5, reason: 'Gate close' }));
    const { entry, event } = await expectations(s, jobId, shiftId, w.pm1, 'pm');
    expect(sorted(await entries(trail), (e) => e.entry_type)).toEqual([
      entry('shift_ended_timesheet_created', { endedAt, breakMinutes: 5, pmClosed: true }, timesheet(s)),
      entry('shift_pm_closed', { endedAt, breakMinutes: 5 }),
    ]);
    expect(await trail.events()).toEqual([event('ShiftEnded', { shiftId, jobId, workerId: w.worker1.userId, startedAt, endedAt, pmClosed: true })]);
  });

  it.each(['completed record', 'hand entry'] as const)('G3-66: a %s', async (path) => {
    const s = await scene();
    const { h, g, w, jobId } = s;
    const startedAt = await msIso(h, -7200);
    const endedAt = await msIso(h, -3600);
    const byHand = path === 'hand entry';
    const body = byHand
      ? await handBody(h, w.worker1.userId, { startedAt, endedAt, breakMinutes: 4 })
      : await completedBody(h, jobId, { startedAt, endedAt, breakMinutes: 4 });
    const trail = await mark(h, w.companyId);
    data(await (byHand ? hand(g, w.tokens.pm1, jobId, body) : worker.start(g, w.tokens.worker1, body)), 201);
    const { entry, event } = await expectations(s, jobId, body.shiftId, byHand ? w.pm1 : w.worker1, byHand ? 'pm' : 'worker');
    expect(sorted(await entries(trail), (e) => e.entry_type)).toEqual([
      entry('shift_ended_timesheet_created', { endedAt, breakMinutes: 4, pmClosed: byHand }, timesheet(s)),
      byHand ? entry('shift_recorded_manually', { startedAt, endedAt, breakMinutes: 4 }) : entry('shift_started', { startedAt, offlineQueued: false }),
    ]);
    expect(await trail.events()).toEqual([event('ShiftEnded', { shiftId: body.shiftId, jobId, workerId: w.worker1.userId, startedAt, endedAt, pmClosed: byHand })]);
  });

  it.each(['own record', 'hand entry'] as const)('G3-66: held hours of a %s, then accepted', async (kind) => {
    const s = await scene();
    const { h, g, w } = s;
    const jobId = w.jobs.closed;
    const startedAt = await msIso(h, -7200);
    const endedAt = await msIso(h, -3600);
    const byHand = kind === 'hand entry';
    const body = byHand
      ? await handBody(h, w.worker1.userId, { startedAt, endedAt, breakMinutes: 4 })
      : await completedBody(h, jobId, { startedAt, endedAt, breakMinutes: 4 });
    const typist = byHand ? w.pm1 : w.worker1;
    const values = (status: string) => ({ workerId: w.worker1.userId, startedAt, endedAt, breakMinutes: 4, status });
    const metadata = { recordedBy: typist.userId };
    let trail = await mark(h, w.companyId);
    data(await (byHand ? hand(g, w.tokens.pm1, jobId, body) : worker.start(g, w.tokens.worker1, body)), 201);
    let { entry, event } = await expectations(s, jobId, body.shiftId, typist, byHand ? 'pm' : 'worker');
    expect(await entries(trail)).toEqual([entry('late_hours_held', values('held'), { metadata })]);
    expect(await trail.events()).toEqual([]);
    trail = await mark(h, w.companyId);
    data(await decide(g, w.tokens.ceo, body.shiftId, 'accept'));
    ({ entry, event } = await expectations(s, jobId, body.shiftId, w.ceo, 'ceo'));
    expect(sorted(await entries(trail), (e) => e.entry_type)).toEqual([
      entry('late_hours_accepted', values('accepted'), { previous_value: { status: 'held' }, metadata }),
      entry('shift_ended_timesheet_created', { endedAt, breakMinutes: 4, pmClosed: byHand }, { ...timesheet(s), metadata }),
      byHand
        ? entry('shift_recorded_manually', { startedAt, endedAt, breakMinutes: 4 }, { metadata })
        : entry('shift_started', { startedAt, offlineQueued: false }, { metadata }),
    ]);
    expect(await trail.events()).toEqual([event('ShiftEnded', { shiftId: body.shiftId, jobId, workerId: w.worker1.userId, startedAt, endedAt, pmClosed: byHand })]);
  });

  it('G3-66: held hours declined', async () => {
    const s = await scene();
    const { h, g, w } = s;
    const jobId = w.jobs.closed;
    const startedAt = await msIso(h, -7200);
    const endedAt = await msIso(h, -3600);
    const body = await completedBody(h, jobId, { startedAt, endedAt });
    data(await worker.start(g, w.tokens.worker1, body), 201);
    const trail = await mark(h, w.companyId);
    data(await decide(g, w.tokens.ceo, body.shiftId, 'decline'));
    const { entry } = await expectations(s, jobId, body.shiftId, w.ceo, 'ceo');
    expect(await entries(trail)).toEqual([
      entry('late_hours_declined', { workerId: w.worker1.userId, startedAt, endedAt, breakMinutes: 0, status: 'declined' }, {
        previous_value: { status: 'held' }, metadata: { recordedBy: w.worker1.userId },
      }),
    ]);
    expect(await trail.events()).toEqual([]);
  });
});

describe('G3-52, 157 the time checks of the manager\'s commands', () => {
  const bad = async (h: Scene['h'], from?: string): Promise<Array<[string, Record<string, unknown>, 'TIME_IN_FUTURE' | 'INVALID_INTERVAL']>> => {
    const startedAt = from ?? (await msIso(h, -3600));
    const at = (seconds: number) => new Date(instant(startedAt) + seconds * 1000).toISOString();
    return [
      ['an end six minutes ahead', { startedAt, endedAt: await msIso(h, 360) }, 'TIME_IN_FUTURE'],
      ['an end before the start', { startedAt, endedAt: at(-1) }, 'INVALID_INTERVAL'],
      ['an end at the start', { startedAt, endedAt: startedAt }, 'INVALID_INTERVAL'],
      ['a break as long as the shift', { startedAt, endedAt: at(600), breakMinutes: 10 }, 'INVALID_INTERVAL'],
    ];
  };

  it.each(['an open job', 'a finished job'] as const)('G3-52, 157: a hand entry on %s', async (where) => {
    const s = await scene();
    const { h, g, w } = s;
    const jobId = where === 'an open job' ? s.jobId : w.jobs.closed;
    await unchanged(h, [w.companyId], async () => {
      for (const [what, times, code] of await bad(h)) {
        refused33(await hand(g, w.tokens.pm1, jobId, await handBody(h, w.worker1.userId, times)), code, what);
      }
    });
  });

  it('G3-52: a close', async () => {
    const s = await scene();
    const { h, g, w, jobId, mine } = s;
    const startedAt = await msIso(h, -3600);
    const shiftId = await seedShift(h, { ...mine, startedAt, endedAt: null });
    await unchanged(h, [w.companyId], async () => {
      for (const [what, times, code] of await bad(h, startedAt)) {
        const { endedAt, breakMinutes = 0 } = times;
        refused33(await close(g, w.tokens.pm1, jobId, shiftId, { endedAt, breakMinutes, reason: `gate ${randomUUID()}` }), code, what);
      }
    });
  });
});
