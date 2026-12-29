/**
 * G4-63 to 68, 106 and 113, and the closing halves of G4-90, 91 and 132: financial closure. Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.9, 4.12, 5 (UC4-16), 6.2 to 6.4 and 8. Job M4a. G4-69, 70 and 125 are
 * in g4-69. Everything goes through the routes, with the real Operational and a fake effects port.
 *
 * Red under: a PM allowed to close, or a pending item closed over (63); intake or closing without the job lock (64, 65);
 * an unfinished kind missed, the unnamed alone answered, a gone or unnamed item recorded, or the limit dropped (66); a
 * command accepted on a closed job (67); a repeat that writes (68); an archived person's row left out or changed (90, 91,
 * 106); accepted late hours taken for a loss (113); a serious problem closed over (132).
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleDeps, ModuleRegistration } from '../../../platform/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { returnUser } from '../../support/phase4/people.ts';
import {
  behindTheJob, bareShift, close, closedEvents, issueStep, itemsOf, jobAudit, preview, randomItems, readyJob, refusedWith, reportOn,
  sentIssue, sorted, statusOf, untouched, world, type Item, type Job, type World,
} from '../../support/phase4/closure.ts';
import { expense, file, get, jobIn, newHand, post, report, sent, shiftOn, tokenFor, type Body } from '../../support/phase4/intake.ts';
import {
  approve, approveFresh, ownDate, reject, reviewBench, reviewTokenOf, sentExpense, sentReport, timesheet, view, withdraw, type Bench,
} from '../../support/phase4/review.ts';
import { operationalPorts } from '../../support/phase4/seams.ts';
import { seedUser } from '../../support/users.ts';
import { DELIVERABLES, MILESTONES, seedItem } from '../../support/phase3/items.ts';
import { seedCancellationRequest, seedRateRequest } from '../../support/phase3/part-2.ts';
import { endBody, msIso, seedShift } from '../../support/phase3/shifts.ts';
import type { Gate32 } from '../../support/phase3/api-2.ts';
import { call } from '../../support/phase3/api.ts';

let h: Harness;
let app: Bench;
let losses: { deps: ModuleDeps; port: any } | undefined;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  const { pending } = await operationalPorts();
  const taker: ModuleRegistration = {
    name: 'gate_losses_caller',
    requiresPorts: [pending],
    apiRouters: {
      '/gate-losses-caller': (deps) => {
        losses = { deps, port: deps.ports.get(pending) };
        return Router();
      },
    },
  };
  app = await reviewBench(h, { extraModules: [taker] });
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const items = async (w: World, jobId: string): Promise<Item[]> => sent(await preview(app, w.c, jobId), 200).unfinished;
const closed = async (w: World, jobId: string, acknowledged: readonly Item[] = []) =>
  expect(sent(await close(app, w.c, jobId, { acknowledged }), 200)).toEqual({ outcome: 'closed' });
const headers = async (ids: string[]) =>
  (await h.ownerQuery<{ id: string; status: string; arrived_late: boolean }>(
    'SELECT submission_id AS id, status, arrived_late FROM review.submissions WHERE submission_id = ANY($1::uuid[]) ORDER BY 1', [ids],
  )).rows;
const sheetOn = async (w: World, job: Job) => timesheet(h, w.s, { jobId: job.jobId, assignmentId: job.assignmentId });
const correction = (shiftId: string, ref: string): Body => ({
  submissionId: randomUUID(), shiftId, rejectedSubmissionRef: ref, workedSeconds: 3600, breakMinutes: 0, offlineQueued: false,
});

describe('G4-63 who closes, and what waits', () => {
  it('G4-63: a PM, the job\'s own, and a worker are 403 for the preview and the closing, and nothing is written', async () => {
    const w = await world(h);
    const job = await readyJob(h, w);
    await untouched(h, w, job.jobId, async () => {
      for (const token of [w.p1, w.p2, w.w1]) {
        refusedWith(await preview(app, token, job.jobId), 'FORBIDDEN');
        refusedWith(await close(app, token, job.jobId), 'FORBIDDEN');
      }
    });
    await closed(w, job.jobId);
    expect(await statusOf(h, job.jobId)).toBe('closed');
  });

  it.each(['timesheet', 'report', 'expense'] as const)(
    'G4-63: with a pending %s the CEO is answered `blocked` with it, one `job_closure_blocked` stays and the job is unchanged', async (type) => {
      const w = await world(h);
      let id = '';
      const job = await readyJob(h, w, async (made) => {
        if (type === 'timesheet') id = (await sheetOn(w, made)).id;
        else if (type === 'report') id = await reportOn(h, app, w, made);
        else id = await sentExpense(app, w.w1, made.jobId);
      });
      const data = sent(await close(app, w.c, job.jobId), 200);
      expect([data.outcome, data.pending.map((p: any) => [p.submissionId, p.type, p.status])]).toEqual(['blocked', [[id, type, 'pending_review']]]);
      expect((await jobAudit(h, job.jobId, 'job_closure_blocked')).map((e) => e.actor_id)).toEqual([w.s.ceo.userId]);
      expect([await statusOf(h, job.jobId), await closedEvents(h, job.jobId), (await jobAudit(h, job.jobId, 'job_closed')).length]).toEqual(['pending_closure', 0, 0]);
      expect((await headers([id]))[0]!.status).toBe('pending_review');
    });
});

describe('G4-64 closing against an intake at the same instant', () => {
  /** Each case: what is on the job beforehand, and what is sent against the closing. */
  async function scene(what: 'report' | 'correction' | 'expense') {
    const w = await world(h);
    let shiftId = '';
    let rejected = '';
    const job = await readyJob(h, w, async (made) => {
      if (what === 'report') shiftId = await bareShift(h, w, made);
      if (what === 'correction') {
        const sheet = await sheetOn(w, made);
        sent(await reject(app, w.c, 'timesheets', sheet.id), 200);
        [shiftId, rejected] = [sheet.shift.shiftId, sheet.id];
      }
    });
    const body = what === 'report' ? report(shiftId) : what === 'correction' ? correction(shiftId, rejected) : expense(job.jobId, { dateIncurred: ownDate() });
    const path = what === 'report' ? '/me/reports' : what === 'correction' ? '/me/timesheets' : '/me/expenses';
    const acknowledged = await items(w, job.jobId);
    return { w, job, id: body.submissionId as string, send: () => post(app.gate, w.w1, path, body), shut: () => close(app, w.c, job.jobId, { acknowledged }) };
  }

  it.each(['report', 'correction', 'expense'] as const)('G4-64: a %s sent first is counted and blocks the closing that waits for the job', async (what) => {
    const { job, id, send, shut } = await scene(what);
    const [made, answer] = await behindTheJob(h, job.jobId, send, shut);
    sent(made);
    const data = sent(answer, 200);
    expect([data.outcome, data.pending.map((p: any) => p.submissionId)]).toEqual(['blocked', [id]]);
    expect(await statusOf(h, job.jobId)).toBe('pending_closure');
  });

  it.each(['report', 'correction', 'expense'] as const)('G4-64: a %s that waits behind the closing is refused, or stored as a late cost', async (what) => {
    const { job, id, send, shut } = await scene(what);
    const [answer, made] = await behindTheJob(h, job.jobId, shut, send);
    expect(sent(answer, 200)).toEqual({ outcome: 'closed' });
    if (what === 'expense') {
      sent(made);
      expect(await headers([id])).toEqual([{ id, status: 'pending_review', arrived_late: true }]);
    } else {
      refusedWith(made, 'JOB_NOT_OPEN');
      expect(await headers([id])).toEqual([]);
    }
    const ordinary = await h.ownerQuery(`SELECT 1 FROM review.submissions WHERE job_id = $1 AND status = 'pending_review' AND NOT arrived_late`, [job.jobId]);
    expect(ordinary.rows).toEqual([]);
  });
});

