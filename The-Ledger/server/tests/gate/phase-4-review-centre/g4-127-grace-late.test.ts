/**
 * G4-22, 127 and the intake half of 128: removal, the grace period (D-34) and late costs (D-35). Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.5, 4.15 and 9.4. Job M2b, after Phase 3's job A4 (`items_until`).
 * Removals are written by the owner. A cost moved to another job after its period joins with plan v0.14.6.
 *
 * Red under: `captured_at` tested against the assignment (22); no grace check, one before the replay, the first removal
 * taken, or the job's state judged first (127); a finished job refused for a cost, admitted for a report or issue, or
 * `arrived_late` not set (128).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { seedAssignment, moveJob } from '../../support/phase3/part-2.ts';
import { at, seedScene, type Scene } from '../../support/phase4/app.ts';
import {
  bulkIssues, expense, intakeGate, issue, jobIn, newHand, post, refusal, removeWithGrace, report, sent, shiftOn, still, type Body, type Hand,
  tokenFor, type IntakeGate,
} from '../../support/phase4/intake.ts';

let h: Harness;
let app: IntakeGate;
let s: Scene;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
  app = await intakeGate(h);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const send = (hand: Hand, path: string, body: Body) => post(app.gate, hand.token, path, body);
const costAndProblem = (jobId: string = s.j1, more: Body = {}) =>
  [['/me/expenses', expense(jobId, more)], ['/me/issues', issue(jobId, more)]] as const;
const removedAtOf = async (body: Body) =>
  (await h.ownerQuery<{ at: Date | null }>(
    body.issueId === undefined
      ? 'SELECT assignment_removed_at AS at FROM review.expense_submissions WHERE submission_id = $1'
      : 'SELECT assignment_removed_at AS at FROM review.issue_logs WHERE issue_id = $1',
    [body.issueId ?? body.submissionId],
  )).rows[0]!.at;
const again = (hand: Hand) => seedAssignment(h, s.companyId, s.j1, hand.user.userId, s.ceo.userId, { assignedAt: at(s, 8 * 86400) });

async function taken(hand: Hand, removed: Date | null, more: Body = {}, jobId: string = s.j1): Promise<void> {
  for (const [path, body] of costAndProblem(jobId, more)) {
    sent(await send(hand, path, body), 201, path);
    expect((await removedAtOf(body))?.getTime() ?? null).toBe(removed?.getTime() ?? null);
  }
}
async function tooLate(hand: Hand, more: Body = {}, jobId: string = s.j1): Promise<void> {
  await still(h, s.companyId, async () => {
    for (const [path, body] of costAndProblem(jobId, more)) refusal(await send(hand, path, body), 'GRACE_PERIOD_ENDED', path);
  });
}

describe('G4-22 the phone\'s clock decides nothing', () => {
  it('G4-22: removed with 30 days: any captured_at, or none, is taken and marked with the removal; the latest one counts', async () => {
    const hand = await newHand(h, s);
    const first = await removeWithGrace(h, s, hand.onJ1, 5, 30);
    for (const capturedAt of [at(s, -86400), new Date().toISOString(), '2001-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', undefined]) {
      await taken(hand, first, capturedAt === undefined ? {} : { capturedAt });
    }
    const second = await again(hand);
    await taken(hand, null);
    await taken(hand, await removeWithGrace(h, s, second, 0, 30));
  });
});

describe('G4-127 the grace period', () => {
  it.each([[0, 1, false], [3, 1, true], [3, 5, false], [30, 5, true], [30, 31, false]] as const)(
    'G4-127: %i days of grace, removed %i days ago: first-time cost and problem taken %s', async (grace, ago, inside) => {
      const hand = await newHand(h, s);
      const removed = await removeWithGrace(h, s, hand.onJ1, ago, grace);
      if (inside) await taken(hand, removed);
      else await tooLate(hand, { capturedAt: new Date(removed.getTime() - 60_000).toISOString() });
    });

  it('G4-127: what was stored is answered again after it; assigned again there is no limit; removed twice the latest counts', async () => {
    const hand = await newHand(h, s);
    const stored = costAndProblem();
    for (const [path, body] of stored) sent(await send(hand, path, body));
    await removeWithGrace(h, s, hand.onJ1, 5, 3);
    await still(h, s.companyId, async () => {
      for (const [path, body] of stored) sent(await send(hand, path, body), 200, path);
    });
    await tooLate(hand);
    const second = await again(hand);
    await taken(hand, null);
    await removeWithGrace(h, s, second, 1, 0);
    await tooLate(hand);
    const other = await newHand(h, s);
    await removeWithGrace(h, s, other.onJ1, 10, 0);
    await taken(other, await removeWithGrace(h, s, await again(other), 1, 3));
  });

  it('G4-127: a report needs no assignment; after the period a closed job answers the period, not the job', async () => {
    const hand = await newHand(h, s);
    const shiftId = await shiftOn(h, s, s.j1, hand.user.userId, hand.onJ1);
    await removeWithGrace(h, s, hand.onJ1, 5, 0);
    sent(await send(hand, '/me/reports', report(shiftId)));
    const { jobId, assignments } = await jobIn(h, s, 'active', [hand.user.userId]);
    await removeWithGrace(h, s, assignments[0]!, 5, 3);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, jobId, next, s.ceo.userId);
    await tooLate(hand, {}, jobId);
  });
});

describe('G4-127 a cost moved to another job after its grace period', () => {
  /** The sender's cost on J1, rejected by the CEO; the request that sends it again on J2. */
  const rejectedOnJ1 = async (hand: Hand, ref: Body = {}) => {
    const body = expense(s.j1, ref);
    sent(await send(hand, '/me/expenses', body));
    sent(await post(app.gate, await tokenFor(h, s.ceo), `/expenses/${body.submissionId as string}/reject`, { reason: 'Gate wrong job' }), 200);
    return body.submissionId as string;
  };

  it('G4-127: a chain whose first cost arrived before the removal reaches the right job, through a correction sent after it', async () => {
    const hand = await newHand(h, s);
    const first = await rejectedOnJ1(hand);
    await removeWithGrace(h, s, hand.onJ2, 0, 0);
    // The second of the chain stays on J1 and arrives after J2's period: the first one's arrival is what counts.
    const second = await rejectedOnJ1(hand, { rejectedSubmissionRef: first });
    sent(await send(hand, '/me/expenses', expense(s.j2, { rejectedSubmissionRef: second })));
  });

  it('G4-127: a chain that began after the period is GRACE_PERIOD_ENDED on the other job, and nothing is stored', async () => {
    const hand = await newHand(h, s);
    await removeWithGrace(h, s, hand.onJ2, 0, 0);
    const first = await rejectedOnJ1(hand);
    await still(h, s.companyId, async () =>
      refusal(await send(hand, '/me/expenses', expense(s.j2, { rejectedSubmissionRef: first })), 'GRACE_PERIOD_ENDED'));
  });
});

