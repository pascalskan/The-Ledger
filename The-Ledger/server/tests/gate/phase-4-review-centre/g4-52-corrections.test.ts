/**
 * G4-52 to 57, 78, 81, 82, 88, 96, 97, 108, and the correction halves of G4-61, 98, 122, 127 and 128. Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.3 (`requires_ceo`), 4.5 (lineage, flags), 4.13, 4.15, 5.1, 6.3 and 9.5.
 * Job M3b. Rejections and withdrawals go through M3a's routes.
 *
 * Red under: two corrections counted (52); the reference not compared, or a decided or live row ignored (53); a rate
 * resolved again, no flag or no ceiling (54); `requires_ceo` not inherited (55); a withdrawn row kept live (56); the
 * role or the assignment asked of a correction (57, 127); a flag between expenses wrong (78, 108); a break change not
 * flagged (81); the bound on a corrected break dropped, off by one, fixed at 16 hours or taken from the worked time (54);
 * a correction on another job counted as correcting this one (78); the chain shown past the viewer's scope (82); a correction not counted, or a shift end or a PM's close
 * counted (96, 97); a carried file counted or copied (98).
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { start } from '../../support/phase2/http.ts';
import type { Gate32 } from '../../support/phase3/api-2.ts';
import { lifecycle } from '../../support/phase3/lifecycle.ts';
import { auditEntries, recordedEvents, seedWorkerRate } from '../../support/phase3/part-1.ts';
import { moveJob } from '../../support/phase3/part-2.ts';
import { close, msIso, seedShift, shifted } from '../../support/phase3/shifts.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import {
  bulkFiles, bulkIssues, expense, file, get, issue, jobIn, newHand, post, realModules, refusal, removeWithGrace, report, sent, shiftOn,
  still, tokenFor, type Body, type Hand,
} from '../../support/phase4/intake.ts';
import {
  headerRow, open, ownDate, ownerDecide, reject, reviewBench, sentExpense, sentReport, timesheet, view, withdraw, type Bench, type Made,
} from '../../support/phase4/review.ts';
import { committed, expenseOf, insertRow, submissionsOf } from '../../support/phase4/seeds.ts';

let h: Harness;
let app: Bench;
let s: Scene;
const t = { c: '', p1: '', w1: '', w2: '' };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
  app = await reviewBench(h);
  for (const [key, user] of [['c', s.ceo], ['p1', s.pm1], ['w1', s.worker1], ['w2', s.worker2]] as const) t[key] = await tokenFor(h, user);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const rejected = async (kind: 'timesheets' | 'reports' | 'expenses', id: string) => sent(await reject(app, t.c, kind, id), 200);
/** UC4-02's body. */
const sheetBody = (shiftId: string, ref?: string, more: Body = {}): Body => ({
  submissionId: randomUUID(), shiftId, ...(ref === undefined ? {} : { rejectedSubmissionRef: ref }), workedSeconds: 3600, breakMinutes: 0,
  offlineQueued: false, ...more,
});
const correctSheet = (body: Body, token = t.w1) => post(app.gate, token, '/me/timesheets', body);
const rejectedSheet = async (v: Parameters<typeof timesheet>[2] = {}): Promise<Made> => {
  const made = await timesheet(h, s, v);
  await rejected('timesheets', made.id);
  return made;
};
const expenseBody = (more: Body = {}) => expense(s.j1, { dateIncurred: ownDate(), ...more });
const sendExpense = (body: Body, token = t.w1) => post(app.gate, token, '/me/expenses', body);
const rejectedExpense = async (more: Body = {}, token = t.w1) => {
  const id = await sentExpense(app, token, s.j1, more);
  await rejected('expenses', id);
  return id;
};
const flagsOf = async (kind: 'timesheets' | 'expenses', id: string, token = t.c): Promise<Record<string, any>> =>
  Object.fromEntries(sent(await open(app, token, kind, id), 200).flags.map((f: any) => [f.code, f]));
const typesOf = async (id: string) => (await auditEntries(h, s.companyId, { sourceObjectId: id })).map((e) => e.entry_type).sort();
const mine = async (id: string, token = t.w1) => sent(await get(app.gate, token, `/me/submissions/${id}`), 200);