describe('G4-65 closing against the last approval and a shift\'s end', () => {
  async function waitingSheet() {
    const w = await world(h);
    let id = '';
    const job = await readyJob(h, w, async (made) => {
      id = (await sheetOn(w, made)).id;
    });
    const reviewToken = await reviewTokenOf(app, w.p1, 'timesheets', id);
    return { w, job, id, yes: () => approve(app, w.p1, 'timesheets', id, { reviewToken }), shut: () => close(app, w.c, job.jobId) };
  }

  it('G4-65: the approval first: the closing waits and then finds nothing pending', async () => {
    const { job, yes, shut } = await waitingSheet();
    const [approved, answer] = await behindTheJob(h, job.jobId, yes, shut);
    expect([sent(approved, 200).status, sent(answer, 200).outcome]).toEqual(['approved', 'closed']);
  });

  it('G4-65: the closing first: it is blocked by the item, and the approval that waited then passes', async () => {
    const { job, id, yes, shut } = await waitingSheet();
    const [answer, approved] = await behindTheJob(h, job.jobId, shut, yes);
    expect([sent(answer, 200).outcome, sent(approved, 200).status]).toEqual(['blocked', 'approved']);
    expect([await statusOf(h, job.jobId), (await headers([id]))[0]!.status]).toEqual(['pending_closure', 'approved']);
  });

  async function openShift() {
    const w = await world(h);
    const job = await readyJob(h, w);
    const shiftId = await seedShift(h, {
      companyId: w.s.companyId, jobId: job.jobId, workerId: w.s.worker1.userId, assignmentId: job.assignmentId,
      startedAt: await msIso(h, -3600), endedAt: null,
    });
    const body = await endBody(h);
    return { w, job, shiftId, end: () => call(app.gate as unknown as Gate32, 'post', `/workers/me/shifts/${shiftId}/end`, w.w1, body), shut: () => close(app, w.c, job.jobId) };
  }

  it('G4-65: the closing first, with the shift still open: SHIFT_IN_PROGRESS, and the end that waited makes its timesheet', async () => {
    const { job, shiftId, end, shut } = await openShift();
    const [answer, ended] = await behindTheJob(h, job.jobId, shut, end);
    refusedWith(answer, 'SHIFT_IN_PROGRESS');
    expect(ended.status).toBe(200);
    expect((await h.ownerQuery('SELECT status FROM review.submissions WHERE shift_id = $1', [shiftId])).rows).toEqual([{ status: 'pending_review' }]);
    expect(await statusOf(h, job.jobId)).toBe('pending_closure');
  });

  it('G4-65: the shift\'s end first: the closing that waited counts its timesheet and is blocked', async () => {
    const { job, shiftId, end, shut } = await openShift();
    const [ended, answer] = await behindTheJob(h, job.jobId, end, shut);
    expect(ended.status).toBe(200);
    const data = sent(answer, 200);
    expect([data.outcome, data.pending.map((p: any) => p.type)]).toEqual(['blocked', ['timesheet']]);
    expect((await h.ownerQuery('SELECT 1 FROM review.submissions WHERE shift_id = $1', [shiftId])).rows).toHaveLength(1);
  });
});

