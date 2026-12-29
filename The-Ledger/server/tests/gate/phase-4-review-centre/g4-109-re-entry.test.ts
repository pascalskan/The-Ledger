/**
 * G4-109: a departed worker's rejected report or cost entered again, and who may open, reject and (job M3c) approve
 * what was entered. Spec: docs/backend/phases/PHASE-4-review-centre.md 4.3 (rule 3), 4.16, 6.3,
 * 7 and 8. Job M3b2. A person leaves and returns by the owner's writes: Identity's routes are not under test here.
 *
 * Red under: `work_of` not set, not inherited or not audited; a re-entry taken from a PM who does not manage the job,
 * before the author left, of hours, or twice; a grace period asked of it; the sender or `work_of` let to decide; the
 * only-CEO read or its PM half skipped; the author shown the manager's name, a pending re-entry or the manager's file, or
 * let to upload or confirm a file of the re-entry.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { returnUser } from '../../support/phase4/people.ts';
import { call } from '../../support/phase3/api.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { moveJob } from '../../support/phase3/part-2.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import {
  expense, file, get, jobIn, newHand, post, refusal, removeWithGrace, report, sent, shiftOn, still, tokenFor, type Body, type Hand,
} from '../../support/phase4/intake.ts';
import {
  approve, approveFresh, headerRow, open, ownDate, queue, reject, reviewBench, sentExpense, sentReport, timesheet, view, type Bench,
} from '../../support/phase4/review.ts';
import { seedUser, type SeededUser } from '../../support/users.ts';

let h: Harness;
let app: Bench;

interface World {
  readonly s: Scene;
  readonly c: string;
  readonly p1: string;
  readonly p2: string;
}
let w: World;

/** A company of its own, with one CEO. */
async function world(): Promise<World> {
  const s = await seedScene(h);
  return { s, c: await tokenFor(h, s.ceo), p1: await tokenFor(h, s.pm1), p2: await tokenFor(h, s.pm2) };
}

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  app = await reviewBench(h);
  w = await world();
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const leave = (user: SeededUser) =>
  h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [user.userId]);
