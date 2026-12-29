/**
 * G4-59, 104, 105, 110 to 113, 116, 118 and 121: late hours, the public reads behind an approval, and the files that may
 * touch a price. Spec: docs/backend/phases/PHASE-4-review-centre.md 4.4 (point 1), 4.7 and 4.8. Job M3d (G4-59: the
 * scan of files arrives with M3a to M3c).
 *
 * G4-59 is red while a file of 4.4 point 1 that it expects is not there yet: `infrastructure/pricing-repository.ts`,
 * `application/review-reads.ts` (M3a), `timesheet-correction.ts` (M3b) and `approval.ts` (M3c). Its other halves have no
 * row: the advisory folder is part 4.4's, and the specification names no write to `status` a scan could look for.
 *
 * G4-116's missing provider is G4-120's, and its worker start-up G4-38's. A subscriber's context is a system one with
 * causation, which no test can build; the system context stands for both.
 *
 * Red under: the late timesheet left pending, opened or unmarked (110); a refusal that keeps something (111); an overlap
 * of late hours not asked, or not locked (112, 121); late hours counted as a loss or reopening the job (113); a second
 * actor or a partial write through the real accept (116); the lock keyed without the worker or not taken (104); a read
 * answering too much, or to nobody's unit (105, 118); a price in a file that may not have it (59).
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleDeps, ModuleRegistration } from '../../../platform/index.ts';
import { createSystemContext } from '../../../platform/testing/index.ts';
import { readBoundaryInputs } from '../../support/boundary-scanner.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import type { Gate32 } from '../../support/phase3/api-2.ts';
import { auditEntries, recordedEvents, seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { moveJob, seedAssignment } from '../../support/phase3/part-2.ts';
import { decide, seedHeld, seedShift, stored } from '../../support/phase3/shifts.ts';
import { at, seedScene, type Scene } from '../../support/phase4/app.ts';
import { bulkIssues, expense, jobIn, post, refusal, report, sent, still, tokenFor } from '../../support/phase4/intake.ts';
import {
  approve, approveFresh, headerRow, open, ownDate, ownerDecide, queue, reject, reviewBench, reviewExport, timesheet, view,
  withdraw, type Bench, type TimesheetSeed,
} from '../../support/phase4/review.ts';
import { operationalPorts, type ShiftEndedPort } from '../../support/phase4/seams.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;
let app: Bench;
let late: { deps: ModuleDeps; shiftEnded: ShiftEndedPort; pending: any };

interface World {
  readonly s: Scene;
  readonly c: string;
  readonly p1: string;
  readonly p2: string;
  readonly w1: string;
}
let w: World;
async function world(): Promise<World> {
  const s = await seedScene(h);
  return { s, c: await tokenFor(h, s.ceo), p1: await tokenFor(h, s.pm1), p2: await tokenFor(h, s.pm2), w1: await tokenFor(h, s.worker1) };
}

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  const ports = await operationalPorts();
  // A caller of its own, with a row of its own to lose when the port refuses.
  const caller: ModuleRegistration = {
    name: 'gate_late_caller',
    requiresPorts: [ports.shiftEnded, ports.pending],
    auditEntryTypes: [{ type: 'gate_late_row', jobRequired: true }],
    apiRouters: {
      '/gate-late-caller': (deps: ModuleDeps) => {
        late = { deps, shiftEnded: deps.ports.get(ports.shiftEnded), pending: deps.ports.get(ports.pending) };
        return Router();
      },
    },
  } as unknown as ModuleRegistration;
  app = await reviewBench(h, { extraModules: [caller] });
  w = await world();
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const person = (of: World, role: 'ceo' | 'pm' | 'worker', userId: string) => h.userContext({ role, companyId: of.s.companyId, userId });
const asCeo = (of: World) => person(of, 'ceo', of.s.ceo.userId);
const inUnit = <T>(context: unknown, work: (uow: any) => Promise<T>): Promise<T> => late.deps.runInTransaction(context as never, work);
const nothing = (work: () => Promise<unknown>, of = w) => still(h, of.s.companyId, work);
let stretches = 0;
const stretch = () => -40 * 86400 - (stretches += 1) * 7200;
const sheet = async (v: TimesheetSeed = {}, of = w) => (await timesheet(h, of.s, { start: stretch(), ...v })).id;

interface Late {
  readonly of: World;
  readonly jobId: string;
  readonly shiftId: string;
  readonly input: Record<string, any>;
}
interface LateOptions {
  readonly of?: World;
  readonly to?: 'closed' | 'cancelled' | 'active';
  readonly workerId?: string;
  readonly typedBy?: string;
  readonly start?: number;
  readonly beforeClose?: (jobId: string) => Promise<unknown>;
}
/** Hours Operational holds for a finished job, as it hands them over: the shift row first, then the port's input. */
async function held(v: LateOptions = {}): Promise<Late> {
  const of = v.of ?? w;
  const workerId = v.workerId ?? of.s.worker1.userId;
  const { jobId, assignments } = await jobIn(h, of.s, 'active', [workerId]);
  const from = v.start ?? stretch();
  const made = { companyId: of.s.companyId, jobId, workerId, assignmentId: assignments[0]!, startedAt: at(of.s, from), endedAt: at(of.s, from + 3600) };
  const shiftId = await seedShift(h, { ...made, ...(v.typedBy === undefined ? {} : { recordedBy: v.typedBy }) });
  await v.beforeClose?.(jobId);
  const to = v.to ?? 'closed';
  for (const next of to === 'closed' ? (['pending_closure', 'closed'] as const) : to === 'cancelled' ? (['cancelled'] as const) : []) {
    await moveJob(h, of.s.companyId, jobId, next, of.s.ceo.userId);
  }
  const input = {
    shiftId, jobId, assignmentId: made.assignmentId, assignedAt: new Date(at(of.s, -30 * 86400)), workerId,
    startedAt: new Date(made.startedAt), endedAt: new Date(made.endedAt), breakMinutes: 0, notes: null, deviceId: null, offlineQueued: false,
    startReceivedAt: new Date(), endReceivedAt: new Date(), pmClosed: false, pmClosedBy: null, pmCloseReason: null, recordedBy: v.typedBy ?? workerId,
    removedAt: null, rate: '18.00', rateCurrency: 'GBP', rateSource: 'worker_profile', rateSetBy: of.s.ceo.userId,
    lateAcceptance: { heldShiftId: shiftId, acceptedBy: of.s.ceo.userId, acceptedAt: new Date(), confirmedOverlaps: [] as string[] },
  };
  return { of, jobId, shiftId, input };
}
const confirming = (l: Late, ids: string[]) => ({ ...l.input, lateAcceptance: { ...l.input.lateAcceptance, confirmedOverlaps: ids } });
/** Calls the port as Operational's accept does, after writing a row of the caller's own. */
const accept = (l: Late, input: unknown = l.input, context: unknown = asCeo(l.of)): Promise<string> =>
  inUnit(context, async (uow) => {
    await uow.audit.append({ entryType: 'gate_late_row', sourceObjectType: 'GateRecord', sourceObjectId: l.shiftId, jobId: l.jobId });
    return late.shiftEnded.onShiftEnded(uow, input as never);
  });
