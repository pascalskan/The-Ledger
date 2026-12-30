/**
 * G4-141 to 144: a direct cost repeated and raced, at closing and on finished jobs, withdrawn, and beside other costs
 * (D-48). Spec: docs/backend/phases/PHASE-4-review-centre.md 4.2, 4.5, 4.5a, 4.9, 4.15, 4.16a, 6.3 and 9.6a. Job A1.
 *
 * Red under: a repeat that writes, approves or tells a sender out of scope what only a reviewer sees (141); a direct cost
 * left out of a closing's or a cancellation's lists, or stored as an ordinary pending row on a finished job (142); the
 * withdrawal rule's mark dropped (143); the author asked in the same-cost flag of a direct cost, the other two flags not
 * excepting it, refused or withdrawn costs left out, a limit not counting one, or one corrected or entered again (144).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_USER } from '../../support/phase2/seed.ts';
import { auditEntries, recordedEvents, seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { seedAssignment } from '../../support/phase3/part-2.ts';
import { behindTheJob, cancel, close, readyJob, refusedWith, statusOf, world, type World } from '../../support/phase4/closure.ts';
import { bulkIssues, expense, get, jobIn, post, refusal, sent, tokenFor, type Body } from '../../support/phase4/intake.ts';
import {
  addDirect, approve, approveFresh, direct, headerRow, open, ownDate, queue, reject, reviewBench, reviewTokenOf, sentDirect, sentExpense, unmoved,
  view, withdraw, type Bench,
} from '../../support/phase4/review.ts';
import { seedUser, type SeededUser } from '../../support/users.ts';

let h: Harness;
let app: Bench;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  app = await reviewBench(h);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

interface Company extends World {
  readonly c2User: SeededUser;
  readonly c2: string;
}
async function company(): Promise<Company> {
  const w = await world(h);
  const c2User = await seedUser(h, { companyId: w.s.companyId, role: 'ceo' });
  return { ...w, c2User, c2: await tokenFor(h, c2User) };
}

const makeRole = async (user: SeededUser, role: 'ceo' | 'pm') => {
  await h.ownerQuery('UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [user.userId, role]);
  return tokenFor(h, { ...user, role });
};
const passJob = (jobId: string, userId: string) => h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, userId]);
const leave = (user: SeededUser) =>
  h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [user.userId]);
const assignAsWorker = async (x: Company, user: SeededUser, jobId: string) => {
  await seedWorkerProfile(h, x.s.companyId, user.userId, x.s.ceo.userId);
  await seedAssignment(h, x.s.companyId, jobId, user.userId, x.s.ceo.userId);
};
const rowsOfId = async (id: string) =>
  (await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM review.submissions WHERE submission_id = $1', [id])).rows[0]!.n;
const approvals = async (x: Company, id: string) =>
  (await auditEntries(h, x.s.companyId, { sourceObjectId: id })).filter((e) => e.entry_type === 'expense_approved');

/** Two requests of one account, both under way before either goes on. */
async function atOnce(user: SeededUser, make: () => ReturnType<typeof addDirect>) {
  const held = await holdThenCommit(h, LOCK_USER, [user.userId]);
  try {
    const two = [start(make()), start(make())];
    await waitForLockWaiters(h, 2);
    await held.commit();
    return await Promise.all(two);
  } finally {
    await held.release();
  }
}

/** Two decisions of one item, the first waiting for the row before the second is sent. */
async function onTheRow(id: string, one: () => ReturnType<typeof approve>, two: () => ReturnType<typeof approve>) {
  const held = await holdThenCommit(h, 'SELECT 1 FROM review.submissions WHERE submission_id = $1 FOR NO KEY UPDATE', [id]);
  try {
    const first = start(one());
    await waitForLockWaiters(h, 1);
    const second = start(two());
    await waitForLockWaiters(h, 2);
    await held.commit();
    return await Promise.all([first, second]);
  } finally {
    await held.release();
  }
}

/** What a sender whose scope has left the job is not told (6.3). */
function reviewersOnly(data: any): void {
  expect([data.flags, data.corrections, data.canDecide, data.canApprove, data.openRequired]).toEqual([[], [], false, false, false]);
  expect([data.openedBy, data.decidedBy, data.decidedAt, data.receiptOverrideReason, data.reviewToken]).toEqual([null, null, null, null, null]);
}