const comeBack = (user: SeededUser) => returnUser(h, user.userId);
const makeRole = (user: SeededUser, role: 'ceo' | 'pm' | 'worker') =>
  h.ownerQuery('UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [user.userId, role]);

const rejected = async (of: World, kind: 'reports' | 'expenses', id: string) => sent(await reject(app, of.c, kind, id), 200);
/** A rejected cost of this person, who is still here. */
async function rejectedCost(of: World, hand: Hand, more: Body = {}, jobId = of.s.j1): Promise<string> {
  const id = await sentExpense(app, hand.token, jobId, more);
  await rejected(of, 'expenses', id);
  return id;
}
/** The request that enters a cost again: an ordinary one in the manager's name. */
const again = (jobId: string, ref: string, more: Body = {}): Body => expense(jobId, { dateIncurred: ownDate(), rejectedSubmissionRef: ref, ...more });
const sendExpense = (token: string, body: Body) => post(app.gate, token, '/me/expenses', body);
const entered = async (token: string, jobId: string, ref: string, more: Body = {}): Promise<string> => {
  const body = again(jobId, ref, more);
  sent(await sendExpense(token, body));
  return body.submissionId as string;
};
const sendReport = (token: string, shiftId: string, more: Body = {}) => post(app.gate, token, '/me/reports', report(shiftId, more));
const onlyCeoOf = async (of: World, id: string) =>
  (await auditEntries(h, of.s.companyId, { sourceObjectId: id }))
    .filter((e) => e.entry_type === 'expense_rejected' || e.entry_type === 'submission_rejected')
    .map((e) => [e.entry_type, (e.new_value as Body).onlyCeo])
    .sort();
const canDecide = async (token: string, id: string) => (await queue(app, token)).items.find((i) => i.submissionId === id)?.canDecide;
const barred = async (of: World, token: string, id: string) => {
  expect(await canDecide(token, id)).toBe(false);
  await still(h, of.s.companyId, async () => {
    refusal(await open(app, token, 'expenses', id), 'OWN_SUBMISSION');
    refusal(await reject(app, token, 'expenses', id), 'OWN_SUBMISSION');
  });
};
/** Opens and rejects, and says what the two rejection entries say of the only CEO. */
const decides = async (of: World, token: string, id: string, onlyCeo: boolean) => {
  expect(await canDecide(token, id)).toBe(true);
  sent(await open(app, token, 'expenses', id), 200);
  sent(await reject(app, token, 'expenses', id), 200);
  const said = onlyCeo ? true : undefined;
  expect(await onlyCeoOf(of, id)).toEqual([['expense_rejected', said], ['submission_rejected', said]]);
};

describe('G4-109 entering again', () => {
  it('G4-109: a PM of the job enters an archived worker\'s rejected report and expense again: `work_of`, the audit, the event, `entered_for`, `canReenter`', async () => {
    const hand = await newHand(h, w.s);
    const shiftId = await shiftOn(h, w.s, w.s.j1, hand.user.userId, hand.onJ1);
    const written = await sentReport(app, hand.token, shiftId);
    await rejected(w, 'reports', written);
    const cost = await rejectedCost(w, hand);
    const canReenter = async (token: string, id = cost) => sent(await view(app, token, 'expenses', id), 200).canReenter;
    expect([await canReenter(w.p1), await canReenter(w.c)]).toEqual([false, false]);
    await leave(hand.user);
    expect([await canReenter(w.p1), await canReenter(w.c)]).toEqual([true, true]);

    const reportBody = report(shiftId, { rejectedSubmissionRef: written });
    sent(await post(app.gate, w.p1, '/me/reports', reportBody));
    const costBody = again(w.s.j1, cost);
    sent(await sendExpense(w.p1, costBody));
    expect(await canReenter(w.p1)).toBe(false);
    for (const [id, ref, name] of [[reportBody.submissionId as string, written, 'report'], [costBody.submissionId as string, cost, 'expense']] as const) {
      const row = await headerRow(h, id);
      expect([row.work_of, row.author_id, row.submitter_id, row.rejected_submission_ref, row.status, row.requires_ceo]).toEqual([
        hand.user.userId, hand.user.userId, w.s.pm1.userId, ref, 'pending_review', false,
      ]);
      expect((await headerRow(h, ref)).status).toBe('rejected');
      const [entry] = await auditEntries(h, w.s.companyId, { type: `${name}_resubmitted`, sourceObjectId: id });
      expect(entry!.new_value).toMatchObject({ rejectedSubmissionRef: ref, workOf: hand.user.userId });
      const events = await recordedEvents(h, w.s.companyId, { sourceObjectId: id });
      expect(events.map((e) => [e.event_type, e.payload])).toEqual([[
        name === 'report' ? 'ReportResubmitted' : 'ExpenseResubmitted',
        { submissionId: id, jobId: w.s.j1, submitterId: w.s.pm1.userId, requiresCeo: false, rejectedSubmissionRef: ref, workOf: hand.user.userId },
      ]]);
    }
    const id = costBody.submissionId as string;
    const unopened = sent(await view(app, w.c, 'expenses', id), 200);
    expect([unopened.openRequired, unopened.enteredFor.userId, unopened.submitter.userId]).toEqual([true, hand.user.userId, w.s.pm1.userId]);
    expect(sent(await open(app, w.c, 'expenses', id), 200).flags).toContainEqual({ code: 'entered_for' });
    await still(h, w.s.companyId, async () => {
      sent(await sendExpense(w.p1, costBody), 200);
      refusal(await sendExpense(w.p1, again(w.s.j1, cost)), 'CORRECTION_EXISTS');
      refusal(await sendReport(w.p1, shiftId, { rejectedSubmissionRef: written }), 'CORRECTION_EXISTS');
    });
  });

  it('G4-109: an entry of a CEO-only cost stays CEO-only, however small', async () => {
    const hand = await newHand(h, w.s);
    const dear = await rejectedCost(w, hand, { amount: '600.00' });
    await leave(hand.user);
    const id = await entered(w.p1, w.s.j1, dear, { amount: '10.00' });
    expect((await headerRow(h, id)).requires_ceo).toBe(true);
    await still(h, w.s.companyId, async () => refusal(await reject(app, w.p1, 'expenses', id), 'OWN_SUBMISSION'));
    expect(await canDecide(w.c, id)).toBe(true);
  });

  it('G4-109: another PM, a worker and another company\'s CEO get 404; before the author left, a row not rejected, hours and a job not theirs are refused', async () => {
    const hand = await newHand(h, w.s);
    const colleague = await newHand(h, w.s);
    const other = await world();
    const shiftId = await shiftOn(h, w.s, w.s.j1, hand.user.userId, hand.onJ1);
    const written = await sentReport(app, hand.token, shiftId);
    await rejected(w, 'reports', written);
    const cost = await rejectedCost(w, hand);
    const pending = await sentExpense(app, hand.token, w.s.j1);
    const hours = await timesheet(h, w.s, { worker: hand.user, assignmentId: hand.onJ1 });
    sent(await reject(app, w.c, 'timesheets', hours.id), 200);
    const unknownJob = await jobIn(h, w.s, 'active', []);
    const outsiders = async () => {
      for (const token of [w.p2, colleague.token, other.c]) {
        refusal(await sendExpense(token, again(w.s.j1, cost)), 'NOT_FOUND');
        expect((await sendReport(token, shiftId, { rejectedSubmissionRef: written })).status).toBe(404);
      }
    };
    await still(h, w.s.companyId, async () => {
      await outsiders();
      refusal(await sendExpense(w.p1, again(w.s.j1, cost)), 'CORRECTION_NOT_ALLOWED');
      refusal(await sendReport(w.p1, shiftId, { rejectedSubmissionRef: written }), 'CORRECTION_NOT_ALLOWED');
    });
    await leave(hand.user);
    await still(h, w.s.companyId, async () => {
      await outsiders();
      refusal(await sendReport(w.p1, shiftId), 'SHIFT_NOT_FOUND');
      refusal(await sendExpense(w.p1, again(w.s.j1, pending)), 'CORRECTION_NOT_ALLOWED');
      const body = { submissionId: randomUUID(), shiftId: hours.shift.shiftId, rejectedSubmissionRef: hours.id, workedSeconds: 3600, breakMinutes: 0, offlineQueued: false };
      refusal(await post(app.gate, w.p1, '/me/timesheets', body), 'SHIFT_NOT_FOUND');
      // A job the sender does not manage, and one of theirs that the author never had.
      refusal(await sendExpense(w.p1, again(w.s.j2, cost)), 'NOT_FOUND');
      refusal(await sendExpense(w.p1, again(unknownJob.jobId, cost)), 'NOT_FOUND');
    });
  });

  it('G4-109: past the grace period and on a closed job a cost is entered as a late cost, and a report is JOB_NOT_OPEN', async () => {
    const hand = await newHand(h, w.s);
    const { jobId, assignments } = await jobIn(h, w.s, 'active', [hand.user.userId]);
    const shiftId = await shiftOn(h, w.s, jobId, hand.user.userId, assignments[0]!);
    const written = await sentReport(app, hand.token, shiftId);
    await rejected(w, 'reports', written);
    const cost = await rejectedCost(w, hand, {}, jobId);
    const moving = await rejectedCost(w, hand, {}, jobId);
    await removeWithGrace(h, w.s, assignments[0]!, 5, 3);
    await leave(hand.user);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, w.s.companyId, jobId, next, w.s.ceo.userId);
    await still(h, w.s.companyId, async () => refusal(await sendReport(w.p1, shiftId, { rejectedSubmissionRef: written }), 'JOB_NOT_OPEN'));
    expect((await headerRow(h, await entered(w.p1, jobId, cost))).arrived_late).toBe(true);
    // Moved to another job of the sender's, which the author had.
    const row = await headerRow(h, await entered(w.p1, w.s.j1, moving));
    expect([row.job_id, row.arrived_late, row.work_of]).toEqual([w.s.j1, false, hand.user.userId]);
  });
});