const failureOf = (work: Promise<unknown>): Promise<any> =>
  work.then(
    () => {
      throw new Error('gate: it was accepted');
    },
    (error) => error,
  );

describe('G4-110, 111 late hours', () => {
  it.each([
    ['closed', true], ['cancelled', false],
  ] as const)('G4-110: held hours on a %s job are approved by the acceptor, never opened, with both pending entries', async (to, typedByAcceptor) => {
    // A company of its own: the 80 issues use up what the worker may send in a day (4.15), which never stops hours.
    const w = await world();
    const other = await seedUser(h, { companyId: w.s.companyId, role: 'ceo' });
    const typedBy = typedByAcceptor ? w.s.ceo.userId : other.userId;
    const l = await held({ of: w, to, typedBy, beforeClose: (jobId) => bulkIssues(h, w.s, { jobId, by: w.s.worker1.userId, n: 80 }) });
    const id = await accept(l);
    const row = await headerRow(h, id);
    expect([row.status, row.decided_by, row.opened_at, row.shift_id]).toEqual(['approved', w.s.ceo.userId, null, l.shiftId]);
    expect((await h.ownerQuery('SELECT held_shift_id FROM review.timesheet_submissions WHERE submission_id = $1', [id])).rows).toEqual([{ held_shift_id: l.shiftId }]);
    const entries = await auditEntries(h, w.s.companyId, { sourceObjectId: id });
    // Without the fake's own entry, which the port writes on the submission.
    expect(entries.map((e) => e.entry_type).filter((type) => type !== 'gate_effect_made').sort()).toEqual([
      'submission_pending_review', 'timesheet_approved', 'timesheet_pending_review',
    ]);
    // Section 8: the late marks are in the entry's new value, not its metadata.
    const approval = entries.find((e) => e.entry_type === 'timesheet_approved')!.new_value;
    expect(approval).toMatchObject({ heldShiftId: l.shiftId, acceptedOwnEntry: typedByAcceptor, approverEnteredHours: typedByAcceptor });
    expect(approval).toHaveProperty('acceptedAt');
    expect((await recordedEvents(h, w.s.companyId, { sourceObjectId: id })).map((e) => e.event_type).sort()).toEqual(['TimesheetApproved', 'TimesheetSubmitted']);
    expect(app.effects.of(id)[0]!.input).toMatchObject({ approvedBy: w.s.ceo.userId, workerId: w.s.worker1.userId });
    expect((await queue(app, w.c)).items.map((i) => i.submissionId)).not.toContain(id);
    expect((await h.ownerQuery('SELECT status FROM operational.jobs WHERE job_id = $1', [l.jobId])).rows).toEqual([{ status: to }]);
  });

  it('G4-111: a PM\'s unit, another CEO\'s name, an active job, the CEO\'s own hours, a failing or short port and no late mark each leave nothing', async () => {
    const good = await held();
    const other = await seedUser(h, { companyId: w.s.companyId, role: 'ceo' });
    const active = await held({ to: 'active' });
    // An assignment names a worker profile.
    await seedWorkerProfile(h, w.s.companyId, w.s.ceo.userId, w.s.ceo.userId);
    const own = await held({ workerId: w.s.ceo.userId });
    await nothing(async () => {
      expect((await failureOf(accept(good, good.input, person(w, 'pm', w.s.pm1.userId)))).status).toBe(403);
      const named = { ...good.input, lateAcceptance: { ...good.input.lateAcceptance, acceptedBy: other.userId } };
      for (const work of [() => accept(good, named), () => accept(active), () => accept(good, { ...good.input, lateAcceptance: null })]) {
        expect((await failureOf(work())).status ?? 500).toBe(500);
      }
      expect(await failureOf(accept(own))).toMatchObject({ code: 'OWN_SUBMISSION', status: 403 });
      app.effects.plan.set(good.jobId, () => {
        throw new Error('gate: the port failed late');
      });
      expect((await failureOf(accept(good))).message).toContain('gate: the port failed late');
      app.effects.plan.set(good.jobId, () => []);
      expect((await failureOf(accept(good))).status ?? 500).toBe(500);
      app.effects.plan.delete(good.jobId);
    });
    await accept(good);
  });
});