describe('G4-52, 53 one correction of one rejection', () => {
  it('G4-52: of two corrections of one expense, or of one timesheet, at once one is taken; a withdrawn one blocks none', async () => {
    const cost = await rejectedExpense();
    const costs = await Promise.all([1, 2].map(() => start(sendExpense(expenseBody({ rejectedSubmissionRef: cost, deviceId: randomUUID() })))));
    expect(costs.map((r) => [r.status, r.body.error?.code]).sort()).toEqual([[201, undefined], [409, 'CORRECTION_EXISTS']]);
    const sheet = await rejectedSheet();
    const sheets = await Promise.all([1, 2].map(() => start(correctSheet(sheetBody(sheet.shift.shiftId, sheet.id)))));
    expect(sheets.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await submissionsOf(h, s.companyId, sheet.shift.shiftId)).map((r) => r.header.status)).toEqual(['rejected', 'pending_review']);
    const other = await rejectedExpense();
    const first = expenseBody({ rejectedSubmissionRef: other });
    sent(await sendExpense(first));
    sent(await withdraw(app, t.w1, first.submissionId as string), 200);
    sent(await sendExpense(expenseBody({ rejectedSubmissionRef: other })));
  });

  it.each(['reports', 'timesheets'] as const)('G4-53: %s: no reference, an older one, another\'s and a pending row\'s are CORRECTION_REQUIRED; a live row EXISTS', async (kind) => {
    const sheet = await timesheet(h, s);
    const { shiftId } = sheet.shift;
    const path = kind === 'reports' ? '/me/reports' : '/me/timesheets';
    const body = (ref?: string): Body =>
      kind === 'reports' ? report(shiftId, ref === undefined ? {} : { rejectedSubmissionRef: ref }) : sheetBody(shiftId, ref);
    const colleague = await sentExpense(app, t.w2, s.j1);
    let older: string;
    let latest: string;
    if (kind === 'reports') {
      older = await sentReport(app, t.w1, shiftId);
      await rejected(kind, older);
      latest = await sentReport(app, t.w1, shiftId, { rejectedSubmissionRef: older });
    } else {
      older = sheet.id;
      await rejected(kind, older);
      latest = sent(await correctSheet(sheetBody(shiftId, older))).submissionId;
    }
    await rejected(kind, latest);
    const pending = await sentExpense(app, t.w1, s.j1);
    await still(h, s.companyId, async () => {
      for (const ref of [undefined, older, colleague, pending]) {
        const details = refusal(await post(app.gate, t.w1, path, body(ref)), 'CORRECTION_REQUIRED', String(ref));
        expect(details.rejectedSubmissionId).toBe(latest);
      }
    });
    sent(await post(app.gate, t.w1, path, body(latest)));
    const exists = kind === 'reports' ? 'REPORT_EXISTS' : 'TIMESHEET_EXISTS';
    await still(h, s.companyId, async () => refusal(await post(app.gate, t.w1, path, body(latest)), exists));
  });

  it('G4-53: an expense: another\'s row 404, an own pending one not allowed, a corrected one exists, no reference is a new expense', async () => {
    const colleague = await sentExpense(app, t.w2, s.j1);
    await rejected('expenses', colleague);
    const pending = await sentExpense(app, t.w1, s.j1);
    const corrected = await rejectedExpense();
    expect((await mine(corrected)).canCorrect).toBe(true);
    sent(await sendExpense(expenseBody({ rejectedSubmissionRef: corrected })));
    expect((await mine(corrected)).canCorrect).toBe(false);
    await still(h, s.companyId, async () => {
      refusal(await sendExpense(expenseBody({ rejectedSubmissionRef: colleague })), 'NOT_FOUND');
      refusal(await sendExpense(expenseBody({ rejectedSubmissionRef: pending })), 'CORRECTION_NOT_ALLOWED');
      refusal(await sendExpense(expenseBody({ rejectedSubmissionRef: corrected })), 'CORRECTION_EXISTS');
    });
    sent(await sendExpense(expenseBody()));
  });

  it('G4-61: a correction writes the resubmitted and pending entries and one `…Resubmitted` event with its reference', async () => {
    const cost = await rejectedExpense();
    const next = expenseBody({ rejectedSubmissionRef: cost });
    sent(await sendExpense(next));
    const id = next.submissionId as string;
    expect(await typesOf(id)).toEqual(['expense_pending_review', 'expense_resubmitted', 'submission_correction_created', 'submission_pending_review', 'submission_resubmitted']);
    expect((await recordedEvents(h, s.companyId, { sourceObjectId: id })).map((e) => [e.event_type, e.payload])).toEqual([
      ['ExpenseResubmitted', { submissionId: id, jobId: s.j1, submitterId: s.worker1.userId, requiresCeo: false, rejectedSubmissionRef: cost, workOf: null }],
    ]);
    const sheet = await rejectedSheet();
    const second = sheetBody(sheet.shift.shiftId, sheet.id);
    sent(await correctSheet(second));
    const sheetId = second.submissionId as string;
    expect(await typesOf(sheetId)).toEqual(['submission_correction_created', 'submission_pending_review', 'submission_resubmitted', 'timesheet_pending_review', 'timesheet_resubmitted']);
    expect((await recordedEvents(h, s.companyId, { sourceObjectId: sheetId })).map((e) => [e.event_type, e.payload])).toEqual([
      ['TimesheetResubmitted', { submissionId: sheetId, jobId: s.j1, submitterId: s.worker1.userId, requiresCeo: false, rejectedSubmissionRef: sheet.id }],
    ]);
    await still(h, s.companyId, async () => {
      sent(await correctSheet(second), 200);
      refusal(await correctSheet({ ...second, breakMinutes: 1 }), 'SUBMISSION_KEY_REUSED');
    });
  });
});