describe('G4-109 who decides what was entered', () => {
  it('G4-109: neither the sender nor the author, returned as the job\'s PM; the CEO does, not as the only CEO', async () => {
    const hand = await newHand(h, w.s);
    const { jobId } = await jobIn(h, w.s, 'active', [hand.user.userId]);
    const cost = await rejectedCost(w, hand, {}, jobId);
    await leave(hand.user);
    const id = await entered(w.p1, jobId, cost);
    await barred(w, w.p1, id);
    await comeBack(hand.user);
    await makeRole(hand.user, 'pm');
    sent(await call(app.gate, 'post', `/jobs/${jobId}/pm`, w.c, { assignedPmId: hand.user.userId }), 200);
    await barred(w, await tokenFor(h, { ...hand.user, role: 'pm' }), id);
    await decides(w, w.c, id, false);
  });

  it('G4-109: the only CEO decides their own entry only when nobody else could', async () => {
    const x = await world();
    const hand = await newHand(h, x.s);
    const costs: string[] = [];
    for (const billableToClient of [false, true, true, true]) costs.push(await rejectedCost(x, hand, { amount: '300.00', billableToClient }));
    const [plain, billable, second, third] = costs as [string, string, string, string];
    await leave(hand.user);

    // A PM's item on a job with an active PM: somebody else can.
    const forPm = await entered(x.c, x.s.j1, plain);
    await barred(x, x.c, forPm);
    await decides(x, x.p1, forPm, false);
    // CEO-only: nobody else can.
    const forCeo = await entered(x.c, x.s.j1, billable);
    await still(h, x.s.companyId, async () => refusal(await reject(app, x.p1, 'expenses', forCeo), 'CEO_REQUIRED'));
    await decides(x, x.c, forCeo, true);
    // With a second CEO, though they arrived after the entry: that one.
    const withTwo = await entered(x.c, x.s.j1, second);
    const c2 = await seedUser(h, { companyId: x.s.companyId, role: 'ceo' });
    await barred(x, x.c, withTwo);
    await decides(x, await tokenFor(h, c2), withTwo, false);
    // The second gone and the author back as a CEO, who may not decide their own work.
    const ownWork = await entered(x.c, x.s.j1, third);
    await leave(c2);
    await comeBack(hand.user);
    await makeRole(hand.user, 'ceo');
    await barred(x, await tokenFor(h, { ...hand.user, role: 'ceo' }), ownWork);
    await decides(x, x.c, ownWork, true);
  });

  it('G4-109: a PM\'s item on a finished job whose manager is now a worker is the only CEO\'s to decide', async () => {
    const x = await world();
    const hand = await newHand(h, x.s);
    const { jobId } = await jobIn(h, x.s, 'active', [hand.user.userId]);
    const cost = await rejectedCost(x, hand, { amount: '300.00' }, jobId);
    await leave(hand.user);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, x.s.companyId, jobId, next, x.s.ceo.userId);
    await makeRole(x.s.pm1, 'worker');
    const id = await entered(x.c, jobId, cost, { amount: '300.00' });
    await decides(x, x.c, id, true);
  });
});

