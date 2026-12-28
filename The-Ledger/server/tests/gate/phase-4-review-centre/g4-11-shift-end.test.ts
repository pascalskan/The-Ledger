/**
 * G4-11, 12, 14, 15 and 16: a shift end makes a timesheet, through the REAL chain. Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 3.3, 3.4, 4.5, 4.8, 7, 8 and 9.3. Jobs M1b and M1c.
 *
 * The refusals and the Operational rows of each path are Phase 3's (G3-4x); this file asks what the Review Centre adds.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { at, reviewGate, seedScene, signIn, type Scene } from '../../support/phase4/app.ts';
import { submissionsOf } from '../../support/phase4/seeds.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { seedUser } from '../../support/users.ts';
import { moveJob, seedAssignment, seedJob } from '../../support/phase3/part-2.ts';
import { close, hand, mark, msIso, rateAt, stored, worker } from '../../support/phase3/shifts.ts';

let h: Harness;
let g: Gate;
let s: Scene;
let t: { ceo: string; pm1: string; worker1: string; worker2: string };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await reviewGate(h);
  s = await seedScene(h, { rate1: '18.00', rate2: '10.01' });
  const [ceo, pm1, worker1, worker2] = await signIn(g, [s.ceo, s.pm1, s.worker1, s.worker2]);
  t = { ceo: ceo!, pm1: pm1!, worker1: worker1!, worker2: worker2! };
});
afterAll(async () => {
  await h?.close();
});

const ms = (value: unknown): number | null => (value === null ? null : new Date(value as string).getTime());
const ok = (res: { status: number; body: any }, label: string) => expect([label, [200, 201].includes(res.status), res.body?.error]).toEqual([label, true, undefined]);

const interval = (from: number, seconds: number) => ({ startedAt: at(s, from), endedAt: at(s, from + seconds) });
const completed = (jobId: string, from: number, seconds: number, more: Record<string, unknown> = {}) => ({
  shiftId: randomUUID(), jobId, ...interval(from, seconds), breakMinutes: 0, offlineQueued: false, ...more,
});
const started = (jobId: string, from: number) => ({ shiftId: randomUUID(), jobId, startedAt: at(s, from), offlineQueued: false });
const ended = (from: number, more: Record<string, unknown> = {}) => ({ endedAt: at(s, from), breakMinutes: 0, offlineQueued: false, ...more });

/** The one submission of a shift. */
async function one(shiftId: string): Promise<Record<string, any>> {
  const found = await submissionsOf(h, s.companyId, shiftId);
  expect(found.length, `submissions of ${shiftId}`).toBe(1);
  return found[0]!;
}

/** Every value of an audit entry's JSON, however it is nested. */
const leaves = (value: unknown): unknown[] => (value !== null && typeof value === 'object' ? Object.values(value).flatMap(leaves) : [value]);