describe('G4-112, 121 late hours that overlap', () => {
  it('G4-112: an approved overlap is named or nothing is accepted; a wrong name is 400', async () => {
    const time = stretch();
    const approved = await sheet({ start: time });
    await ownerDecide(h, w.s.companyId, approved, 'approved', w.s.ceo.userId);
    const l = await held({ start: time });
    await nothing(async () => {
      const failure = await failureOf(accept(l));
      expect(failure).toMatchObject({ code: 'OVERLAP_NOT_CONFIRMED', status: 409 });
      expect(failure.details.records.map((r: any) => r.submissionId)).toEqual([approved]);
      expect((await failureOf(accept(l, confirming(l, [approved, randomUUID()])))).status).toBe(400);
    });
    const id = await accept(l, confirming(l, [approved]));
    const [entry] = await auditEntries(h, w.s.companyId, { sourceObjectId: id, type: 'timesheet_overlap_confirmed' });
    expect(JSON.stringify(entry!.new_value)).toContain(approved);
  });

  it('G4-112: an acceptance behind an approval of an overlapping timesheet waits for it, then must name it', async () => {
    const time = stretch();
    const pending = await sheet({ start: time });
    const l = await held({ start: time });
    const token = sent(await open(app, w.p1, 'timesheets', pending), 200).reviewToken;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    app.effects.plan.set(pending, async (answer) => {
      await hold;
      return answer;
    });
    const first = start(approve(app, w.p1, 'timesheets', pending, { reviewToken: token }));
    let second;
    try {
      await expect.poll(() => app.effects.of(pending).length).toBe(1);
      second = failureOf(accept(l));
      await waitForLockWaiters(h, 1);
    } finally {
      release();
    }
    sent(await first, 200);
    const failure = await second;
    expect([failure.code, failure.details.records.map((r: any) => r.submissionId)]).toEqual(['OVERLAP_NOT_CONFIRMED', [pending]]);
  });

  it('G4-121: it names every rejected or withdrawn overlapping timesheet not replaced by a pending or approved one', async () => {
    const time = stretch();
    const made = async (job: 'j1' | 'j2' = 'j1') => timesheet(h, w.s, { job, start: time });
    const [a, b, c, d] = [await made(), await made('j2'), await made(), await made()];
    for (const t of [a, c, d]) sent(await reject(app, w.c, 'timesheets', t.id), 200);
    sent(await withdraw(app, w.w1, b.id), 200);
    const correct = async (t: typeof c) => {
      const body = { submissionId: randomUUID(), shiftId: t.shift.shiftId, rejectedSubmissionRef: t.id, workedSeconds: 3600, breakMinutes: 0, offlineQueued: false };
      sent(await post(app.gate, w.w1, '/me/timesheets', body));
      return body.submissionId;
    };
    await correct(c);
    const approvedCorrection = await correct(d);
    sent(await approveFresh(app, w.c, 'timesheets', approvedCorrection), 200);
    const l = await held({ start: time });
    const named = [a.id, b.id, approvedCorrection].sort();
    await nothing(async () => {
      const failure = await failureOf(accept(l));
      expect(failure.code).toBe('OVERLAP_NOT_CONFIRMED');
      expect(failure.details.records.map((r: any) => r.submissionId).sort()).toEqual(named);
    });
    const id = await accept(l, confirming(l, named));
    const [entry] = await auditEntries(h, w.s.companyId, { sourceObjectId: id, type: 'timesheet_overlap_confirmed' });
    for (const other of named) expect(JSON.stringify(entry!.new_value)).toContain(other);
  });
});