describe('G4-109 approving what was entered', () => {
  const approval = async (of: World, id: string) => (await auditEntries(h, of.s.companyId, { sourceObjectId: id, type: 'expense_approved' }))[0]!.new_value as Body;

  it('G4-109: neither sender nor author approves; the CEO does, and the records are the author\'s', async () => {
    const hand = await newHand(h, w.s);
    const cost = await rejectedCost(w, hand);
    await leave(hand.user);
    const id = await entered(w.p1, w.s.j1, cost);
    await still(h, w.s.companyId, async () => refusal(await approve(app, w.p1, 'expenses', id, { reviewToken: 'a'.repeat(64) }), 'OWN_SUBMISSION'));
    sent(await approveFresh(app, w.c, 'expenses', id), 200);
    expect(app.effects.of(id)[0]!.input).toMatchObject({ workerId: hand.user.userId, approvedBy: w.s.ceo.userId });
    const said = await approval(w, id);
    expect([said.workOf, said.onlyCeo]).toEqual([hand.user.userId, undefined]);
  });

  it('G4-109: the only CEO approves their own entry of a CEO-only cost, marked `onlyCeo`; of a PM\'s item the PM approves', async () => {
    const x = await world();
    const hand = await newHand(h, x.s);
    const plain = await rejectedCost(x, hand, { amount: '300.00' });
    const billable = await rejectedCost(x, hand, { amount: '300.00', billableToClient: true });
    await leave(hand.user);
    const forPm = await entered(x.c, x.s.j1, plain);
    await still(h, x.s.companyId, async () => refusal(await approve(app, x.c, 'expenses', forPm, { reviewToken: 'a'.repeat(64) }), 'OWN_SUBMISSION'));
    sent(await approveFresh(app, x.p1, 'expenses', forPm), 200);
    const forCeo = await entered(x.c, x.s.j1, billable, { billableToClient: true });
    sent(await approveFresh(app, x.c, 'expenses', forCeo), 200);
    expect(await approval(x, forCeo)).toMatchObject({ workOf: hand.user.userId, onlyCeo: true });
  });
});