describe('G4-54, 55, 81 what a correction keeps', () => {
  it('G4-54: the price is copied after a rate change and `hours_differ` shows; up to 57600 seconds, one more is HOURS_ABOVE_LIMIT', async () => {
    const sheet = await rejectedSheet();
    await seedWorkerRate(h, s.companyId, s.worker1.userId, s.ceo.userId, { rate: '99.00', setAt: new Date() });
    await still(h, s.companyId, async () => {
      expect(refusal(await correctSheet(sheetBody(sheet.shift.shiftId, sheet.id, { workedSeconds: 57_601 })), 'HOURS_ABOVE_LIMIT').maxSeconds).toBe(57_600);
    });
    const body = sheetBody(sheet.shift.shiftId, sheet.id, { workedSeconds: 57_600 });
    const data = sent(await correctSheet(body));
    expect(Object.keys(data)).not.toContain('pricing');
    const row = (await submissionsOf(h, s.companyId, sheet.shift.shiftId))[1]!;
    expect([row.rate, row.pricing.rate_source, row.pricing.rate_set_by, row.pricing.billable_seconds, row.gross]).toEqual([
      '18.00', 'worker_profile', s.ceo.userId, 57_600, '288.00',
    ]);
    expect((await flagsOf('timesheets', body.submissionId as string)).hours_differ).toEqual({ code: 'hours_differ' });
  });

  it('G4-54: a shift longer than 16 hours may be corrected to its own clocked time and not a second more', async () => {
    const sheet = await rejectedSheet({ start: -20 * 86400, seconds: 72_000 });
    await still(h, s.companyId, async () => {
      expect(refusal(await correctSheet(sheetBody(sheet.shift.shiftId, sheet.id, { workedSeconds: 72_001 })), 'HOURS_ABOVE_LIMIT').maxSeconds).toBe(72_000);
    });
    sent(await correctSheet(sheetBody(sheet.shift.shiftId, sheet.id, { workedSeconds: 72_000 })));
  });

  it.each([
    ['of one hour', -22 * 86400, 3600, 960],
    ['of 20 hours', -24 * 86400, 72_000, 1200],
  ] as const)('G4-54: on a shift %s a corrected break at the bound is refused and one minute below it is taken', async (_shift, start, seconds, bound) => {
    // Shorter than the longer of 16 hours and the shift from start to end (UC4-02).
    // The long shift had an hour's break, so its worked time (1140 minutes) is not its start-to-end time (1200).
    const sheet = await rejectedSheet(seconds === 3600 ? { start, seconds } : {
      start, seconds, breakMinutes: 60, timesheet: { worked_seconds: 68_400 },
      pricing: { worked_seconds: 68_400, billable_seconds: 68_400, gross_value: '342.00' },
    });
    const send = (breakMinutes: number) => correctSheet(sheetBody(sheet.shift.shiftId, sheet.id, { breakMinutes }));
    await still(h, s.companyId, async () => {
      expect(JSON.stringify(refusal(await send(bound), 'VALIDATION_ERROR'))).toContain('breakMinutes');
    });
    sent(await send(bound - 1));
  });

  it('G4-55: a CEO-only expense corrected to 10.00, not billable, still requires the CEO', async () => {
    const dear = await rejectedExpense({ amount: '600.00' });
    const next = expenseBody({ rejectedSubmissionRef: dear, amount: '10.00' });
    sent(await sendExpense(next));
    expect((await headerRow(h, next.submissionId as string)).requires_ceo).toBe(true);
    await still(h, s.companyId, async () => refusal(await open(app, t.p1, 'expenses', next.submissionId as string), 'CEO_REQUIRED'));
  });

  it('G4-81: a break cut from 60 minutes to none with the same worked time is `hours_differ`; the detail has both receipt times', async () => {
    const sheet = await rejectedSheet({
      start: -19 * 86400, seconds: 7200, breakMinutes: 60, timesheet: { worked_seconds: 3600 },
      pricing: { worked_seconds: 3600, billable_seconds: 3600, gross_value: '18.00' },
    });
    const body = sheetBody(sheet.shift.shiftId, sheet.id);
    sent(await correctSheet(body));
    const data = sent(await open(app, t.p1, 'timesheets', body.submissionId as string), 200);
    expect(data.flags.map((f: any) => f.code)).toContain('hours_differ');
    expect([typeof data.startReceivedAt, typeof data.endReceivedAt]).toEqual(['string', 'string']);
  });
});