describe('G4-66 the preview names the shifts in progress', () => {
  it('G4-66: `shiftsInProgress` lists each open shift of the job with its worker, oldest first; closing is refused until they end', async () => {
    const w = await world(h);
    const made = await jobIn(h, w.s, 'pending_closure', [w.s.worker1.userId, w.s.worker2.userId]);
    const jobId = made.jobId;
    const nothing = sent(await preview(app, w.c, jobId), 200);
    expect(nothing.shiftsInProgress).toEqual([]);
    const openShift = async (workerId: string, assignmentId: string, startedAt: string) =>
      seedShift(h, { companyId: w.s.companyId, jobId, workerId, assignmentId, startedAt, endedAt: null });
    const [earlier, later] = [await msIso(h, -7200), await msIso(h, -3600)];
    // The later one first, so that the order given is by start and not by writing.
    const second = await openShift(w.s.worker2.userId, made.assignments[1]!, later);
    const first = await openShift(w.s.worker1.userId, made.assignments[0]!, earlier);
    // Neither an ended shift of this job nor an open one of another job is in progress here.
    const past = await msIso(h, -86400);
    await seedShift(h, {
      companyId: w.s.companyId, jobId, workerId: w.s.worker1.userId, assignmentId: made.assignments[0]!,
      startedAt: past, endedAt: new Date(Date.parse(past) + 3_600_000).toISOString(),
    });
    const elsewhere = await newHand(h, w.s);
    await shiftOn(h, w.s, w.s.j1, elsewhere.user.userId, elsewhere.onJ1, { open: true });
    const shown = sent(await preview(app, w.c, jobId), 200);
    expect(shown.shiftsInProgress.map((x: any) => [x.shiftId, x.worker.userId, Date.parse(x.startedAt)])).toEqual([
      [first, w.s.worker1.userId, Date.parse(earlier)], [second, w.s.worker2.userId, Date.parse(later)],
    ]);
    for (const x of shown.shiftsInProgress) expect(Object.keys(x).sort()).toEqual(['shiftId', 'startedAt', 'worker']);
    await untouched(h, w, jobId, async () => refusedWith(await close(app, w.c, jobId), 'SHIFT_IN_PROGRESS'));
    const body = await endBody(h);
    expect((await call(app.gate as unknown as Gate32, 'post', `/workers/me/shifts/${first}/end`, w.w1, body)).status).toBe(200);
    expect(sent(await preview(app, w.c, jobId), 200).shiftsInProgress.map((x: any) => x.shiftId)).toEqual([second]);
  });
});