/** The submission is the shift, priced, and the records of the unit name it. */
async function timesheetOfShift(shiftId: string, workerId: string, trail: Awaited<ReturnType<typeof mark>>, label: string): Promise<void> {
  const shift = (await stored(h, 'shifts', s.companyId, shiftId))!;
  const made = await one(shiftId);
  const { header, timesheet, pricing } = made;
  expect([label, header.submission_type, header.status, header.job_id, header.submitter_id, header.requires_ceo, header.captured_at, header.rejected_submission_ref]).toEqual([
    label, 'timesheet', 'pending_review', shift.job_id, workerId, false, null, null,
  ]);
  expect([label, header.offline_queued, header.device_id]).toEqual([label, shift.offline_queued, shift.device_id]);
  const seconds = Math.max(1, Math.ceil((shift.ended_at.getTime() - shift.started_at.getTime()) / 1000) - shift.break_minutes * 60);
  expect([
    label, timesheet.worker_id, timesheet.assignment_id, ms(timesheet.started_at), ms(timesheet.ended_at), timesheet.break_minutes, Number(timesheet.worked_seconds),
    timesheet.notes, timesheet.pm_closed, timesheet.pm_closed_by, timesheet.pm_close_reason, timesheet.recorded_by, timesheet.removed_at, timesheet.held_shift_id,
  ]).toEqual([
    label, workerId, shift.assignment_id, shift.started_at.getTime(), shift.ended_at.getTime(), shift.break_minutes, seconds, shift.notes, shift.pm_closed,
    shift.pm_closed_by, shift.pm_close_reason, shift.recorded_by, null, null,
  ]);
  expect([label, ms(timesheet.start_received_at), ms(timesheet.end_received_at)]).toEqual([label, shift.start_received_at?.getTime() ?? expect.anything(), shift.end_received_at.getTime()]);
  const rate = workerId === s.worker1.userId ? '18.00' : '10.01';
  const gross = (await h.ownerQuery<{ v: string }>('SELECT round($1::numeric * $2::bigint / 3600, 2)::text AS v', [rate, seconds])).rows[0]!.v;
  expect([label, made.rate, made.gross, pricing.rate_currency, pricing.rate_source, pricing.rate_set_by, Number(pricing.billable_seconds), pricing.billable_adjustment_reason]).toEqual([
    label, rate, gross, 'GBP', 'worker_profile', s.ceo.userId, seconds, null,
  ]);

  const id = header.submission_id as string;
  const audit = await trail.audit();
  const named = audit.find((e) => e.entry_type === 'shift_ended_timesheet_created');
  expect([label, named?.destination_object_type, named?.destination_object_id]).toEqual([label, 'Timesheet', id]);
  for (const type of ['timesheet_pending_review', 'submission_pending_review']) {
    const entries = audit.filter((e) => e.entry_type === type);
    expect([label, type, entries.length]).toEqual([label, type, 1]);
    const entry = entries[0]!;
    expect([label, type, entry.source_object_type, entry.source_object_id, entry.job_id, entry.previous_value]).toEqual([label, type, 'Timesheet', id, shift.job_id, null]);
    // 8 names the values; the key names are those of the built entries.
    if (type === 'timesheet_pending_review') {
      const value = entry.new_value as Record<string, unknown>;
      expect([label, ms(value.startedAt), ms(value.endedAt)]).toEqual([label, shift.started_at.getTime(), shift.ended_at.getTime()]);
      expect(value, label).toMatchObject({
        status: 'pending_review', breakMinutes: shift.break_minutes, workedSeconds: seconds, rate, rateCurrency: 'GBP',
        rateSource: 'worker_profile', pmClosed: shift.pm_closed,
      });
      // The three flags, none set on these paths; their keys are not named to this file.
      expect([label, leaves(value).filter((v) => v === false).length >= (shift.pm_closed ? 3 : 4)]).toEqual([label, true]);
    } else {
      expect(entry.new_value, label).toMatchObject({ status: 'pending_review', submissionType: 'timesheet', requiresCeo: false });
    }
    // 8: rates appear only in timesheet entries.
    expect([label, type, JSON.stringify(entry.new_value).includes(rate)]).toEqual([label, type, type === 'timesheet_pending_review']);
  }
  const reference = await h.ownerQuery<{ v: string }>(
    `SELECT external_reference AS v FROM audit.audit_entries WHERE company_id = $1 AND source_object_id = $2`,
    [s.companyId, id],
  );
  expect([label, reference.rows.map((r) => r.v)]).toEqual([label, [shift.job_id, shift.job_id]]);
  const events = (await trail.events()).filter((e) => e.event_type === 'TimesheetSubmitted');
  expect([label, events.map((e) => [e.source_module, e.source_object_type, e.source_object_id, e.job_id, e.payload])]).toEqual([
    label, [['review_centre', 'Timesheet', id, shift.job_id, { submissionId: id, jobId: shift.job_id, submitterId: workerId, requiresCeo: false }]],
  ]);
}