describe('G4-56, 57, 127, 128 who may correct, and when', () => {
  it('G4-56: a withdrawn timesheet is replaced from the same shift and a withdrawn report sent again; one row is live', async () => {
    const sheet = await timesheet(h, s);
    sent(await withdraw(app, t.w1, sheet.id), 200);
    sent(await correctSheet(sheetBody(sheet.shift.shiftId)));
    const first = await sentReport(app, t.w1, sheet.shift.shiftId);
    sent(await withdraw(app, t.w1, first), 200);
    await sentReport(app, t.w1, sheet.shift.shiftId);
    const live = await h.ownerQuery(
      `SELECT submission_type, count(*)::int AS n FROM review.submissions WHERE shift_id = $1 AND status = 'pending_review' GROUP BY 1 ORDER BY 1`, [sheet.shift.shiftId],
    );
    expect(live.rows).toEqual([{ submission_type: 'report', n: 1 }, { submission_type: 'timesheet', n: 1 }]);
  });

  it('G4-57, 127: a removed worker corrects a rejection past the grace period, on the same job; onto another job it is a first-time cost', async () => {
    const hand = await newHand(h, s);
    const shiftId = await shiftOn(h, s, s.j1, hand.user.userId, hand.onJ1);
    const written = await sentReport(app, hand.token, shiftId);
    await rejected('reports', written);
    const sheet = await timesheet(h, s, { worker: hand.user, assignmentId: hand.onJ1 });
    await rejected('timesheets', sheet.id);
    const [onSame, onOther] = [await rejectedExpense({}, hand.token), await rejectedExpense({}, hand.token)];
    await removeWithGrace(h, s, hand.onJ1, 5, 3);
    await removeWithGrace(h, s, hand.onJ2, 5, 3);
    await still(h, s.companyId, async () => {
      refusal(await sendExpense(expense(s.j2, { dateIncurred: ownDate(), rejectedSubmissionRef: onOther }), hand.token), 'GRACE_PERIOD_ENDED');
    });
    const kept = expenseBody({ rejectedSubmissionRef: onSame });
    sent(await sendExpense(kept, hand.token));
    expect((await h.ownerQuery('SELECT assignment_removed_at IS NOT NULL AS removed FROM review.expense_submissions WHERE submission_id = $1', [kept.submissionId])).rows).toEqual([{ removed: true }]);
    sent(await post(app.gate, hand.token, '/me/reports', report(shiftId, { rejectedSubmissionRef: written })));
    sent(await correctSheet(sheetBody(sheet.shift.shiftId, sheet.id), hand.token));
  });

  it('G4-57: a worker promoted to PM corrects their rejection and sends a queued cost and problem, then resends them', async () => {
    const hand = await newHand(h, s);
    const cost = await rejectedExpense({}, hand.token);
    await h.ownerQuery(`UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1`, [hand.user.userId]);
    const token = await tokenFor(h, { ...hand.user, role: 'pm' });
    sent(await sendExpense(expenseBody({ rejectedSubmissionRef: cost }), token));
    const queued = expenseBody();
    const problem = issue(s.j1);
    for (const status of [201, 200]) {
      sent(await sendExpense(queued, token), status);
      sent(await post(app.gate, token, '/me/issues', problem), status);
    }
  });

  it('G4-128: a correction on a finished job is a late cost; one moved to an open job is not, and the reverse is; a report or timesheet correction is JOB_NOT_OPEN', async () => {
    const { jobId, assignments } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const shiftId = await shiftOn(h, s, jobId, s.worker1.userId, assignments[0]!);
    const sheet = await timesheet(h, s, { jobId, assignmentId: assignments[0]! });
    await rejected('timesheets', sheet.id);
    const written = await sentReport(app, t.w1, shiftId);
    await rejected('reports', written);
    const [a, b] = [await sentExpense(app, t.w1, jobId), await sentExpense(app, t.w1, jobId)];
    const c = await rejectedExpense();
    await rejected('expenses', a);
    await rejected('expenses', b);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, jobId, next, s.ceo.userId);
    const late = async (job: string, ref: string) => {
      const body = expense(job, { dateIncurred: ownDate(), rejectedSubmissionRef: ref });
      sent(await sendExpense(body));
      return (await headerRow(h, body.submissionId as string)).arrived_late;
    };
    expect([await late(jobId, a), await late(s.j1, b), await late(jobId, c)]).toEqual([true, false, true]);
    await still(h, s.companyId, async () => {
      refusal(await post(app.gate, t.w1, '/me/reports', report(shiftId, { rejectedSubmissionRef: written })), 'JOB_NOT_OPEN');
      refusal(await correctSheet(sheetBody(sheet.shift.shiftId, sheet.id)), 'JOB_NOT_OPEN');
    });
  });
});