/** Uploads and confirms 100 bytes of JPEG that this person declared. */
async function arrive(token: string, fileId: string): Promise<void> {
  const to = sent(await post(app.gate, token, `/me/files/${fileId}/upload`), 200);
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(97)]);
  expect((await request(app.gate.app).put(to.url).set('Content-Type', 'application/octet-stream').send(bytes)).status).toBe(204);
  sent(await post(app.gate, token, `/me/files/${fileId}/confirm`), 200);
}

describe('G4-109 the returned author', () => {
  it('G4-109: sees a rejected entry and no pending one, without the manager\'s name or file, and corrects it', async () => {
    const hand = await newHand(h, w.s);
    const shiftId = await shiftOn(h, w.s, w.s.j1, hand.user.userId, hand.onJ1);
    const own = file(100, 'image/jpeg');
    const written = await sentReport(app, hand.token, shiftId, { photos: [own] });
    await arrive(hand.token, own.fileId);
    await rejected(w, 'reports', written);
    await leave(hand.user);
    // Entered, rejected, and entered again: the author's photo is carried twice, the manager's once.
    const carried = { fileId: randomUUID(), copiedFromFileId: own.fileId };
    const theirs = file(100, 'image/jpeg');
    const first = report(shiftId, { rejectedSubmissionRef: written, photos: [carried, theirs] });
    sent(await post(app.gate, w.p1, '/me/reports', first));
    await arrive(w.p1, theirs.fileId);
    await rejected(w, 'reports', first.submissionId as string);
    const carriedTwice = { fileId: randomUUID(), copiedFromFileId: carried.fileId };
    const theirsTwice = { fileId: randomUUID(), copiedFromFileId: theirs.fileId };
    // The manager's, declared and not yet sent.
    const later = file(100, 'image/jpeg');
    const second = report(shiftId, { rejectedSubmissionRef: first.submissionId, photos: [carriedTwice, theirsTwice, later] });
    sent(await post(app.gate, w.p1, '/me/reports', second));
    const ids = [written, first.submissionId as string, second.submissionId as string];
    const list = async () => sent(await get(app.gate, hand.token, '/me/submissions'), 200) as any[];

    await comeBack(hand.user);
    let mine = await list();
    expect(mine.map((m) => m.submissionId).sort()).toEqual(ids.slice(0, 2).sort());
    expect(mine.map((m) => m.canCorrect)).toEqual([false, false]);
    await still(h, w.s.companyId, async () => refusal(await sendReport(hand.token, shiftId, { rejectedSubmissionRef: written }), 'REPORT_EXISTS'));
    /** Uploading is the sender's: the author reaches no file of a re-entry that way, their own carried ones included. */
    const noUpload = () =>
      still(h, w.s.companyId, async () => {
        for (const id of [carried.fileId, carriedTwice.fileId, theirs.fileId, theirsTwice.fileId, later.fileId as string]) {
          for (const step of ['upload', 'confirm']) refusal(await post(app.gate, hand.token, `/me/files/${id}/${step}`), 'NOT_FOUND', `${step} ${id}`);
        }
      });
    await noUpload();
    // The control: the file waits for its bytes, and the sender may send them.
    expect(sent(await post(app.gate, w.p1, `/me/files/${later.fileId}/upload`), 200).arrived).toBe(false);
    await rejected(w, 'reports', ids[2]!);

    mine = await list();
    const latest = mine.find((m) => m.submissionId === ids[2]);
    expect([latest.status, latest.rejectionReason, latest.canCorrect, latest.canWithdraw]).toEqual(['rejected', 'Gate rejection reason', true, false]);
    expect(latest.photos.map((p: any) => p.fileId)).toEqual([carriedTwice.fileId]);
    await noUpload();
    for (const secret of [w.s.pm1.userId, w.s.pm1.displayName, theirs.fileId, theirsTwice.fileId, later.fileId]) expect(JSON.stringify(mine)).not.toContain(secret);
    for (const id of [own.fileId, carried.fileId, carriedTwice.fileId]) sent(await get(app.gate, hand.token, `/me/files/${id}`), 200);
    await still(h, w.s.companyId, async () => {
      for (const id of [theirs.fileId, theirsTwice.fileId]) {
        refusal(await get(app.gate, hand.token, `/me/files/${id}`), 'NOT_FOUND');
        const photos = [{ fileId: randomUUID(), copiedFromFileId: id }];
        refusal(await sendReport(hand.token, shiftId, { rejectedSubmissionRef: ids[2], photos }), 'NOT_FOUND');
      }
    });
    sent(await sendReport(hand.token, shiftId, { rejectedSubmissionRef: ids[2], photos: [{ fileId: randomUUID(), copiedFromFileId: carriedTwice.fileId }] }));
  });

  it('G4-109: the PM who entered it downloads its files only while the job is theirs: 404 after, the CEO still reads them', async () => {
    const x = await world();
    const hand = await newHand(h, x.s);
    const shiftId = await shiftOn(h, x.s, x.s.j1, hand.user.userId, hand.onJ1);
    const own = file(100, 'image/jpeg');
    const written = await sentReport(app, hand.token, shiftId, { photos: [own] });
    await arrive(hand.token, own.fileId);
    await rejected(x, 'reports', written);
    await leave(hand.user);
    const carried = { fileId: randomUUID(), copiedFromFileId: own.fileId };
    const theirs = file(100, 'image/jpeg');
    const entry = sent(await post(app.gate, x.p1, '/me/reports', report(shiftId, { rejectedSubmissionRef: written, photos: [carried, theirs] })));
    await arrive(x.p1, theirs.fileId);
    for (const id of [carried.fileId, theirs.fileId]) sent(await get(app.gate, x.p1, `/me/files/${id}`), 200);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [x.s.j1, x.s.pm2.userId]);
    await still(h, x.s.companyId, async () => {
      for (const id of [carried.fileId, theirs.fileId]) refusal(await get(app.gate, x.p1, `/me/files/${id}`), 'NOT_FOUND', id);
    });
    // The control: the files are there for who may review them, once opened (Q4-07).
    sent(await open(app, x.c, 'reports', entry.submissionId as string), 200);
    for (const id of [carried.fileId, theirs.fileId]) sent(await get(app.gate, x.c, `/files/${id}`), 200);
  });

  it('G4-109: their own correction of an expense is refused while an entry counts', async () => {
    const hand = await newHand(h, w.s);
    const cost = await rejectedCost(w, hand);
    await leave(hand.user);
    await entered(w.p1, w.s.j1, cost);
    await comeBack(hand.user);
    expect(sent(await get(app.gate, hand.token, `/me/submissions/${cost}`), 200).canCorrect).toBe(false);
    await still(h, w.s.companyId, async () => refusal(await sendExpense(hand.token, again(w.s.j1, cost)), 'CORRECTION_EXISTS'));
  });
});