describe('G4-141 repeats and races', () => {
  it.each(['ceo', 'pm'] as const)('G4-141: a %s\'s sent twice, and twice at once, is one row and one set of records', async (role) => {
    const x = await company();
    const [token, user] = role === 'ceo' ? [x.c, x.s.ceo] : [x.p1, x.s.pm1];
    const body = direct(x.s.j1);
    const id = body.submissionId as string;
    sent(await addDirect(app, token, body), 201);
    await unmoved(h, app, x.s.companyId, async () => {
      expect(sent(await addDirect(app, token, body), 200).submissionId).toBe(id);
      refusal(await addDirect(app, token, { ...body, reason: 'Gate other reason' }), 'SUBMISSION_KEY_REUSED');
    });
    expect([await rowsOfId(id), app.effects.of(id).length]).toEqual([1, role === 'ceo' ? 1 : 0]);

    const raced = direct(x.s.j1);
    const answers = await atOnce(user, () => addDirect(app, token, raced));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 201]);
    const racedId = raced.submissionId as string;
    expect([await rowsOfId(racedId), app.effects.of(racedId).length, (await approvals(x, racedId)).length]).toEqual(
      role === 'ceo' ? [1, 1, 1] : [1, 0, 0],
    );
  });

  it('G4-141: a direct cost\'s id on the worker\'s route and a worker-route cost\'s on this one, by their own sender, are refused', async () => {
    const x = await company();
    await assignAsWorker(x, x.s.pm1, x.s.j1);
    const body = direct(x.s.j1);
    sent(await addDirect(app, x.p1, body));
    const { reason: _reason, ...fields } = body;
    await unmoved(h, app, x.s.companyId, async () => {
      refusal(await post(app.gate, x.p1, '/me/expenses', { ...fields, offlineQueued: false }), 'SUBMISSION_KEY_REUSED');
    });
    const theirs = expense(x.s.j1, { dateIncurred: ownDate() });
    sent(await post(app.gate, x.w1, '/me/expenses', theirs));
    const promoted = await makeRole(x.s.worker1, 'ceo');
    const { offlineQueued: _offline, ...same } = theirs;
    await unmoved(h, app, x.s.companyId, async () => {
      refusal(await addDirect(app, promoted, { ...same, reason: 'Gate direct reason' }), 'SUBMISSION_KEY_REUSED');
    });
  });

  it('G4-141: a PM\'s repeated after they became a CEO is 200 and still waits', async () => {
    const x = await company();
    const body = direct(x.s.j1);
    sent(await addDirect(app, x.p1, body));
    const promoted = await makeRole(x.s.pm1, 'ceo');
    await unmoved(h, app, x.s.companyId, async () => expect(sent(await addDirect(app, promoted, body), 200).status).toBe('pending_review'));
    expect((await headerRow(h, body.submissionId as string)).status).toBe('pending_review');
  });

  it.each(['approves', 'rejects'] as const)('G4-141: two CEOs on one waiting cost, the second of which %s: one decision', async (second) => {
    const x = await company();
    const id = await sentDirect(app, x.p1, x.s.j1);
    const tokens = [await reviewTokenOf(app, x.c, 'expenses', id), await reviewTokenOf(app, x.c2, 'expenses', id)];
    const [one, two] = await onTheRow(
      id,
      () => approve(app, x.c, 'expenses', id, { reviewToken: tokens[0] }),
      () => (second === 'approves' ? approve(app, x.c2, 'expenses', id, { reviewToken: tokens[1] }) : reject(app, x.c2, 'expenses', id)),
    );
    expect(sent(one!, 200).status).toBe('approved');
    if (second === 'approves') expect(sent(two!, 200).status).toBe('approved');
    else refusal(two!, 'ALREADY_DECIDED');
    expect([app.effects.of(id).length, (await approvals(x, id)).length, (await headerRow(h, id)).decided_by]).toEqual([1, 1, x.s.ceo.userId]);
  });

  it('G4-141: after the job passed on, the sender\'s repeat is answered without a reviewer\'s facts; another reason and another\'s id are 404', async () => {
    const x = await company();
    const day = ownDate();
    const body = direct(x.s.j1, { dateIncurred: day, amount: '19.00' });
    const id = body.submissionId as string;
    sent(await addDirect(app, x.p1, body));
    // A twin of the same day and amount, so that there is a flag to withhold.
    const ceos = direct(x.s.j1, { dateIncurred: day, amount: '19.00' });
    sent(await addDirect(app, x.c, ceos));
    expect(sent(await open(app, x.c, 'expenses', id), 200).flags.length).toBeGreaterThan(0);
    await passJob(x.s.j1, x.s.pm2.userId);
    await unmoved(h, app, x.s.companyId, async () => {
      const data = sent(await addDirect(app, x.p1, body), 200);
      expect([data.submissionId, data.status]).toEqual([id, 'pending_review']);
      reviewersOnly(data);
      refusal(await addDirect(app, x.p1, { ...body, reason: 'Gate other reason' }), 'NOT_FOUND');
      refusal(await addDirect(app, x.p1, ceos), 'NOT_FOUND');
      refusal(await addDirect(app, x.p2, body), 'SUBMISSION_KEY_REUSED');
    });
  });

  it('G4-141: a repeat of one approved after the job passed on tells no reviewer\'s fact', async () => {
    const x = await company();
    const body = direct(x.s.j1, { amount: '30.00' });
    const id = body.submissionId as string;
    sent(await addDirect(app, x.p1, body));
    await passJob(x.s.j1, x.s.pm2.userId);
    sent(await approveFresh(app, x.c, 'expenses', id, { receiptOverrideReason: 'Gate receipt reason' }), 200);
    await unmoved(h, app, x.s.companyId, async () => {
      const data = sent(await addDirect(app, x.p1, body), 200);
      expect(data.status).toBe('approved');
      reviewersOnly(data);
    });
  });
});