describe('G4-11 every way a shift ends', () => {
  it('G4-11: start and end by the worker: one pending timesheet and price', async () => {
    const body = started(s.j1, 1000);
    ok(await worker.start(g, t.worker1, body), 'start');
    expect(await submissionsOf(h, s.companyId, body.shiftId)).toEqual([]);
    const trail = await mark(h, s.companyId);
    ok(await worker.end(g, t.worker1, body.shiftId, ended(4600, { notes: 'Gate end note', deviceId: 'gate-device' })), 'end');
    await timesheetOfShift(body.shiftId, s.worker1.userId, trail, 'worker end');
  });

  it('G4-11: a PM close', async () => {
    const body = started(s.j1, 11_000);
    ok(await worker.start(g, t.worker1, body), 'start');
    const trail = await mark(h, s.companyId);
    ok(await close(g, t.pm1, s.j1, body.shiftId, { endedAt: at(s, 14_600), breakMinutes: 5, reason: 'Gate close reason' }), 'close');
    await timesheetOfShift(body.shiftId, s.worker1.userId, trail, 'PM close');
  });

  it('G4-11: a completed record', async () => {
    const body = completed(s.j1, 21_000, 3600, { offlineQueued: true, deviceId: 'gate-offline' });
    const trail = await mark(h, s.companyId);
    ok(await worker.start(g, t.worker1, body), 'completed');
    await timesheetOfShift(body.shiftId, s.worker1.userId, trail, 'completed record');
    expect((await one(body.shiftId)).header.offline_queued).toBe(true);
  });

  it('G4-11: a hand entry', async () => {
    const body = { shiftId: randomUUID(), workerId: s.worker1.userId, ...interval(31_000, 3600), breakMinutes: 0, reason: 'Gate hand reason' };
    const trail = await mark(h, s.companyId);
    ok(await hand(g, t.pm1, s.j1, body), 'hand');
    await timesheetOfShift(body.shiftId, s.worker1.userId, trail, 'hand entry');
  });
});

describe('G4-12 no rule at shift end is stricter than the shift', () => {
  const CASES: Array<[string, number, number, number]> = [
    ['1 millisecond', 0.001, 0, 1],
    ['30 seconds', 30, 0, 30],
    ['90.5 seconds', 90.5, 0, 91],
    ['90.2 seconds, a fraction under a half', 90.2, 0, 91],
    ['a break one second short of the duration', 601, 10, 1],
    ['half a second more than the break', 600.5, 10, 1],
  ];

  it.each(CASES.map((c, n) => [...c, n] as const))('G4-12: %s is accepted and stored, rounded up to whole seconds', async (label, seconds, breakMinutes, worked, n) => {
    const body = completed(s.j1, 41_000 + n * 1000, seconds, { breakMinutes });
    ok(await worker.start(g, t.worker1, body), label);
    const made = await one(body.shiftId);
    expect([label, Number(made.timesheet.worked_seconds), Number(made.pricing.billable_seconds)]).toEqual([label, worked, worked]);
  });
});