describe('G4-78, 108 flags between expenses', () => {
  const costAt = async (date: string, amount: string, token = t.w1, jobId = s.j1, more: Body = {}) => {
    const body = expense(jobId, { dateIncurred: date, amount, ...more });
    sent(await post(app.gate, token, '/me/expenses', body));
    return body.submissionId as string;
  };

  it.each(['rejected', 'withdrawn'] as const)('G4-78: a 600.00 cost %s, then 400.00 afresh: `uncorrected_ceo_expense`, on the same day `same_day_expenses` too; gone once corrected', async (how) => {
    const hand = await newHand(h, s);
    const day = ownDate();
    const dear = await costAt(day, '600.00', hand.token);
    if (how === 'rejected') await rejected('expenses', dear);
    else sent(await withdraw(app, hand.token, dear), 200);
    const rows = [{ submissionId: dear, status: how, requiresCeo: true }];
    const same = await flagsOf('expenses', await costAt(day, '400.00', hand.token));
    expect(same.same_day_expenses).toEqual({ code: 'same_day_expenses', rows });
    expect(same.uncorrected_ceo_expense).toEqual({ code: 'uncorrected_ceo_expense', rows });
    const later = await costAt(ownDate(), '400.00', hand.token);
    const other = await flagsOf('expenses', later);
    expect([other.same_day_expenses, other.uncorrected_ceo_expense]).toEqual([undefined, { code: 'uncorrected_ceo_expense', rows }]);
    if (how === 'rejected') {
      await costAt(ownDate(), '600.00', hand.token, s.j1, { rejectedSubmissionRef: dear });
      expect((await flagsOf('expenses', later)).uncorrected_ceo_expense).toBeUndefined();
    }
  });

  it.each([
    ['the original needed the CEO', '600.00', false],
    ['only the withdrawn correction needed the CEO', '400.00', true],
  ] as const)('G4-78: a correction withdrawn and sent again, where %s: flag left %s', async (_what, first, flagged) => {
    const hand = await newHand(h, s);
    const original = await costAt(ownDate(), first, hand.token);
    await rejected('expenses', original);
    const gone = await costAt(ownDate(), '600.00', hand.token, s.j1, { rejectedSubmissionRef: original });
    sent(await withdraw(app, hand.token, gone), 200);
    // Sent again, under the CEO's figure: it stays CEO-only only where the original was.
    await costAt(ownDate(), '400.00', hand.token, s.j1, { rejectedSubmissionRef: original });
    const later = await flagsOf('expenses', await costAt(ownDate(), '20.00', hand.token));
    expect(later.uncorrected_ceo_expense).toEqual(
      flagged ? { code: 'uncorrected_ceo_expense', rows: [{ submissionId: gone, status: 'withdrawn', requiresCeo: true }] } : undefined,
    );
  });

  it.each([['another job', false], ['the same job', true]] as const)(
    'G4-78: a 600.00 cost rejected and corrected for 20.00 on %s: a fresh cost on the first job, flag gone %s', async (_where, same) => {
      const hand = await newHand(h, s);
      const dear = await costAt(ownDate(), '600.00', hand.token);
      await rejected('expenses', dear);
      await costAt(ownDate(), '20.00', hand.token, same ? s.j1 : s.j2, { rejectedSubmissionRef: dear });
      const fresh = await flagsOf('expenses', await costAt(ownDate(), '20.00', hand.token));
      expect(fresh.uncorrected_ceo_expense).toEqual(
        same ? undefined : { code: 'uncorrected_ceo_expense', rows: [{ submissionId: dear, status: 'rejected', requiresCeo: true }] },
      );
    });

  it('G4-108: a colleague\'s cost of the same date and amount flags both sides; another amount, job or a rejected one does not', async () => {
    const day = ownDate();
    const original = await costAt(day, '77.00');
    await rejected('expenses', original);
    const theirs = await costAt(day, '77.00', t.w2);
    const corrected = await costAt(day, '77.00', t.w1, s.j1, { rejectedSubmissionRef: original });
    for (const [id, other] of [[corrected, theirs], [theirs, corrected]] as const) {
      expect((await flagsOf('expenses', id)).same_cost_other_sender).toEqual({
        code: 'same_cost_other_sender', rows: [{ submissionId: other, status: 'pending_review', requiresCeo: false }],
      });
    }
    const none = async (date: string, amount: string, job: string) => {
      const id = await costAt(date, amount, t.w1, job);
      expect((await flagsOf('expenses', id)).same_cost_other_sender).toBeUndefined();
    };
    await none(day, '77.01', s.j1);
    await none(day, '77.00', s.j2);
    const day2 = ownDate();
    await rejected('expenses', await costAt(day2, '88.00', t.w2));
    await none(day2, '88.00', s.j1);
  });
});