describe('G4-113, 116 after an acceptance, and through the real accept', () => {
  it('G4-113: the hours are not corrected and no report is taken; a cost is late, a repeat approval answers, and they are no loss', async () => {
    const l = await held();
    const id = await accept(l);
    await nothing(async () => {
      const again = { submissionId: randomUUID(), shiftId: l.shiftId, rejectedSubmissionRef: id, workedSeconds: 3600, breakMinutes: 0, offlineQueued: false };
      refusal(await post(app.gate, w.w1, '/me/timesheets', again), 'JOB_NOT_OPEN');
      refusal(await post(app.gate, w.w1, '/me/reports', report(l.shiftId)), 'JOB_NOT_OPEN');
      expect(sent(await approve(app, w.c, 'timesheets', id, { reviewToken: 'a'.repeat(64) }), 200).status).toBe('approved');
    });
    const cost = expense(l.jobId, { dateIncurred: ownDate() });
    sent(await post(app.gate, w.w1, '/me/expenses', cost));
    expect((await headerRow(h, cost.submissionId as string)).arrived_late).toBe(true);
    const losses = await inUnit(asCeo(w), (uow) => late.pending.lossesForJob(uow, l.jobId));
    expect(JSON.stringify(losses)).not.toContain(id);
  });

  it('G4-116: the CEO\'s accept route approves through the Review Centre, one actor; a failing port leaves the record held', async () => {
    const make = async () => {
      const { jobId, assignments } = await jobIn(h, w.s, 'active', [w.s.worker1.userId]);
      for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, w.s.companyId, jobId, next, w.s.ceo.userId);
      const from = stretch();
      const shiftId = await seedHeld(h, {
        companyId: w.s.companyId, jobId, workerId: w.s.worker1.userId, assignmentId: assignments[0]!, startedAt: at(w.s, from), endedAt: at(w.s, from + 3600),
      });
      return { jobId, shiftId };
    };
    const g = app.gate as unknown as Gate32;
    const fails = await make();
    app.effects.plan.set(fails.jobId, () => {
      throw new Error('gate: the port failed');
    });
    await nothing(async () => expect((await decide(g, w.c, fails.shiftId, 'accept')).status).toBe(500));
    expect((await stored(h, 'held_shifts', w.s.companyId, fails.shiftId))?.status).toBe('held');
    expect(await stored(h, 'shifts', w.s.companyId, fails.shiftId)).toBeUndefined();

    const good = await make();
    expect((await decide(g, w.c, good.shiftId, 'accept')).status).toBeLessThan(300);
    expect((await stored(h, 'held_shifts', w.s.companyId, good.shiftId))?.status).toBe('accepted');
    const row = (await h.ownerQuery<{ submission_id: string }>('SELECT submission_id FROM review.submissions WHERE shift_id = $1', [good.shiftId])).rows[0]!;
    const entries = await auditEntries(h, w.s.companyId, { sourceObjectId: row.submission_id });
    const actors = entries.filter((e) => ['timesheet_approved', 'gate_effect_made'].includes(e.entry_type)).map((e) => [e.entry_type, e.actor_id]);
    expect(actors.sort()).toEqual([['gate_effect_made', w.s.ceo.userId], ['timesheet_approved', w.s.ceo.userId]]);
  });
});