describe('G4-14 one timesheet a shift', () => {
  /** Timesheet entries, header entries and events of the one submission of the shift. */
  const count = async (shiftId: string): Promise<number[]> => {
    const entries = await auditEntries(h, s.companyId);
    const events = await recordedEvents(h, s.companyId);
    const id = (await one(shiftId)).header.submission_id;
    return [
      ...['timesheet_pending_review', 'submission_pending_review'].map((t) => entries.filter((e) => e.entry_type === t && e.source_object_id === id).length),
      events.filter((e) => e.event_type === 'TimesheetSubmitted' && e.source_object_id === id).length,
    ];
  };

  it('G4-14: a repeated end adds nothing', async () => {
    const body = started(s.j1, 51_000);
    ok(await worker.start(g, t.worker1, body), 'start');
    const end = ended(54_600);
    ok(await worker.end(g, t.worker1, body.shiftId, end), 'end');
    ok(await worker.end(g, t.worker1, body.shiftId, end), 'repeat');
    expect(await count(body.shiftId)).toEqual([1, 1, 1]);
  });

  const atOnce = async (from: number, second: (shiftId: string, end: ReturnType<typeof ended>) => PromiseLike<{ status: number; body?: any }>) => {
    const body = started(s.j1, from);
    ok(await worker.start(g, t.worker1, body), 'start');
    const end = ended(from + 3600);
    const held = await holdRowLock(h, 'SELECT 1 FROM operational.shifts WHERE shift_id = $1 FOR NO KEY UPDATE', [body.shiftId]);
    let answers: Promise<Array<{ status: number; body?: any }>>;
    try {
      answers = Promise.all([worker.end(g, t.worker1, body.shiftId, end).then((r) => r), Promise.resolve(second(body.shiftId, end))]);
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    const got = await answers;
    const statuses = got.map((r) => r.status);
    expect(got.filter((r) => r.status === 409).map((r) => r.body?.error?.code).filter((c) => c !== 'SHIFT_ALREADY_ENDED')).toEqual([]);
    // One wins; the other is told the same or "already ended".
    expect(statuses.every((st) => [200, 201, 409].includes(st)) && statuses.some((st) => st < 300), String(statuses)).toBe(true);
    expect(await count(body.shiftId)).toEqual([1, 1, 1]);
  };

  it('G4-14: a completed record that ends a shift already open makes one timesheet of it', async () => {
    const body = started(s.j1, 91_000);
    ok(await worker.start(g, t.worker1, body), 'start');
    const trail = await mark(h, s.companyId);
    ok(await worker.start(g, t.worker1, { ...body, ...ended(94_600) }), 'completed record');
    await timesheetOfShift(body.shiftId, s.worker1.userId, trail, 'completed record of an open shift');
    expect(await count(body.shiftId)).toEqual([1, 1, 1]);
  });

  it('G4-14: two different ends of one shift at once make one timesheet, of the end that was stored', async () => {
    const body = started(s.j1, 96_000);
    ok(await worker.start(g, t.worker1, body), 'start');
    const ends = [99_600, 99_000];
    const held = await holdRowLock(h, 'SELECT 1 FROM operational.shifts WHERE shift_id = $1 FOR NO KEY UPDATE', [body.shiftId]);
    let answers: Promise<Array<{ status: number; body?: any }>>;
    try {
      answers = Promise.all(ends.map((to) => worker.end(g, t.worker1, body.shiftId, ended(to)).then((r) => r)));
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    const got = await answers;
    expect(got.map((r) => String(r.status === 409 ? r.body?.error?.code : r.status)).sort()).toEqual(['200', 'SHIFT_ALREADY_ENDED']);
    expect(await count(body.shiftId)).toEqual([1, 1, 1]);
    const winner = ms(at(s, ends[got[0]!.status === 200 ? 0 : 1]!));
    const shift = (await stored(h, 'shifts', s.companyId, body.shiftId))!;
    expect([ms((await one(body.shiftId)).timesheet.ended_at), shift.ended_at.getTime()]).toEqual([winner, winner]);
  });

  it('G4-14: the same end twice at once makes one timesheet', async () => {
    await atOnce(61_000, (shiftId, end) => worker.end(g, t.worker1, shiftId, end));
  });

  it('G4-14: a worker end and a PM close at once make one timesheet', async () => {
    await atOnce(71_000, (shiftId, end) => close(g, t.pm1, s.j1, shiftId, { endedAt: end.endedAt, breakMinutes: 0, reason: 'Gate close reason' }));
  });
});

describe('G4-15 the price is frozen at the shift end', () => {
  it('G4-15: half a penny rounds up, and a later rate changes nothing stored', async () => {
    // 10.01 an hour for 1800 seconds is 5.005.
    const body = completed(s.j1, 81_000, 1800);
    ok(await worker.start(g, t.worker2, body), 'completed');
    const before = await one(body.shiftId);
    expect([before.rate, before.gross]).toEqual(['10.01', '5.01']);
    await h.ownerQuery(
      `INSERT INTO operational.worker_rates (company_id, rate_id, worker_id, rate, rate_currency, set_by) VALUES ($1, $2, $3, '99.00', 'GBP', $4)`,
      [s.companyId, randomUUID(), s.worker2.userId, s.ceo.userId],
    );
    ok(await worker.start(g, t.worker2, body), 'replay after the change');
    const after = await one(body.shiftId);
    expect([after.rate, after.gross, after.pricing]).toEqual(['10.01', '5.01', before.pricing]);
  });
});

describe('G4-15 an override rate', () => {
  it('G4-11, G4-15: a shift on an assignment with a special rate is priced by it, from its source and by who set it', async () => {
    // Another CEO sets it, so that the base rate's setter cannot pass for this one.
    const second = await seedUser(h, { companyId: s.companyId, role: 'ceo' });
    const jobId = await seedJob(h, s.companyId, { clientId: s.clientId, siteId: s.siteId, createdBy: s.ceo.userId, assignedPmId: s.pm1.userId, status: 'draft' });
    await seedAssignment(h, s.companyId, jobId, s.worker1.userId, s.ceo.userId, { assignedAt: at(s, -86400) });
    for (const status of ['scheduled', 'active'] as const) await moveJob(h, s.companyId, jobId, status, s.ceo.userId);
    await rateAt(h, s.companyId, s.worker1.userId, second.userId, '23.45', at(s, -86400), jobId);
    const body = completed(jobId, 85_000, 3600);
    ok(await worker.start(g, t.worker1, body), 'completed');
    const made = await one(body.shiftId);
    expect([made.rate, made.gross, made.pricing.rate_source, made.pricing.rate_set_by]).toEqual(['23.45', '23.45', 'job_assignment_override', second.userId]);
  });
});

describe('G4-16 flags are stored, never refusals', () => {
  const flags = async (shiftId: string) => {
    const { timesheet, header } = await one(shiftId);
    const stored = [timesheet.starts_before_assignment, timesheet.ends_after_removal, timesheet.ends_after_completion];
    // The audit entry says the same of each flag.
    const entry = (await auditEntries(h, s.companyId)).find((e) => e.entry_type === 'timesheet_pending_review' && e.source_object_id === header.submission_id);
    const said = entry?.new_value as Record<string, unknown> | undefined;
    expect([said?.startsBeforeAssignment, said?.endsAfterRemoval, said?.endsAfterCompletion]).toEqual(stored);
    return stored;
  };
  const newJob = async (assignedAt?: string) => {
    const jobId = await seedJob(h, s.companyId, { clientId: s.clientId, siteId: s.siteId, createdBy: s.ceo.userId, assignedPmId: s.pm1.userId, status: 'draft' });
    const assignmentId = await seedAssignment(h, s.companyId, jobId, s.worker1.userId, s.ceo.userId, { assignedAt });
    for (const status of ['scheduled', 'active'] as const) await moveJob(h, s.companyId, jobId, status, s.ceo.userId);
    return { jobId, assignmentId };
  };
  const long = () => at(s, -86400);
  /** The stored removal is the assignment's own. */
  const removalOf = async (shiftId: string, assignmentId: string) => {
    const found = await h.ownerQuery<{ at: Date }>('SELECT removed_at AS at FROM operational.job_assignments WHERE assignment_id = $1', [assignmentId]);
    const { timesheet } = await one(shiftId);
    expect(ms(timesheet.removed_at)).toBe(found.rows[0]!.at.getTime());
  };
  const remove = (assignmentId: string) =>
    h.ownerQuery(
      `UPDATE operational.job_assignments SET removed_at = now() - interval '10 minutes', items_until = now() - interval '10 minutes', removed_by = $2, updated_at = now() WHERE assignment_id = $1`,
      [assignmentId, s.ceo.userId],
    );
  const complete = (jobId: string) =>
    h.ownerQuery(
      `UPDATE operational.jobs SET status = 'pending_closure', completed_at = clock_timestamp() - interval '10 minutes', updated_at = now() WHERE job_id = $1`,
      [jobId],
    );
  /** A record of hours two hours ago, sent now. */
  const earlier = async (jobId: string, from: number) => ({
    shiftId: randomUUID(), jobId, startedAt: await msIso(h, from), endedAt: await msIso(h, from + 600), breakMinutes: 0, offlineQueued: true,
  });

  it('G4-16: an end after the assignment was removed', async () => {
    const { jobId, assignmentId } = await newJob(long());
    // Recent, so that an end "now" is not days long.
    const body = { shiftId: randomUUID(), jobId, startedAt: await msIso(h, -3600), offlineQueued: false };
    ok(await worker.start(g, t.worker1, body), 'start');
    // Ten minutes ago, after the start: an end "now" is clearly later, to the millisecond or not.
    await remove(assignmentId);
    ok(await worker.end(g, t.worker1, body.shiftId, { endedAt: await msIso(h, 0), breakMinutes: 0, offlineQueued: false }), 'end');
    expect(await flags(body.shiftId)).toEqual([false, true, false]);
    await removalOf(body.shiftId, assignmentId);
  });

  it('G4-16: hours that ended before the removal and arrive after it carry no flag', async () => {
    const { jobId, assignmentId } = await newJob(long());
    await remove(assignmentId);
    const body = await earlier(jobId, -9000);
    ok(await worker.start(g, t.worker1, body), 'completed');
    expect(await flags(body.shiftId)).toEqual([false, false, false]);
    await removalOf(body.shiftId, assignmentId);
  });

  it('G4-16: hours that ended before the job was marked complete and arrive after it carry no flag', async () => {
    const { jobId } = await newJob(long());
    await complete(jobId);
    const body = await earlier(jobId, -7500);
    ok(await worker.start(g, t.worker1, body), 'completed');
    expect(await flags(body.shiftId)).toEqual([false, false, false]);
  });

  it('G4-16: a start before the assignment', async () => {
    const { jobId } = await newJob();
    const body = completed(jobId, 101_000, 3600);
    ok(await worker.start(g, t.worker1, body), 'completed');
    expect(await flags(body.shiftId)).toEqual([true, false, false]);
  });

  it('G4-16: an end after the job was marked complete', async () => {
    const { jobId } = await newJob(long());
    // Recent, so that an end "now" is not days long.
    const body = { shiftId: randomUUID(), jobId, startedAt: await msIso(h, -1800), offlineQueued: false };
    ok(await worker.start(g, t.worker1, body), 'start');
    await complete(jobId);
    ok(await worker.end(g, t.worker1, body.shiftId, { endedAt: await msIso(h, 0), breakMinutes: 0, offlineQueued: false }), 'end');
    expect(await flags(body.shiftId)).toEqual([false, false, true]);
  });

  it('G4-16: two overlapping shifts on two jobs are both accepted and priced', async () => {
    const first = completed(s.j1, 121_000, 3600);
    const second = completed(s.j2, 122_000, 3600);
    ok(await worker.start(g, t.worker1, first), 'first');
    ok(await worker.start(g, t.worker1, second), 'second');
    expect([await flags(first.shiftId), await flags(second.shiftId)]).toEqual([[false, false, false], [false, false, false]]);
    expect([(await one(first.shiftId)).header.job_id, (await one(second.shiftId)).header.job_id]).toEqual([s.j1, s.j2]);
  });
});