describe('G4-142 closing and finished jobs', () => {
  it('G4-142: a waiting direct cost blocks the closing and refuses the cancellation', async () => {
    const x = await company();
    let id = '';
    const job = await readyJob(h, x, async (made) => {
      id = await sentDirect(app, x.p1, made.jobId);
    });
    const data = sent(await close(app, x.c, job.jobId), 200);
    expect([data.outcome, data.pending.map((p: any) => p.submissionId)]).toEqual(['blocked', [id]]);
    expect(await statusOf(h, job.jobId)).toBe('pending_closure');
    const active = await jobIn(h, x.s, 'active', [x.s.worker1.userId]);
    await sentDirect(app, x.p1, active.jobId);
    refusedWith(await cancel(app, x.c, active.jobId), 'PENDING_SUBMISSIONS');
  });

  /** A rejected and a withdrawn direct cost of P1's. */
  async function lost(x: Company, jobId: string): Promise<string[]> {
    const gone = await sentDirect(app, x.p1, jobId);
    sent(await reject(app, x.c, 'expenses', gone), 200);
    const back = await sentDirect(app, x.p1, jobId);
    sent(await withdraw(app, x.p1, back), 200);
    return [gone, back].sort();
  }

  it('G4-142: rejected and withdrawn ones are confirmed at closing and named in the losses of cancelling', async () => {
    const x = await company();
    let ids: string[] = [];
    const job = await readyJob(h, x, async (made) => {
      ids = await lost(x, made.jobId);
    });
    const details = refusedWith(await close(app, x.c, job.jobId), 'UNFINISHED_ITEMS');
    expect(details.items.map((i: any) => i.id).sort()).toEqual(ids);
    expect(sent(await close(app, x.c, job.jobId, { acknowledged: details.items }), 200)).toEqual({ outcome: 'closed' });

    const active = await jobIn(h, x.s, 'active', [x.s.worker1.userId]);
    const gone = await lost(x, active.jobId);
    const losses = refusedWith(await cancel(app, x.c, active.jobId), 'UNRESOLVED_LOSSES').losses;
    expect(losses.map((l: any) => l.submissionId).sort()).toEqual(gone);
    expect((await cancel(app, x.c, active.jobId, { acknowledgedLosses: gone })).status).toBe(200);
  });

  it.each(['closed', 'cancelled'] as const)('G4-142: on a %s job a CEO\'s is approved late at once; a PM\'s waits as a late cost', async (status) => {
    const x = await company();
    const { jobId } = await jobIn(h, x.s, status, []);
    const own = await sentDirect(app, x.c, jobId);
    expect(await headerRow(h, own)).toMatchObject({ status: 'approved', arrived_late: true });
    expect(app.effects.of(own)[0]!.input).toMatchObject({ arrivedLate: true });
    const pm = await sentDirect(app, x.p1, jobId);
    expect(await headerRow(h, pm)).toMatchObject({ status: 'pending_review', arrived_late: true });
    expect((await queue(app, x.p1)).items.map((i) => i.submissionId)).toContain(pm);
    await unmoved(h, app, x.s.companyId, async () => refusal(await approve(app, x.p1, 'expenses', pm, { reviewToken: 'a'.repeat(64) }), 'OWN_SUBMISSION'));
    sent(await approveFresh(app, x.c, 'expenses', pm), 200);
  });

  it.each([['ceo', 'first'], ['ceo', 'behind'], ['pm', 'first'], ['pm', 'behind']] as const)(
    'G4-142 (L): a %s\'s add against the closing, the add %s: counted or stored late', async (role, place) => {
      const x = await company();
      const job = await readyJob(h, x);
      // The second CEO adds, so that the job and not one account's row is what the two contend for.
      const token = role === 'ceo' ? x.c2 : x.p1;
      const body = direct(job.jobId);
      const id = body.submissionId as string;
      const add = () => addDirect(app, token, body);
      const shut = () => close(app, x.c, job.jobId);
      const [one, two] = place === 'first' ? await behindTheJob(h, job.jobId, add, shut) : await behindTheJob(h, job.jobId, shut, add);
      const [made, answer] = place === 'first' ? [one, two] : [two, one];
      sent(made, 201);
      const data = sent(answer, 200);
      const row = await headerRow(h, id);
      expect([row.status, row.arrived_late]).toEqual([role === 'ceo' ? 'approved' : 'pending_review', place === 'behind']);
      if (role === 'pm' && place === 'first') {
        expect([data.outcome, data.pending.map((p: any) => p.submissionId), await statusOf(h, job.jobId)]).toEqual(['blocked', [id], 'pending_closure']);
      } else {
        expect([data.outcome, await statusOf(h, job.jobId)]).toEqual(['closed', 'closed']);
      }
    },
  );
});