describe('G4-66 everything unfinished is named', () => {
  /** One of each kind of 4.9, beside a resolved issue and a corrected rejection, which are finished. */
  async function everything() {
    const w = await world(h);
    const expected: Item[] = [];
    const finished: string[] = [];
    let issues: { open: string; acknowledged: string; inProgress: string } | undefined;
    const job = await readyJob(h, w, async (made) => {
      const { jobId } = made;
      for (const [kind, decide] of [
        ['rejected_submission', async (type: 'timesheets' | 'reports' | 'expenses', id: string) => sent(await reject(app, w.c, type, id), 200)],
        ['withdrawn_submission', async (_type: string, id: string) => sent(await withdraw(app, w.w1, id), 200)],
      ] as const) {
        const ids = [(await sheetOn(w, made)).id, await reportOn(h, app, w, made), await sentExpense(app, w.w1, jobId)] as const;
        for (const [i, type] of (['timesheets', 'reports', 'expenses'] as const).entries()) await decide(type, ids[i]!);
        expected.push(...itemsOf(kind, ...ids));
      }
      const corrected = await sentExpense(app, w.w1, jobId);
      sent(await reject(app, w.c, 'expenses', corrected), 200);
      const again = await sentExpense(app, w.w1, jobId, { rejectedSubmissionRef: corrected });
      sent(await approveFresh(app, w.c, 'expenses', again), 200);
      finished.push(corrected);
      const raise = () => sentIssue(app, w.w1, jobId);
      issues = { open: await raise(), acknowledged: await raise(), inProgress: await raise() };
      const resolved = await raise();
      for (const step of ['acknowledge', 'start', 'resolve'] as const) await issueStep(app, w.c, resolved, step);
      await issueStep(app, w.c, issues.acknowledged, 'acknowledge');
      for (const step of ['acknowledge', 'start'] as const) await issueStep(app, w.c, issues.inProgress, step);
      finished.push(resolved);
      expected.push(...itemsOf('issue', issues.open, issues.acknowledged, issues.inProgress));
      const c = w.s.companyId;
      expected.push(...itemsOf('milestone', await seedItem(h, MILESTONES, c, jobId, w.s.ceo.userId)));
      expected.push(...itemsOf('deliverable', await seedItem(h, DELIVERABLES, c, jobId, w.s.ceo.userId)));
      expected.push(...itemsOf('rate_request', await seedRateRequest(h, c, { kind: 'special', jobId, workerId: w.s.worker1.userId, requestedBy: w.s.pm1.userId })));
      expected.push(...itemsOf('cancellation_request', await seedCancellationRequest(h, c, { jobId, requestedBy: w.s.pm1.userId })));
    });
    return { w, job, expected, finished, issues: issues! };
  }

  it('G4-66: naming none, some or all but one is 409 with every item and writes nothing; naming all closes and `job_closed` holds them', async () => {
    const { w, job, expected, finished } = await everything();
    const shown = sent(await preview(app, w.c, job.jobId), 200);
    expect(sorted(shown.unfinished)).toEqual(sorted(expected));
    expect([shown.pending, shown.unacknowledgedIssueIds]).toEqual([[], []]);
    const of = (kind: string) => expected.filter((i) => i.kind === kind).map((i) => i.id).sort();
    expect(shown.uncorrectedRejections.map((r: any) => r.submissionId).sort()).toEqual(of('rejected_submission'));
    expect(shown.unreplacedWithdrawals.map((r: any) => r.submissionId).sort()).toEqual(of('withdrawn_submission'));
    expect(shown.issues.map((r: any) => r.issueId).sort()).toEqual(of('issue'));
    await untouched(h, w, job.jobId, async () => {
      for (const acknowledged of [[], expected.slice(0, 5), expected.slice(1), expected.slice(0, -1)]) {
        const details = refusedWith(await close(app, w.c, job.jobId, { acknowledged }), 'UNFINISHED_ITEMS', `${acknowledged.length}`);
        expect(sorted(details.items)).toEqual(sorted(expected));
      }
    });
    await closed(w, job.jobId, expected);
    const [entry, ...more] = await jobAudit(h, job.jobId, 'job_closed');
    expect([more, entry!.actor_id, sorted(entry!.new_value.acknowledged), entry!.new_value.acknowledgedTotal]).toEqual([[], w.s.ceo.userId, sorted(expected), expected.length]);
    for (const id of finished) expect(JSON.stringify(entry!.new_value)).not.toContain(id);
    expect([await statusOf(h, job.jobId), await closedEvents(h, job.jobId)]).toEqual(['closed', 1]);
    expect((await h.ownerQuery(`SELECT status, count(*)::int AS n FROM review.submissions WHERE job_id = $1 GROUP BY 1 ORDER BY 1`, [job.jobId])).rows).toEqual([
      { status: 'approved', n: 1 }, { status: 'rejected', n: 4 }, { status: 'withdrawn', n: 3 },
    ]);
  });

  it('G4-66: an item added after the list was shown stops the closing; one that has gone is ignored and not recorded', async () => {
    const { w, job, expected, issues } = await everything();
    const added = await seedItem(h, MILESTONES, w.s.companyId, job.jobId, w.s.ceo.userId);
    await untouched(h, w, job.jobId, async () => {
      const details = refusedWith(await close(app, w.c, job.jobId, { acknowledged: expected }), 'UNFINISHED_ITEMS');
      expect(sorted(details.items)).toEqual(sorted([...expected, ...itemsOf('milestone', added)]));
    });
    for (const step of ['acknowledge', 'start', 'resolve'] as const) await issueStep(app, w.c, issues.open, step);
    const there = [...expected.filter((i) => i.id !== issues.open), ...itemsOf('milestone', added)];
    await closed(w, job.jobId, [...expected, ...itemsOf('milestone', added), ...randomItems(1)]);
    const [entry] = await jobAudit(h, job.jobId, 'job_closed');
    expect([sorted(entry!.new_value.acknowledged), entry!.new_value.acknowledgedTotal]).toEqual([sorted(there), there.length]);
  });

  it('G4-66: 5,001 names are 400 and nothing is written', async () => {
    const w = await world(h);
    const job = await readyJob(h, w);
    await untouched(h, w, job.jobId, async () => refusedWith(await close(app, w.c, job.jobId, { acknowledged: randomItems(5001) }), 'VALIDATION_ERROR'));
    await closed(w, job.jobId, randomItems(5000));
  });
});