describe('G4-82 a chain across jobs', () => {
  it('G4-82: a PM reading a correction of another PM\'s job sees no entry for it and `chainHasHidden`; the audit names the previous job', async () => {
    const first = await sentExpense(app, t.w1, s.j2);
    await rejected('expenses', first);
    const next = expenseBody({ rejectedSubmissionRef: first });
    sent(await sendExpense(next));
    const id = next.submissionId as string;
    const data = sent(await open(app, t.p1, 'expenses', id), 200);
    expect([data.chainHasHidden, JSON.stringify(data.chain).includes(first)]).toEqual([true, false]);
    const whole = sent(await view(app, t.c, 'expenses', id), 200);
    expect([whole.chainHasHidden, JSON.stringify(whole.chain).includes(first), whole.flags.map((f: any) => f.code).includes('resubmission')]).toEqual([false, true, true]);
    const entry = (await auditEntries(h, s.companyId, { type: 'expense_resubmitted', sourceObjectId: id }))[0];
    expect(JSON.stringify(entry)).toContain(s.j2);
  });
});

/** The port as Operational calls it at a shift end, as this worker. */
async function shiftEndFor(hand: Hand): Promise<string> {
  const startedAt = await msIso(h, -25 * 86400);
  const endedAt = shifted(startedAt, 3600);
  const shiftId = await seedShift(h, { companyId: s.companyId, jobId: s.j1, workerId: hand.user.userId, assignmentId: hand.onJ1, startedAt, endedAt });
  const { deps, shiftEnded } = app.caller();
  const person = h.userContext({ role: 'worker', companyId: s.companyId, userId: hand.user.userId });
  await deps.runInTransaction(person, (uow) =>
    shiftEnded.onShiftEnded(uow, {
      shiftId, jobId: s.j1, assignmentId: hand.onJ1, assignedAt: new Date(s.base), workerId: hand.user.userId,
      startedAt: new Date(startedAt), endedAt: new Date(endedAt), breakMinutes: 0, notes: null, deviceId: null, offlineQueued: false,
      startReceivedAt: new Date(), endReceivedAt: new Date(), pmClosed: false, pmClosedBy: null, pmCloseReason: null, recordedBy: hand.user.userId,
      removedAt: null, rate: '18.00', rateCurrency: 'GBP', rateSource: 'worker_profile', rateSetBy: s.ceo.userId, lateAcceptance: null,
    }));
  return shiftId;
}