describe('G4-143 withdrawal', () => {
  const mine = async (token: string, id: string) => sent(await get(app.gate, token, `/me/submissions/${id}`), 200);
  const receipt = () => ({ receipt: { fileId: randomUUID(), contentType: 'image/jpeg', byteSize: 100 } });

  it('G4-143: a PM\'s is withdrawn unopened, not once the CEO opened it, and never by another PM', async () => {
    const x = await company();
    const unopened = await sentDirect(app, x.p1, x.s.j1);
    await unmoved(h, app, x.s.companyId, async () => refusal(await withdraw(app, x.p2, unopened), 'NOT_FOUND'));
    expect(sent(await withdraw(app, x.p1, unopened), 200).status).toBe('withdrawn');
    const seen = await sentDirect(app, x.p1, x.s.j1);
    sent(await open(app, x.c, 'expenses', seen), 200);
    expect((await mine(x.p1, seen)).canWithdraw).toBe(false);
    await unmoved(h, app, x.s.companyId, async () => refusal(await withdraw(app, x.p1, seen), 'REVIEW_STARTED'));
  });

  it('G4-143: a CEO withdraws one they opened first, and not one another opened first', async () => {
    const x = await company();
    const own = await sentDirect(app, x.c, x.s.j1, receipt());
    sent(await open(app, x.c, 'expenses', own), 200);
    expect((await mine(x.c, own)).canWithdraw).toBe(true);
    expect(sent(await withdraw(app, x.c, own), 200).status).toBe('withdrawn');
    const events = (await recordedEvents(h, x.s.companyId, { sourceObjectId: own })).filter((e) => e.event_type === 'ExpenseWithdrawn');
    expect(events.map((e) => e.payload)).toEqual([{ submissionId: own, jobId: x.s.j1, submitterId: x.s.ceo.userId, isDirect: true }]);

    const theirs = await sentDirect(app, x.c, x.s.j1, receipt());
    sent(await open(app, x.c2, 'expenses', theirs), 200);
    expect((await mine(x.c, theirs)).canWithdraw).toBe(false);
    await unmoved(h, app, x.s.companyId, async () => refusal(await withdraw(app, x.c, theirs), 'REVIEW_STARTED'));
  });

  it('G4-143: the database refuses the app a withdrawal of a row another user opened, and takes one its sender opened', async () => {
    const x = await company();
    const statement = `UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = clock_timestamp() WHERE submission_id = $1`;
    const theirs = await sentDirect(app, x.c, x.s.j1, receipt());
    sent(await open(app, x.c2, 'expenses', theirs), 200);
    const refused = await asRole(h, 'ledger_app', statement, [theirs]);
    expect([refused.code, /permission denied/.test(refused.message ?? '')]).toEqual(['42501', false]);
    const own = await sentDirect(app, x.c, x.s.j1, receipt());
    sent(await open(app, x.c, 'expenses', own), 200);
    expect(await asRole(h, 'ledger_app', statement, [own])).toEqual({ ok: true });
  });
});