describe('G4-67 after closing', () => {
  it('G4-67: corrections, reports, issues, an issue\'s change and an upload are refused; a withdrawal and the reads are as before', async () => {
    const w = await world(h);
    const photo = file(100, 'image/jpeg');
    const made = { gone: '', back: '', done: '', sheetShift: '', sheet: '', reportShift: '', spare: '', issue: '' };
    const job = await readyJob(h, w, async (on) => {
      const sheet = await sheetOn(w, on);
      sent(await reject(app, w.c, 'timesheets', sheet.id), 200);
      [made.sheet, made.sheetShift] = [sheet.id, sheet.shift.shiftId];
      made.reportShift = await bareShift(h, w, on);
      made.gone = await sentReport(app, w.w1, made.reportShift);
      sent(await reject(app, w.c, 'reports', made.gone), 200);
      made.spare = await bareShift(h, w, on);
      made.back = await sentExpense(app, w.w1, on.jobId);
      sent(await withdraw(app, w.w1, made.back), 200);
      made.done = await sentExpense(app, w.w1, on.jobId);
      sent(await approveFresh(app, w.c, 'expenses', made.done), 200);
      made.issue = await sentIssue(app, w.w1, on.jobId, { photos: [photo] });
    });
    await closed(w, job.jobId, await items(w, job.jobId));
    await untouched(h, w, job.jobId, async () => {
      const refusedSend = async (path: string, body: Body) => refusedWith(await post(app.gate, w.w1, path, body), 'JOB_NOT_OPEN', path);
      await refusedSend('/me/timesheets', correction(made.sheetShift, made.sheet));
      await refusedSend('/me/reports', report(made.reportShift, { rejectedSubmissionRef: made.gone }));
      await refusedSend('/me/reports', report(made.spare));
      await refusedSend('/me/issues', { ...sentIssueBody(job.jobId) });
      refusedWith(await post(app.gate, w.c, `/issues/${made.issue}/acknowledge`), 'JOB_NOT_OPEN');
      refusedWith(await post(app.gate, w.w1, `/me/files/${photo.fileId}/upload`), 'JOB_NOT_OPEN');
      sent(await withdraw(app, w.w1, made.back), 200);
      refusedWith(await withdraw(app, w.w1, made.gone), 'ALREADY_DECIDED');
      refusedWith(await withdraw(app, w.w1, made.done), 'ALREADY_DECIDED');
    });
    for (const [token, path] of [[w.w1, '/me/submissions'], [w.w1, '/me/issues'], [w.c, '/submissions'], [w.p1, '/issues']] as const) {
      expect(sent(await get(app.gate, token, path), 200).length, path).toBeGreaterThan(0);
    }
    sent(await view(app, w.p1, 'reports', made.gone), 200);
  });
});