describe('G4-96, 97 a backlog and a loop', () => {
  // Seeded to just under each figure, so that only the last requests are sent (4.15: 80 a day on one job, 100 on all).
  it('G4-96: 30 old rejections aside, 63 queued items and their corrections fit; a second account\'s 93 on one job stop at 80', async () => {
    const honest = await newHand(h, s);
    const eightDaysAgo = await msIso(h, -8 * 86400);
    const originals = Array.from({ length: 30 }, () => randomUUID());
    for (const id of originals) {
      await committed(h, async (client) => {
        await insertRow(client, 'submissions', {
          company_id: s.companyId, submission_id: id, submission_type: 'expense', job_id: s.j1, submitter_id: honest.user.userId, requires_ceo: false,
          submitted_at: eightDaysAgo,
        });
        await insertRow(client, 'expense_submissions', expenseOf(s.companyId, id));
      });
      await ownerDecide(h, s.companyId, id, 'rejected', s.ceo.userId);
    }
    await bulkIssues(h, s, { jobId: s.j1, by: honest.user.userId, n: 63 + 15 });
    await bulkIssues(h, s, { jobId: s.j2, by: honest.user.userId, n: 13 });
    sent(await sendExpense(expenseBody({ rejectedSubmissionRef: originals[0], capturedAt: '2001-01-01T00:00:00.000Z' }), honest.token));
    sent(await sendExpense(expenseBody({ rejectedSubmissionRef: originals[1] }), honest.token));
    const second = await newHand(h, s);
    await bulkIssues(h, s, { jobId: s.j1, by: second.user.userId, n: 79 });
    sent(await post(app.gate, second.token, '/me/issues', issue(s.j1)));
    expect(refusal(await post(app.gate, second.token, '/me/issues', issue(s.j1)), 'SUBMISSION_LIMIT_REACHED').limits).toEqual(['job_items_day']);
  });

  it('G4-97: withdrawn and rejected rows stay counted, timesheet replacements too; a shift end and a PM\'s close at the limit are made', async () => {
    const hand = await newHand(h, s);
    await bulkIssues(h, s, { jobId: s.j1, by: hand.user.userId, n: 76 });
    const sheet = await timesheet(h, s, { worker: hand.user, assignmentId: hand.onJ1 });
    sent(await withdraw(app, hand.token, sheet.id), 200);
    const replacement = sheetBody(sheet.shift.shiftId);
    sent(await correctSheet(replacement, hand.token));
    await rejected('timesheets', replacement.submissionId as string);
    sent(await correctSheet(sheetBody(sheet.shift.shiftId, replacement.submissionId as string), hand.token));
    const cost = expenseBody();
    sent(await sendExpense(cost, hand.token));
    sent(await withdraw(app, hand.token, cost.submissionId as string), 200);
    sent(await sendExpense(expenseBody(), hand.token));
    // 76 issues, 2 timesheet rows made again and 2 expenses: the shift end's own row is not one of the 80.
    expect(refusal(await sendExpense(expenseBody(), hand.token), 'SUBMISSION_LIMIT_REACHED').limits).toEqual(['job_items_day']);
    expect(await submissionsOf(h, s.companyId, await shiftEndFor(hand))).toHaveLength(1);
    const startedAt = await msIso(h, -7200);
    const openShift = await seedShift(h, { companyId: s.companyId, jobId: s.j1, workerId: hand.user.userId, assignmentId: hand.onJ1, startedAt, endedAt: null });
    const res = await close(app.gate, t.p1, s.j1, openShift, { endedAt: shifted(startedAt, 3600), breakMinutes: 0, reason: 'Gate close reason' });
    expect([res.status, res.body.error]).toEqual([200, undefined]);
    expect(await submissionsOf(h, s.companyId, openShift)).toHaveLength(1);
  });
});

/** Declares, uploads and confirms one photo on a report of this shift. */
async function photographed(hand: Hand, shiftId: string): Promise<{ id: string; fileId: string }> {
  const photo = file(100, 'image/jpeg');
  const id = await sentReport(app, hand.token, shiftId, { photos: [photo] });
  const to = sent(await post(app.gate, hand.token, `/me/files/${photo.fileId}/upload`), 200);
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(97)]);
  expect((await request(app.gate.app).put(to.url).set('Content-Type', 'application/octet-stream').send(bytes)).status).toBe(204);
  sent(await post(app.gate, hand.token, `/me/files/${photo.fileId}/confirm`), 200);
  return { id, fileId: photo.fileId };
}