describe('G4-144 beside other costs', () => {
  const on = (day: string): Body => ({ dateIncurred: day, amount: '19.00' });
  const sameCost = (data: any) => (data.flags.find((f: any) => f.code === 'same_cost_other_sender')?.rows ?? []).map((r: any) => [r.submissionId, r.status]);
  const noOwnFlags = (data: any) =>
    expect(data.flags.map((f: any) => f.code).filter((c: string) => ['same_day_expenses', 'uncorrected_ceo_expense'].includes(c))).toEqual([]);
  /** The detail a CEO who may decide reads: `open` answers the content whether the row waits or is final. */
  const read = async (token: string, id: string) => sent(await open(app, token, 'expenses', id), 200);
  const seen = async (token: string, id: string) => sent(await view(app, token, 'expenses', id), 200);

  it('G4-144: the same cost added twice, and one a worker sent, is flagged on each, and never as the same author\'s', async () => {
    const x = await company();
    const day = ownDate();
    const first = await sentDirect(app, x.c, x.s.j1, on(day));
    const again = direct(x.s.j1, on(day));
    const second = sent(await addDirect(app, x.c, again));
    expect(sameCost(second)).toEqual([[first, 'approved']]);
    noOwnFlags(second);
    const earlier = await seen(x.c, first);
    expect(sameCost(earlier)).toEqual([[again.submissionId, 'approved']]);
    noOwnFlags(earlier);

    const other = ownDate();
    const sentByWorker = await sentExpense(app, x.w1, x.s.j1, on(other));
    const added = await sentDirect(app, x.p1, x.s.j1, on(other));
    for (const [id, twin] of [[sentByWorker, added], [added, sentByWorker]] as const) {
      const data = await read(x.c, id);
      expect(sameCost(data)).toEqual([[twin, 'pending_review']]);
      noOwnFlags(data);
    }
  });

  it('G4-144: one account\'s direct cost and its own worker-route cost: the same-cost flag asks no author', async () => {
    const x = await company();
    await assignAsWorker(x, x.s.pm1, x.s.j1);
    const day = ownDate();
    const added = await sentDirect(app, x.p1, x.s.j1, on(day));
    const sentIn = await sentExpense(app, x.p1, x.s.j1, on(day));
    for (const [id, twin] of [[added, sentIn], [sentIn, added]] as const) {
      const data = await read(x.c, id);
      expect(sameCost(data)).toEqual([[twin, 'pending_review']]);
      noOwnFlags(data);
    }
    // A rejected direct cost, which required the CEO, raises no `uncorrected_ceo_expense` on the author's next.
    sent(await reject(app, x.c, 'expenses', added), 200);
    const next = await sentExpense(app, x.p1, x.s.j1);
    noOwnFlags(await read(x.c, next));
  });

  it('G4-144: a rejected direct cost is listed on a worker\'s same cost, and is never corrected or entered again by intake', async () => {
    const x = await company();
    const day = ownDate();
    const gone = await sentDirect(app, x.p1, x.s.j1, on(day));
    sent(await reject(app, x.c, 'expenses', gone), 200);
    const theirs = await sentExpense(app, x.w1, x.s.j1, on(day));
    const data = await read(x.c, theirs);
    expect(sameCost(data)).toEqual([[gone, 'rejected']]);
    noOwnFlags(data);

    const never = async () => {
      const own = sent(await get(app.gate, x.p1, `/me/submissions/${gone}`), 200);
      expect([own.canCorrect, (await seen(x.c, gone)).canReenter]).toEqual([false, false]);
    };
    await never();
    const naming = () => expense(x.s.j1, { dateIncurred: ownDate(), rejectedSubmissionRef: gone });
    await unmoved(h, app, x.s.companyId, async () => refusal(await post(app.gate, x.p1, '/me/expenses', naming()), 'CORRECTION_NOT_ALLOWED'));

    const correct = (token: string, after: number) =>
      post(app.gate, token, `/submissions/${gone}/corrections`, {
        correctionId: randomUUID(), afterCorrectionNo: after, reason: 'Gate correction reason', changes: [{ field: 'description', value: `Gate right ${after}` }],
      });
    await unmoved(h, app, x.s.companyId, async () => refusal(await correct(x.p1, 0), 'OWN_SUBMISSION'));
    sent(await correct(x.c, 0));
    await passJob(x.s.j1, x.s.pm2.userId);
    sent(await correct(x.p2, 1));
    await never();
    await leave(x.s.pm1);
    await unmoved(h, app, x.s.companyId, async () => refusal(await post(app.gate, x.c, '/me/expenses', naming()), 'CORRECTION_NOT_ALLOWED'));
  });

  it('G4-144: an approved one takes no correction; an archived adder\'s waiting one is approved with an override reason', async () => {
    const x = await company();
    const approved = await sentDirect(app, x.c, x.s.j1);
    await unmoved(h, app, x.s.companyId, async () => {
      refusal(await post(app.gate, x.c2, `/submissions/${approved}/corrections`, {
        correctionId: randomUUID(), afterCorrectionNo: 0, reason: 'Gate correction reason', changes: [{ field: 'description', value: 'Gate right' }],
      }), 'CORRECT_THE_RECORD');
    });
    const waiting = await sentDirect(app, x.p1, x.s.j1, { amount: '30.00' });
    await leave(x.s.pm1);
    sent(await approveFresh(app, x.c, 'expenses', waiting, { receiptOverrideReason: 'Gate receipt reason' }), 200);
  });

  it.each(['rejected', 'withdrawn'] as const)('G4-144: a worker\'s %s cost added as a direct cost is flagged, in the approval\'s entry too', async (how) => {
    const x = await company();
    const day = ownDate();
    const theirs = await sentExpense(app, x.w1, x.s.j1, on(day));
    if (how === 'rejected') sent(await reject(app, x.c, 'expenses', theirs), 200);
    else sent(await withdraw(app, x.w1, theirs), 200);
    const body = direct(x.s.j1, on(day));
    const data = sent(await addDirect(app, x.c, body));
    expect([data.status, sameCost(data)]).toEqual(['approved', [[theirs, how]]]);
    noOwnFlags(data);
    const [entry] = await approvals(x, body.submissionId as string);
    expect(JSON.stringify([entry!.new_value, entry!.metadata])).toContain('same_cost_other_sender');
  });

  it('G4-144: a PM adding one that was rejected waits, flagged', async () => {
    const x = await company();
    const day = ownDate();
    const theirs = await sentExpense(app, x.w1, x.s.j1, on(day));
    sent(await reject(app, x.c, 'expenses', theirs), 200);
    const added = await sentDirect(app, x.p1, x.s.j1, on(day));
    expect((await headerRow(h, added)).status).toBe('pending_review');
    expect(sameCost(await read(x.c, added))).toEqual([[theirs, 'rejected']]);
  });

  const DAY = 86_400;
  /** code, rows seeded on J1 and on J2, their age in seconds. */
  const LIMITS = [['job_items_day', 80, 0, 60], ['job_items_week', 150, 0, 3 * DAY], ['items_day', 60, 40, 60], ['items_week', 120, 80, 3 * DAY]] as const;

  it.each(LIMITS.flatMap((limit) => (['ceo', 'pm'] as const).map((role) => [role, ...limit] as const)))(
    'G4-144: a %s at %s: 429 with its notice, and nothing of the cost is stored', async (role, code, onJ1, onJ2, age) => {
      const x = await company();
      const [token, user] = role === 'ceo' ? [x.c, x.s.ceo] : [x.p1, x.s.pm1];
      await bulkIssues(h, x.s, { jobId: x.s.j1, by: user.userId, n: onJ1, age });
      if (onJ2 > 0) await bulkIssues(h, x.s, { jobId: x.s.j2, by: user.userId, n: onJ2, age });
      const calls = app.effects.calls.length;
      const body = direct(x.s.j1);
      const details = refusal(await addDirect(app, token, body), 'SUBMISSION_LIMIT_REACHED');
      expect(details.limits).toEqual([code]);
      expect([await rowsOfId(body.submissionId as string), app.effects.calls.length]).toEqual([0, calls]);
      const notices = await h.ownerQuery<{ limit_code: string }>('SELECT limit_code FROM review.submission_limit_notices WHERE account_id = $1', [user.userId]);
      expect(notices.rows.map((r) => r.limit_code)).toEqual([code]);
    },
  );

  it('G4-144: a direct cost is counted: the CEO\'s own that reaches the figure is taken, the next is refused', async () => {
    const x = await company();
    await bulkIssues(h, x.s, { jobId: x.s.j1, by: x.s.ceo.userId, n: 79 });
    await sentDirect(app, x.c, x.s.j1);
    expect(refusal(await addDirect(app, x.c, direct(x.s.j1)), 'SUBMISSION_LIMIT_REACHED').limits).toEqual(['job_items_day']);
  });
});