/** The product sources under server/modules that name this, relative to it. */
const naming = (word: RegExp): string[] =>
  readBoundaryInputs()
    .sources.filter((f) => f.path.startsWith('server/modules/') && !f.path.endsWith('.test.ts') && word.test(f.text))
    .map((f) => f.path.slice('server/modules/'.length))
    .sort();
const outsiders = (word: RegExp, mayUse: string[]) => naming(word).filter((path) => !mayUse.some((module) => path.startsWith(`${module}/`)));
/** What a context that is no live human user is refused with. */
const noPeople = (of: World) => [person(of, 'worker', of.s.worker1.userId), createSystemContext(of.s.companyId, 'script')];

describe('G4-104, 105 the worker\'s time', () => {
  it('G4-104: `lockWorkerTime` makes that worker\'s approval wait, no other worker\'s or company\'s; refused to workers and scripts', async () => {
    const lockWorkerTime = await reviewExport<(uow: unknown, workerId: string) => Promise<void>>('lockWorkerTime');
    const mine = await sheet();
    const theirs = await sheet({ worker: w.s.worker2 });
    const elsewhere = await world();
    const token = sent(await open(app, w.p1, 'timesheets', mine), 200).reviewToken;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    let locked = false;
    const holder = inUnit(asCeo(w), async (uow) => {
      await lockWorkerTime(uow, w.s.worker1.userId);
      locked = true;
      await hold;
    });
    let waiting;
    try {
      await expect.poll(() => locked).toBe(true);
      sent(await approveFresh(app, w.p1, 'timesheets', theirs), 200);
      await inUnit(asCeo(elsewhere), (uow) => lockWorkerTime(uow, w.s.worker1.userId));
      waiting = start(approve(app, w.p1, 'timesheets', mine, { reviewToken: token }));
      await waitForLockWaiters(h, 1);
      expect((await headerRow(h, mine)).status).toBe('pending_review');
    } finally {
      release();
    }
    await holder;
    sent(await waiting, 200);
    for (const context of noPeople(w)) await expect(inUnit(context, (uow) => lockWorkerTime(uow, w.s.worker1.userId))).rejects.toThrow();
    expect(outsiders(/\blockWorkerTime\b/, ['review_centre', 'financial_normalization'])).toEqual([]);
    expect(naming(/\blockWorkerTime\b/).length).toBeGreaterThan(0);
  });

  it('G4-105: `findApprovedOverlaps` gives the approved timesheets that intersect, in order; `findEnteredByActor` the actor\'s own', async () => {
    const overlaps = await reviewExport<(uow: unknown, id: string) => Promise<any[]>>('findApprovedOverlaps');
    const enteredBy = await reviewExport<(uow: unknown, ids: string[]) => Promise<string[]>>('findEnteredByActor');
    const x = await world();
    const time = stretch();
    const at1 = async (offset: number, decision: 'approved' | 'rejected' | undefined, more: TimesheetSeed = {}) => {
      const id = await sheet({ start: time + offset, ...more }, x);
      if (decision) await ownerDecide(h, x.s.companyId, id, decision, x.s.ceo.userId);
      return id;
    };
    const asked = await at1(0, undefined);
    const later = await at1(1800, 'approved');
    const same = await at1(0, 'approved');
    const earlier = await at1(-1800, 'approved', { job: 'j2' });
    await at1(900, undefined);
    await at1(900, 'rejected');
    sent(await withdraw(app, x.w1, await at1(900, undefined)), 200);
    await at1(3600, 'approved');
    await at1(0, 'approved', { worker: x.s.worker2 });
    const found = await inUnit(asCeo(x), (uow) => overlaps(uow, asked));
    expect(found.map((r) => r.submissionId)).toEqual([earlier, same, later]);
    expect(found[0]).toEqual({ submissionId: earlier, jobId: x.s.j2, startedAt: expect.anything(), endedAt: expect.anything() });

    const typed = await sheet({ by: x.s.ceo.userId }, x);
    const closed = await sheet({ closedBy: x.s.pm1.userId }, x);
    const plain = await sheet({}, x);
    for (const [context, own] of [[asCeo(x), [typed]], [person(x, 'pm', x.s.pm1.userId), [closed]], [person(x, 'pm', x.s.pm2.userId), []]] as const) {
      expect(await inUnit(context, (uow) => enteredBy(uow, [typed, closed, plain]))).toEqual(own);
    }
    const foreign = await sheet();
    const written = await post(app.gate, x.w1, '/me/reports', report((await timesheet(h, x.s, { start: stretch() })).shift.shiftId));
    for (const bad of [randomUUID(), foreign, sent(written).submissionId as string]) {
      await expect(inUnit(asCeo(x), (uow) => overlaps(uow, bad))).rejects.toThrow();
      await expect(inUnit(asCeo(x), (uow) => enteredBy(uow, [typed, bad]))).rejects.toThrow();
    }
    for (const context of noPeople(x)) {
      await expect(inUnit(context, (uow) => overlaps(uow, asked))).rejects.toThrow();
      await expect(inUnit(context, (uow) => enteredBy(uow, [typed]))).rejects.toThrow();
    }
    for (const word of [/\bfindApprovedOverlaps\b/, /\bfindEnteredByActor\b/]) {
      expect(outsiders(word, ['review_centre', 'financial_normalization'])).toEqual([]);
      expect(naming(word).length).toBeGreaterThan(0);
    }
  });
});