describe('G4-98, 122 carried files and other people\'s ids', () => {
  it('G4-98: a correction carries an arrived file: the same stored object, not counted; another row\'s file is 404', async () => {
    const hand = await newHand(h, s);
    const shiftId = await shiftOn(h, s, s.j1, hand.user.userId, hand.onJ1);
    const { id, fileId } = await photographed(hand, shiftId);
    const elsewhere = await photographed(hand, await shiftOn(h, s, s.j2, hand.user.userId, hand.onJ2));
    await rejected('reports', id);
    const carry = (from: string) => report(shiftId, { rejectedSubmissionRef: id, photos: [{ fileId: randomUUID(), copiedFromFileId: from }] });
    await still(h, s.companyId, async () => refusal(await post(app.gate, hand.token, '/me/reports', carry(elsewhere.fileId)), 'NOT_FOUND'));
    // 300 files a day: 298 more beside the two declared, so a counted copy would be refused.
    await bulkFiles(h, s, { jobId: s.j1, by: hand.user.userId, n: 298, byteSize: 1000 });
    sent(await post(app.gate, hand.token, '/me/reports', carry(fileId)));
    const rows = await h.ownerQuery<{ storage_key: string; copied: string | null }>(
      `SELECT storage_key, copied_from_file_id AS copied FROM review.files WHERE file_id = $1 OR copied_from_file_id = $1
        ORDER BY copied_from_file_id NULLS FIRST`, [fileId],
    );
    expect(rows.rows.map((r) => r.copied)).toEqual([null, fileId]);
    expect(new Set(rows.rows.map((r) => r.storage_key)).size).toBe(1);
  });

  it('G4-122: with another\'s or another company\'s shift, reference or file id a correction is 404 and writes nothing', async () => {
    const other = await seedScene(h);
    const b = await tokenFor(h, other.worker1);
    const hand = await newHand(h, s);
    const shiftId = await shiftOn(h, s, s.j1, hand.user.userId, hand.onJ1);
    const { id, fileId } = await photographed(hand, shiftId);
    await rejected('reports', id);
    const cost = await rejectedExpense({}, hand.token);
    await still(h, s.companyId, async () => {
      for (const token of [b, t.w2]) {
        refusal(await correctSheet(sheetBody(shiftId), token), 'SHIFT_NOT_FOUND');
        refusal(await post(app.gate, token, '/me/reports', report(shiftId, { rejectedSubmissionRef: id })), 'SHIFT_NOT_FOUND');
      }
      refusal(await sendExpense(expense(other.j1, { dateIncurred: ownDate(), rejectedSubmissionRef: cost }), b), 'NOT_FOUND');
      refusal(await sendExpense(expenseBody({ rejectedSubmissionRef: cost }), t.w2), 'NOT_FOUND');
      refusal(await sendExpense(expenseBody({ receipt: { fileId: randomUUID(), copiedFromFileId: fileId } }), t.w2), 'NOT_FOUND');
    });
  });
});

describe('G4-88 a person who came back', () => {
  it.each(['pm', 'worker'] as const)('G4-88: reactivated as a %s, on the same id: corrects a rejected timesheet, report and expense and sends a queued cost; on the closed job only the costs', async (role) => {
    const hand = await newHand(h, s);
    const { jobId, assignments } = await jobIn(h, s, 'active', [hand.user.userId]);
    const prepared = async (job: string, assignmentId: string) => {
      const sheet = await timesheet(h, s, { jobId: job, assignmentId, worker: hand.user });
      await rejected('timesheets', sheet.id);
      const written = await sentReport(app, hand.token, sheet.shift.shiftId);
      await rejected('reports', written);
      const cost = await sentExpense(app, hand.token, job);
      await rejected('expenses', cost);
      return { job, sheet, written, cost, queued: expense(job, { dateIncurred: ownDate() }) };
    };
    const openJob = await prepared(s.j1, hand.onJ1);
    const closedJob = await prepared(jobId, assignments[0]!);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, jobId, next, s.ceo.userId);
    // Through Identity's own routes (Phase 2 4.12, 4.14), as G5-68.
    const people = lifecycle(h, app.gate as Gate32, s.companyId, t.c, () => realModules({}, app.gate.clock.now));
    await people.archive(hand.user.userId);
    await people.reactivate(hand.user.userId, role);
    const token = await people.comeBack(hand.user, role);
    for (const [w, late] of [[openJob, false], [closedJob, true]] as const) {
      const sheetAgain = () => post(app.gate, token, '/me/timesheets', sheetBody(w.sheet.shift.shiftId, w.sheet.id));
      const reportAgain = () => post(app.gate, token, '/me/reports', report(w.sheet.shift.shiftId, { rejectedSubmissionRef: w.written }));
      if (late) {
        await still(h, s.companyId, async () => {
          refusal(await sheetAgain(), 'JOB_NOT_OPEN');
          refusal(await reportAgain(), 'JOB_NOT_OPEN');
        });
      } else {
        sent(await sheetAgain());
        sent(await reportAgain());
      }
      const fixed = expense(w.job, { dateIncurred: ownDate(), rejectedSubmissionRef: w.cost });
      for (const body of [fixed, w.queued]) {
        sent(await post(app.gate, token, '/me/expenses', body));
        const row = await headerRow(h, body.submissionId as string);
        expect([row.submitter_id, row.arrived_late]).toEqual([hand.user.userId, late]);
      }
    }
  });
});