/** An issue's body with ids of its own, for a sending that must be refused. */
function sentIssueBody(jobId: string): Body {
  return { issueId: randomUUID(), jobId, issueType: 'access', severity: 'operational', title: 'Gate issue', description: 'Gate issue description', costRequest: false, photos: [], offlineQueued: false };
}

describe('G4-68 closing twice, and jobs that cannot be closed', () => {
  it('G4-68: a repeated closing answers `closed` and writes nothing: no row, entry or event, and history reads the same', async () => {
    const w = await world(h);
    let id = '';
    const job = await readyJob(h, w, async (made) => {
      id = await sentExpense(app, w.w1, made.jobId);
      sent(await approveFresh(app, w.c, 'expenses', id), 200);
    });
    await closed(w, job.jobId);
    const history = async () => sent(await get(app.gate, w.c, '/submissions'), 200);
    const before = await history();
    await untouched(h, w, job.jobId, async () => {
      await closed(w, job.jobId);
      await closed(w, job.jobId, randomItems(2));
    });
    expect(await history()).toEqual(before);
    expect([await closedEvents(h, job.jobId), (await jobAudit(h, job.jobId, 'job_closed')).length]).toEqual([1, 1]);
  });

  it('G4-68: two CEOs at once: one `closed`, the other JOB_NOT_OPEN, one entry and event, and the resend answers `closed`', async () => {
    const w = await world(h);
    const job = await readyJob(h, w);
    const second = await tokenFor(h, await seedUser(h, { companyId: w.s.companyId, role: 'ceo' }));
    const [one, two] = await behindTheJob(h, job.jobId, () => close(app, w.c, job.jobId), () => close(app, second, job.jobId));
    expect(sent(one, 200)).toEqual({ outcome: 'closed' });
    refusedWith(two, 'JOB_NOT_OPEN');
    expect(sent(await close(app, second, job.jobId), 200)).toEqual({ outcome: 'closed' });
    expect([await closedEvents(h, job.jobId), (await jobAudit(h, job.jobId, 'job_closed')).length]).toEqual([1, 1]);
  });

  it.each([
    ['a cancelled job', 'cancelled', 'JOB_NOT_OPEN'], ['an active job', 'active', 'INVALID_TRANSITION'],
  ] as const)('G4-68: %s is refused as %s is, and nothing is written', async (_name, status, code) => {
    const w = await world(h);
    const job = await readyJob(h, w, undefined, status);
    await untouched(h, w, job.jobId, async () => refusedWith(await close(app, w.c, job.jobId), code));
  });

  it('G4-68: a job with a shift open is SHIFT_IN_PROGRESS, and nothing is written', async () => {
    const w = await world(h);
    const job = await readyJob(h, w);
    await seedShift(h, {
      companyId: w.s.companyId, jobId: job.jobId, workerId: w.s.worker1.userId, assignmentId: job.assignmentId,
      startedAt: await msIso(h, -3600), endedAt: null,
    });
    await untouched(h, w, job.jobId, async () => refusedWith(await close(app, w.c, job.jobId), 'SHIFT_IN_PROGRESS'));
  });
});