describe('G4-118 `findPriceVisible`', () => {
  it('G4-118: the ids whose price the user sees, and a PM\'s detail shows a price for exactly those', async () => {
    const visible = await reviewExport<(uow: unknown, jobId: string) => Promise<string[]>>('findPriceVisible');
    const x = await world();
    const as = (user: 'ceo' | 'pm1' | 'pm2', jobId: string) =>
      inUnit(user === 'ceo' ? asCeo(x) : person(x, 'pm', x.s[user].userId), async (uow) => (await visible(uow, jobId)).sort());
    await seedWorkerProfile(h, x.s.companyId, x.s.pm1.userId, x.s.ceo.userId);
    const assignmentId = await seedAssignment(h, x.s.companyId, x.s.j1, x.s.pm1.userId, x.s.ceo.userId, { assignedAt: at(x.s, -90 * 86400) });
    const typed = await sheet({ by: x.s.pm1.userId }, x);
    const closed = await sheet({ closedBy: x.s.pm1.userId }, x);
    const own = await sheet({ worker: x.s.pm1, assignmentId }, x);
    const ordinary = await sheet({}, x);
    const pending = await sheet({}, x);
    for (const id of [typed, closed, own, ordinary]) await ownerDecide(h, x.s.companyId, id, 'approved', x.s.ceo.userId);
    const third = await jobIn(h, x.s, 'active', [x.s.worker1.userId]);
    const onThird = { jobId: third.jobId, assignmentId: third.assignments[0]! };
    const plain = await sheet(onThird, x);
    const lateOne = await sheet({ ...onThird, held: true }, x);
    for (const id of [plain, lateOne]) await ownerDecide(h, x.s.companyId, id, 'approved', x.s.ceo.userId);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, x.s.companyId, third.jobId, next, x.s.ceo.userId);

    expect(await as('pm1', x.s.j1)).toEqual([typed, closed, ordinary, pending].sort());
    expect(await as('pm1', third.jobId)).toEqual([plain]);
    expect(await as('ceo', x.s.j1)).toEqual([typed, closed, own, ordinary, pending].sort());
    expect(await as('ceo', third.jobId)).toEqual([plain, lateOne].sort());
    expect(await as('pm2', x.s.j1)).toEqual([]);

    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [x.s.j1, x.s.pm2.userId]);
    await ownerDecide(h, x.s.companyId, pending, 'approved', x.s.ceo.userId);
    const lateOnFirst = await sheet({ held: true }, x);
    await ownerDecide(h, x.s.companyId, lateOnFirst, 'approved', x.s.ceo.userId);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, x.s.companyId, x.s.j1, next, x.s.ceo.userId);
    const listed = [typed, closed, own, ordinary, pending].sort();
    expect(await as('pm2', x.s.j1)).toEqual(listed);
    for (const id of [...listed, lateOnFirst]) {
      expect([id, sent(await view(app, x.p2, 'timesheets', id), 200).pricing !== null]).toEqual([id, id !== lateOnFirst]);
    }

    expect(await as('ceo', w.s.j1)).toEqual([]);
    expect(await as('ceo', randomUUID())).toEqual([]);
    for (const context of noPeople(x)) await expect(inUnit(context, (uow) => visible(uow, x.s.j1))).rejects.toThrow();
    expect(outsiders(/\bfindPriceVisible\b/, ['review_centre', 'financial_normalization'])).toEqual([]);
    expect(naming(/\bfindPriceVisible\b/).length).toBeGreaterThan(0);
  });
});

describe('G4-59 the files that may touch a price', () => {
  const review = (files: string[]) => files.map((f) => `review_centre/${f}`).sort();

  it('G4-59: the pricing table is named in the schema and the two repositories alone', () => {
    expect(naming(/\btimesheet_pricing\b|\btimesheetPricing\b/)).toEqual(
      review(['infrastructure/pricing-repository.ts', 'infrastructure/schema.ts', 'infrastructure/timesheet-repository.ts']),
    );
  });

  it('G4-59: `PricingRepository` is named where 4.4 says, beside the files that put the module together', () => {
    const together = review(['index.ts', 'dependencies.ts', 'infrastructure/pricing-repository.ts']);
    const found = naming(/\bPricingRepository\b/);
    expect(found.filter((f) => !together.includes(f))).toEqual(
      review(['application/approval.ts', 'application/review-reads.ts', 'application/timesheet-correction.ts', 'domain/repositories.ts']),
    );
  });
});