describe('G4-128 a late cost is stored on a finished job', () => {
  it.each(['closed', 'cancelled'] as const)('G4-128: on a %s job an expense is stored arrived_late; a report and an issue are not; the limits count it', async (status) => {
    const hand = await newHand(h, s);
    let shiftId = '';
    const { jobId } = await jobIn(h, s, status, [hand.user.userId], async (made) => {
      shiftId = await shiftOn(h, s, made.jobId, hand.user.userId, made.assignments[0]!);
    });
    const late = expense(jobId);
    const open = expense(s.j1);
    sent(await send(hand, '/me/expenses', late));
    sent(await send(hand, '/me/expenses', open));
    const flags = await h.ownerQuery<{ id: string; arrived_late: boolean }>(
      'SELECT submission_id AS id, arrived_late FROM review.submissions WHERE submission_id = ANY($1::uuid[])', [[late.submissionId, open.submissionId]],
    );
    expect(Object.fromEntries(flags.rows.map((r) => [r.id, r.arrived_late]))).toEqual({ [late.submissionId as string]: true, [open.submissionId as string]: false });
    await still(h, s.companyId, async () => {
      refusal(await send(hand, '/me/reports', report(shiftId)), 'JOB_NOT_OPEN');
      refusal(await send(hand, '/me/issues', issue(jobId)), 'JOB_NOT_OPEN');
    });
    await bulkIssues(h, s, { jobId, by: hand.user.userId, n: 79 });
    expect(refusal(await send(hand, '/me/expenses', expense(jobId)), 'SUBMISSION_LIMIT_REACHED').limits).toEqual(['job_items_day']);
  });
});