const leave = (userId: string) => h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [userId]);
const back = (userId: string) => returnUser(h, userId);

describe('G4-90, 91, 106 archived people and closing', () => {
  it('G4-90: with the PM archived the CEO decides and resolves, a new PM decides, and both jobs close, the one whose PM stays archived too', async () => {
    const w = await world(h);
    const made = { opened: '', other: '', issue: '' };
    const first = await readyJob(h, w, async (on) => {
      made.opened = await sentExpense(app, w.w1, on.jobId);
      made.other = await sentExpense(app, w.w1, on.jobId);
      made.issue = await sentIssue(app, w.w1, on.jobId);
    });
    const second = await readyJob(h, w);
    await reviewTokenOf(app, w.p1, 'expenses', made.opened);
    await leave(w.s.pm1.userId);
    sent(await approveFresh(app, w.c, 'expenses', made.opened), 200);
    for (const step of ['acknowledge', 'start', 'resolve'] as const) await issueStep(app, w.c, made.issue, step);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [first.jobId, w.s.pm2.userId]);
    sent(await approveFresh(app, w.p2, 'expenses', made.other), 200);
    await closed(w, first.jobId);
    await closed(w, second.jobId);
  });

  it('G4-106: an archived worker\'s rejected report and expense show `archived`, are named at closing and stay rejected', async () => {
    const w = await world(h);
    const made = { report: '', cost: '' };
    const job = await readyJob(h, w, async (on) => {
      made.report = await reportOn(h, app, w, on);
      made.cost = await sentExpense(app, w.w1, on.jobId);
      sent(await reject(app, w.p1, 'reports', made.report), 200);
      sent(await reject(app, w.p1, 'expenses', made.cost), 200);
    });
    await leave(w.s.worker1.userId);
    const listed = sent(await get(app.gate, w.p1, '/submissions?status=rejected'), 200);
    expect(listed.map((r: any) => [r.submissionId, r.submitter.archived]).sort()).toEqual([[made.cost, true], [made.report, true]].sort());
    expect(sent(await view(app, w.p1, 'reports', made.report), 200).submitter.archived).toBe(true);
    const acknowledged = itemsOf('rejected_submission', made.report, made.cost);
    expect(sorted(await items(w, job.jobId))).toEqual(sorted(acknowledged));
    await closed(w, job.jobId, acknowledged);
    expect((await headers([made.report, made.cost])).map((r) => r.status)).toEqual(['rejected', 'rejected']);
  });

  it('G4-91: after the closing, archiving and reactivating change no list, and only the rejected cost can still be sent again', async () => {
    const w = await world(h);
    const made = { sheet: '', cost: '' };
    const job = await readyJob(h, w, async (on) => {
      made.sheet = (await sheetOn(w, on)).id;
      made.cost = await sentExpense(app, w.w1, on.jobId);
      sent(await reject(app, w.c, 'timesheets', made.sheet), 200);
      sent(await reject(app, w.c, 'expenses', made.cost), 200);
      await sentIssue(app, w.w1, on.jobId);
    });
    await closed(w, job.jobId, await items(w, job.jobId));
    const lists = async () => {
      const out: unknown[] = [];
      for (const path of ['/queue', '/submissions', '/issues']) {
        out.push(sent(await get(app.gate, w.c, path), 200).map((r: any) => [r.submissionId ?? r.issueId, r.status]));
      }
      return out;
    };
    const mine = async () =>
      sent(await get(app.gate, await tokenFor(h, w.s.worker1), '/me/submissions'), 200).map((r: any) => [r.submissionId, r.status, r.canCorrect]).sort();
    const [before, own] = [await lists(), await mine()];
    expect(own).toEqual([[made.cost, 'rejected', true], [made.sheet, 'rejected', false]].sort());
    await leave(w.s.worker1.userId);
    expect(await lists()).toEqual(before);
    await back(w.s.worker1.userId);
    expect([await lists(), await mine()]).toEqual([before, own]);
  });
});

describe('G4-113 after late hours were accepted', () => {
  it('G4-113: the job closes, the hours cannot be corrected or reported on, a cost is late, the approval repeats and they are no loss', async () => {
    const w = await world(h);
    const made = { sheet: '', shift: '', cost: '' };
    const job = await readyJob(h, w, async (on) => {
      // Accepted late hours as the owner leaves them: approved, with `held_shift_id` set.
      const sheet = await timesheet(h, w.s, { jobId: on.jobId, assignmentId: on.assignmentId, held: true });
      await h.ownerQuery(`UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1`, [sheet.id, w.s.ceo.userId]);
      [made.sheet, made.shift] = [sheet.id, sheet.shift.shiftId];
      made.cost = await sentExpense(app, w.w1, on.jobId);
      sent(await reject(app, w.c, 'expenses', made.cost), 200);
    });
    const lossesOf = () => {
      const context = h.userContext({ role: 'ceo', companyId: w.s.companyId, userId: w.s.ceo.userId });
      return losses!.deps.runInTransaction(context as never, (uow) => losses!.port.lossesForJob(uow, job.jobId)) as Promise<any>;
    };
    // The control: the rejected cost is a loss, the hours are not.
    expect(JSON.stringify(await lossesOf())).toContain(made.cost);
    expect(JSON.stringify(await lossesOf())).not.toContain(made.sheet);
    const shown = sent(await preview(app, w.c, job.jobId), 200);
    expect(sorted(shown.unfinished)).toEqual(sorted(itemsOf('rejected_submission', made.cost)));
    await closed(w, job.jobId, shown.unfinished);
    await untouched(h, w, job.jobId, async () => {
      refusedWith(await post(app.gate, w.w1, '/me/timesheets', { submissionId: randomUUID(), shiftId: made.shift, workedSeconds: 3600, breakMinutes: 0, offlineQueued: false }), 'JOB_NOT_OPEN');
      refusedWith(await post(app.gate, w.w1, '/me/reports', report(made.shift)), 'JOB_NOT_OPEN');
      expect(sent(await approve(app, w.c, 'timesheets', made.sheet, { reviewToken: 'a'.repeat(64) }), 200).status).toBe('approved');
    });
    const late = await sentExpense(app, w.w1, job.jobId);
    expect((await headers([late]))[0]!.arrived_late).toBe(true);
    expect(sent(await preview(app, w.c, job.jobId), 200).jobStatus).toBe('closed');
    expect(JSON.stringify(await lossesOf())).not.toContain(made.sheet);
  });
});

describe('G4-132 a serious problem and closing', () => {
  it.each(['safety', 'critical'] as const)('G4-132: an open %s problem is refused with its id; acknowledged, it is named and the job closes', async (severity) => {
    const w = await world(h);
    let id = '';
    const job = await readyJob(h, w, async (on) => {
      id = await sentIssue(app, w.w1, on.jobId, { severity });
    });
    expect(sent(await preview(app, w.c, job.jobId), 200).unacknowledgedIssueIds).toEqual([id]);
    await untouched(h, w, job.jobId, async () => {
      for (const acknowledged of [[], itemsOf('issue', id)]) {
        expect(refusedWith(await close(app, w.c, job.jobId, { acknowledged }), 'ISSUE_UNACKNOWLEDGED').issueIds).toEqual([id]);
      }
    });
    await issueStep(app, w.c, id, 'acknowledge');
    await untouched(h, w, job.jobId, async () => refusedWith(await close(app, w.c, job.jobId), 'UNFINISHED_ITEMS'));
    await closed(w, job.jobId, itemsOf('issue', id));
  });

  it.each([true, false])('G4-132: a safety problem against the closing at the same instant, the problem first: %s', async (first) => {
    const w = await world(h);
    const job = await readyJob(h, w);
    const body: Body = { ...sentIssueBody(job.jobId), severity: 'safety' };
    const raise = () => post(app.gate, w.w1, '/me/issues', body);
    const shut = () => close(app, w.c, job.jobId);
    if (first) {
      const [made, answer] = await behindTheJob(h, job.jobId, raise, shut);
      sent(made);
      expect(refusedWith(answer, 'ISSUE_UNACKNOWLEDGED').issueIds).toEqual([body.issueId]);
    } else {
      const [answer, made] = await behindTheJob(h, job.jobId, shut, raise);
      expect(sent(answer, 200)).toEqual({ outcome: 'closed' });
      refusedWith(made, 'JOB_NOT_OPEN');
    }
  });
});
