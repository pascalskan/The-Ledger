/**
 * G4-42, 43, 75, 101 and 117, and the approval halves of G4-39, 40, 41, 45, 47, 51, 73, 83, 87, 90, 115 and 128: who may
 * approve, what must not have changed, and time that may be paid twice. Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.3, 4.4, 4.7 and 6. Job M3c. A person is archived and returns by the
 * owner's writes: Identity's routes are not under test here.
 *
 * Red under: scope read before the job lock (39); rule 3 or 4 skipped on approve (40, 41); two decisions of one row (45,
 * 47); an unopened item approved (51); a manager's own entry barred, its mark or its flag missing (42); who set a rate
 * barring someone (43); the token not recomputed, or computed from less (75, 83); overlaps not asked, not locked or not
 * audited (101); a finished job's item approved (117); the live rate read (73); money in a PM's answer (115).
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { call } from '../../support/phase3/api.ts';
import { auditEntries, seedWorkerRate, seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { moveJob, seedAssignment } from '../../support/phase3/part-2.ts';
import { at, seedScene, type Scene } from '../../support/phase4/app.ts';
import { seedCatalogued } from '../../support/phase4/catalogue.ts';
import { expense, file, jobIn, post, refusal, sent, still, tokenFor, type Body } from '../../support/phase4/intake.ts';
import {
  approve, approveFresh, headerRow, open, ownDate, ownerDecide, reject, reviewBench, reviewToken, sentExpense, sentReport, timesheet,
  view, withdraw, type Bench, type TimesheetSeed,
} from '../../support/phase4/review.ts';
import { seedUser } from '../../support/users.ts';

const ITEM = randomUUID();
let itemStatus = 'active';
const catalogue = {
  resolveStock: async (_u: unknown, ids: string[]) => ids.filter((id) => id === ITEM).map((id) => ({ id, unit: 'boxes', active: true })),
  resolveAssets: async () => [],
  describeUsage: async (_u: unknown, q: { stockItemIds: string[] }) => ({
    stock: q.stockItemIds.map((id) => ({ id, name: 'Gate screws', unit: 'boxes', status: itemStatus })),
    assets: [],
  }),
  suggestStockLocations: async () => [],
};
const ANY = 'a'.repeat(64);

let h: Harness;
let app: Bench;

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
  await seedCatalogued(h, s, { stock: [ITEM] });
  return { s, c: await tokenFor(h, s.ceo), p1: await tokenFor(h, s.pm1), p2: await tokenFor(h, s.pm2), w1: await tokenFor(h, s.worker1) };
}

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  app = await reviewBench(h, { usageCatalogue: catalogue });
  w = await world();
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

/** A stretch of its own, so that no two rows' shifts meet unless one asks for the same. */
let stretches = 0;
const stretch = () => -40 * 86400 - (stretches += 1) * 7200;
const sheet = async (v: TimesheetSeed = {}, of = w) => (await timesheet(h, of.s, { start: stretch(), ...v })).id;
const cost = (more: Body = {}, of = w, jobId = of.s.j1) => sentExpense(app, of.w1, jobId, more);
const opened = async (token: string, kind: 'timesheets' | 'expenses' | 'reports', id: string) => sent(await open(app, token, kind, id), 200);
const codes = (data: any): string[] => data.flags.map((f: any) => f.code);
const entryOf = async (id: string, type: string, of = w) => (await auditEntries(h, of.s.companyId, { sourceObjectId: id, type }))[0];
const status = async (id: string) => (await headerRow(h, id)).status;
const nothing = (work: () => Promise<unknown>, of = w) => still(h, of.s.companyId, work);

describe('G4-39, 40, 41, 51 who may approve', () => {
  it('G4-39, 41, 51: another job\'s PM is 404, a PM is CEO_REQUIRED, and an unopened item is OPEN_REQUIRED', async () => {
    const plain = await sheet();
    const dear = await cost({ amount: '600.00' });
    await nothing(async () => {
      refusal(await approve(app, w.p2, 'timesheets', plain, { reviewToken: ANY }), 'NOT_FOUND');
      refusal(await approve(app, w.p1, 'expenses', dear, { reviewToken: ANY }), 'CEO_REQUIRED');
      refusal(await approve(app, w.p1, 'timesheets', plain, { reviewToken: reviewToken(plain, w.s.pm1.userId) }), 'OPEN_REQUIRED');
    });
    sent(await approveFresh(app, w.p1, 'timesheets', plain), 200);
    sent(await approveFresh(app, w.c, 'expenses', dear, { receiptOverrideReason: 'Gate receipt reason' }), 200);
  });

  it('G4-39: the job\'s PM is changed while their approval waits for the job: 404, nothing approved', async () => {
    const { jobId } = await jobIn(h, w.s, 'active', [w.s.worker1.userId]);
    const id = await cost({}, w, jobId);
    const token = (await opened(w.p1, 'expenses', id)).reviewToken;
    const held = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR UPDATE', [jobId]);
    let answer;
    try {
      const running = start(approve(app, w.p1, 'expenses', id, { reviewToken: token }));
      await waitForLockWaiters(h, 1);
      await held.commit(['UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, w.s.pm2.userId]]);
      answer = await running;
    } finally {
      await held.release();
    }
    refusal(answer, 'NOT_FOUND');
    expect(await status(id)).toBe('pending_review');
    expect(app.effects.of(id)).toHaveLength(0);
  });

  it('G4-40: a worker made CEO may not approve their own item', async () => {
    const own = await world();
    const id = await cost({}, own);
    await h.ownerQuery(`UPDATE identity.user_roles SET role = 'ceo' WHERE user_id = $1`, [own.s.worker1.userId]);
    const token = await tokenFor(h, { ...own.s.worker1, role: 'ceo' });
    await nothing(async () => refusal(await approve(app, token, 'expenses', id, { reviewToken: ANY }), 'OWN_SUBMISSION'), own);
    sent(await approveFresh(app, own.c, 'expenses', id), 200);
  });
});

describe('G4-45, 47 one decision', () => {
  it('G4-45: approve against reject, each first: one wins and the other is ALREADY_DECIDED', async () => {
    for (const first of ['approve', 'reject'] as const) {
      const id = await cost();
      const token = (await opened(w.p1, 'expenses', id)).reviewToken;
      const run = (which: string) => start(which === 'approve' ? approve(app, w.p1, 'expenses', id, { reviewToken: token }) : reject(app, w.c, 'expenses', id));
      const held = await holdThenCommit(h, 'SELECT 1 FROM review.submissions WHERE submission_id = $1 FOR NO KEY UPDATE', [id]);
      let answers;
      try {
        const one = run(first);
        await waitForLockWaiters(h, 1);
        const two = run(first === 'approve' ? 'reject' : 'approve');
        await waitForLockWaiters(h, 2);
        await held.commit();
        answers = await Promise.all([one, two]);
      } finally {
        await held.release();
      }
      expect([first, answers[0]!.status, answers[1]!.status, answers[1]!.body.error?.code]).toEqual([first, 200, 409, 'ALREADY_DECIDED']);
      expect(await status(id)).toBe(first === 'approve' ? 'approved' : 'rejected');
      expect(app.effects.of(id)).toHaveLength(first === 'approve' ? 1 : 0);
    }
  });

  it('G4-47: a rejected or withdrawn row is not approved, and an approved one is neither rejected nor withdrawn', async () => {
    const [gone, back, done] = [await cost(), await cost(), await cost()];
    sent(await reject(app, w.p1, 'expenses', gone), 200);
    sent(await withdraw(app, w.w1, back), 200);
    sent(await approveFresh(app, w.p1, 'expenses', done), 200);
    await nothing(async () => {
      for (const id of [gone, back]) refusal(await approve(app, w.p1, 'expenses', id, { reviewToken: ANY }), 'ALREADY_DECIDED');
      refusal(await reject(app, w.c, 'expenses', done), 'ALREADY_DECIDED');
      refusal(await withdraw(app, w.w1, done), 'ALREADY_DECIDED');
    });
  });
});

describe('G4-42, 43, 115 a manager\'s own entry', () => {
  it('G4-42: hours the PM typed or closed are theirs to open, approve and reject, flagged; the approval says so', async () => {
    const typed = await sheet({ by: w.s.pm1.userId });
    const closed = await sheet({ closedBy: w.s.pm1.userId });
    const refused = await sheet({ by: w.s.pm1.userId });
    await refusedWithout(typed);
    for (const id of [typed, closed]) {
      sent(await approveFresh(app, w.p1, 'timesheets', id), 200);
      expect((await entryOf(id, 'timesheet_approved'))!.new_value).toMatchObject({ approverEnteredHours: true });
    }
    expect(codes(await opened(w.p1, 'timesheets', refused))).toContain('reviewer_involved');
    sent(await reject(app, w.p1, 'timesheets', refused), 200);

    // A correction of hours the PM typed is still theirs.
    const again = { submissionId: randomUUID(), shiftId: (await headerRow(h, refused)).shift_id, rejectedSubmissionRef: refused, workedSeconds: 3600, breakMinutes: 0, offlineQueued: false };
    sent(await post(app.gate, w.w1, '/me/timesheets', again));
    sent(await approveFresh(app, w.p1, 'timesheets', again.submissionId), 200);
    expect((await entryOf(again.submissionId, 'timesheet_approved'))!.new_value).toMatchObject({ approverEnteredHours: true });
  });

  /** The token of a reader who was shown every flag but `reviewer_involved`: refused. */
  async function refusedWithout(id: string): Promise<void> {
    const data = await opened(w.p1, 'timesheets', id);
    expect(codes(data).sort()).toEqual(['manual_entry', 'reviewer_involved']);
    // The control: built the same way with both flags, it is the token shown.
    const tokenWith = (...names: string[]) => reviewToken(id, w.s.pm1.userId, [], names.map((code) => ({ code })));
    expect(data.reviewToken).toBe(tokenWith('manual_entry', 'reviewer_involved'));
    await nothing(async () => refusal(await approve(app, w.p1, 'timesheets', id, { reviewToken: tokenWith('manual_entry') }), 'CONTENT_CHANGED'));
  }

  it('G4-42: the CEO approves what they typed, and a manager with no part another\'s: `approverEnteredHours` true and false', async () => {
    const byCeo = await sheet({ by: w.s.ceo.userId });
    const byOther = await sheet({ job: 'j2', by: w.s.ceo.userId });
    sent(await approveFresh(app, w.c, 'timesheets', byCeo), 200);
    sent(await approveFresh(app, w.p2, 'timesheets', byOther), 200);
    expect([(await entryOf(byCeo, 'timesheet_approved'))!.new_value, (await entryOf(byOther, 'timesheet_approved'))!.new_value]).toMatchObject([
      { approverEnteredHours: true }, { approverEnteredHours: false },
    ]);
  });

  it('G4-43: the manager who set the rate a timesheet was priced at approves it', async () => {
    const id = await sheet({ pricing: { rate_set_by: w.s.pm1.userId } });
    sent(await approveFresh(app, w.p1, 'timesheets', id), 200);
  });

  it('G4-115: the approval of typed hours shows the PM their rate, repeated too; of late hours and of their own, no rate or value', async () => {
    const typed = await sheet({ by: w.s.pm1.userId });
    const first = sent(await approveFresh(app, w.p1, 'timesheets', typed), 200);
    const repeat = sent(await approve(app, w.p1, 'timesheets', typed, { reviewToken: ANY }), 200);
    expect([first.pricing?.rate, repeat.pricing?.rate]).toEqual(['18.00', '18.00']);
    const late = await sheet({ held: true });
    await ownerDecide(h, w.s.companyId, late, 'approved', w.s.ceo.userId);
    expect(sent(await approve(app, w.p1, 'timesheets', late, { reviewToken: ANY }), 200).pricing).toBeNull();
    // An assignment names a worker profile.
    await seedWorkerProfile(h, w.s.companyId, w.s.pm1.userId, w.s.ceo.userId);
    const assignmentId = await seedAssignment(h, w.s.companyId, w.s.j1, w.s.pm1.userId, w.s.ceo.userId, { assignedAt: at(w.s, -90 * 86400) });
    const own = await sheet({ worker: w.s.pm1, assignmentId });
    const res = await approve(app, w.p1, 'timesheets', own, { reviewToken: ANY });
    refusal(res, 'OWN_SUBMISSION');
    expect(res.text).not.toContain('18.00');
  });
});

/** Declares a receipt with an expense, and answers how to make it arrive. */
async function withReceipt(): Promise<{ id: string; arrive: () => Promise<void> }> {
  const receipt = file(100, 'image/jpeg');
  const id = await cost({ receipt });
  return {
    id,
    arrive: async () => {
      const to = sent(await post(app.gate, w.w1, `/me/files/${receipt.fileId}/upload`), 200);
      const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(97)]);
      expect((await request(app.gate.app).put(to.url).set('Content-Type', 'application/octet-stream').send(bytes)).status).toBe(204);
      sent(await post(app.gate, w.w1, `/me/files/${receipt.fileId}/confirm`), 200);
    },
  };
}

describe('G4-75, 83, 73 what was shown is what is approved', () => {
  const stale = async (kind: 'timesheets' | 'expenses' | 'reports', id: string, token: string) =>
    nothing(async () => refusal(await approve(app, w.p1, kind, id, { reviewToken: token }), 'CONTENT_CHANGED'));

  it('G4-75: a file that arrived, a cost or a shift added or decided since the reading is CONTENT_CHANGED; a fresh reading is not', async () => {
    const receipt = await withReceipt();
    const before = (await opened(w.p1, 'expenses', receipt.id)).reviewToken;
    await receipt.arrive();
    await stale('expenses', receipt.id, before);
    sent(await approveFresh(app, w.p1, 'expenses', receipt.id), 200);

    const day = ownDate();
    const first = await cost({ dateIncurred: day });
    const alone = (await opened(w.p1, 'expenses', first)).reviewToken;
    const second = await cost({ dateIncurred: day, amount: '13.00' });
    await stale('expenses', first, alone);
    // Approving one of two same-day costs does not make the other's reading old.
    const [a, b] = [(await opened(w.p1, 'expenses', first)).reviewToken, (await opened(w.p1, 'expenses', second)).reviewToken];
    sent(await approve(app, w.p1, 'expenses', first, { reviewToken: a }), 200);
    sent(await approve(app, w.p1, 'expenses', second, { reviewToken: b }), 200);

    const time = stretch();
    const one = await sheet({ start: time });
    const shown = (await opened(w.p1, 'timesheets', one)).reviewToken;
    const other = await sheet({ start: time + 1800 });
    await stale('timesheets', one, shown);
    const pending = (await opened(w.p1, 'timesheets', one)).reviewToken;
    sent(await approveFresh(app, w.p1, 'timesheets', other), 200);
    await stale('timesheets', one, pending);
    const fresh = (await opened(w.p1, 'timesheets', one)).reviewToken;
    await nothing(async () => refusal(await approve(app, w.p1, 'timesheets', one, { reviewToken: fresh }), 'OVERLAP_NOT_CONFIRMED'));
    sent(await approve(app, w.p1, 'timesheets', one, { reviewToken: fresh, confirmedOverlaps: [other] }), 200);
  });

  it('G4-75: no token is 400; a made-up one, another item\'s and another viewer\'s are CONTENT_CHANGED', async () => {
    const [id, other] = [await cost(), await cost()];
    expect((await opened(w.p1, 'expenses', id)).reviewToken).toBe(reviewToken(id, w.s.pm1.userId));
    await nothing(async () => refusal(await approve(app, w.p1, 'expenses', id, {}), 'VALIDATION_ERROR'));
    for (const token of [ANY, reviewToken(other, w.s.pm1.userId), reviewToken(id, w.s.ceo.userId)]) await stale('expenses', id, token);
    sent(await approve(app, w.p1, 'expenses', id, { reviewToken: reviewToken(id, w.s.pm1.userId) }), 200);
  });

  it('G4-83: a catalogue answer changed since the reading is CONTENT_CHANGED', async () => {
    const shift = await timesheet(h, w.s, { start: stretch() });
    const id = await sentReport(app, w.w1, shift.shift.shiftId, { stockLines: [{ stockItemId: ITEM, quantity: '2' }] });
    const token = (await opened(w.p1, 'reports', id)).reviewToken;
    itemStatus = 'discontinued';
    try {
      await stale('reports', id, token);
      sent(await approveFresh(app, w.p1, 'reports', id), 200);
    } finally {
      itemStatus = 'active';
    }
  });

  it('G4-73: a rate changed after the shift does not change what is approved', async () => {
    const own = await world();
    const id = await sheet({}, own);
    await seedWorkerRate(h, own.s.companyId, own.s.worker1.userId, own.s.ceo.userId, { rate: '99.00', setAt: new Date() });
    sent(await approveFresh(app, own.p1, 'timesheets', id), 200);
    expect(app.effects.of(id)[0]!.input).toMatchObject({ rate: '18.00', grossValue: '18.00' });
  });
});

describe('G4-101 time paid twice', () => {
  const record = (submissionId: string, jobId: string) => ({ submissionId, jobId, startedAt: expect.any(String), endedAt: expect.any(String) });
  const overlapped = async (token: string, id: string, names: string[] | undefined, other: string, jobId: string) => {
    const reviewTokenNow = (await opened(token, 'timesheets', id)).reviewToken;
    const body = { reviewToken: reviewTokenNow, ...(names === undefined ? {} : { confirmedOverlaps: names }) };
    const res = await approve(app, token, 'timesheets', id, body);
    expect(refusal(res, 'OVERLAP_NOT_CONFIRMED').records).toEqual([record(other, jobId)]);
    expect(res.text).not.toContain('18.00');
  };
  const confirms = async (id: string) => (await entryOf(id, 'timesheet_overlap_confirmed'))!.new_value as Body;

  it('G4-101: a correction of hours since typed again and approved is approved only naming them; a PM who typed them may, and it is marked', async () => {
    const time = stretch();
    const original = await sheet({ start: time });
    sent(await reject(app, w.p1, 'timesheets', original), 200);
    const typed = await sheet({ start: time, by: w.s.pm1.userId });
    sent(await approveFresh(app, w.p1, 'timesheets', typed), 200);
    const body = { submissionId: randomUUID(), shiftId: (await headerRow(h, original)).shift_id, rejectedSubmissionRef: original, workedSeconds: 3600, breakMinutes: 0, offlineQueued: false };
    sent(await post(app.gate, w.w1, '/me/timesheets', body));
    const id = body.submissionId;
    await opened(w.p1, 'timesheets', id);
    await nothing(async () => {
      await overlapped(w.p1, id, undefined, typed, w.s.j1);
      const token = (await opened(w.p1, 'timesheets', id)).reviewToken;
      refusal(await approve(app, w.p1, 'timesheets', id, { reviewToken: token, confirmedOverlaps: [typed, randomUUID()] }), 'VALIDATION_ERROR');
    });
    const token = (await opened(w.p1, 'timesheets', id)).reviewToken;
    sent(await approve(app, w.p1, 'timesheets', id, { reviewToken: token, confirmedOverlaps: [typed] }), 200);
    expect(await confirms(id)).toMatchObject({ confirmedOwnEntry: true });
    expect(JSON.stringify(await confirms(id))).toContain(typed);
  });

  it.each([
    ['CEO typed the other record', 'ceo', undefined, 'c', true], ['CEO typed this one', undefined, 'ceo', 'c', true],
    ['a second CEO, who typed neither', 'ceo', undefined, 'c2', false],
  ] as const)('G4-101: %s', async (_what, otherBy, mine, approver, own) => {
    const x = await world();
    const time = stretch();
    const other = await sheet({ start: time, ...(otherBy ? { by: x.s.ceo.userId } : {}) }, x);
    await ownerDecide(h, x.s.companyId, other, 'approved', x.s.ceo.userId);
    const id = await sheet({ start: time, ...(mine ? { by: x.s.ceo.userId } : {}) }, x);
    const token = approver === 'c' ? x.c : await tokenFor(h, await seedUser(h, { companyId: x.s.companyId, role: 'ceo' }));
    const shown = (await opened(token, 'timesheets', id)).reviewToken;
    sent(await approve(app, token, 'timesheets', id, { reviewToken: shown, confirmedOverlaps: [other] }), 200);
    expect((await entryOf(id, 'timesheet_overlap_confirmed', x))!.new_value).toMatchObject({ confirmedOwnEntry: own });
  });

  it('G4-101: an approved record on another PM\'s job is named to the PM, who confirms it', async () => {
    const time = stretch();
    const there = await sheet({ job: 'j2', start: time });
    sent(await approveFresh(app, w.p2, 'timesheets', there), 200);
    const here = await sheet({ start: time });
    await opened(w.p1, 'timesheets', here);
    await nothing(async () => overlapped(w.p1, here, undefined, there, w.s.j2));
    const token = (await opened(w.p1, 'timesheets', here)).reviewToken;
    sent(await approve(app, w.p1, 'timesheets', here, { reviewToken: token, confirmedOverlaps: [there] }), 200);
  });

  it('G4-101: two overlapping pending timesheets approved at once: the second waits, then must read and name the first', async () => {
    const time = stretch();
    const here = await sheet({ start: time });
    const there = await sheet({ job: 'j2', start: time });
    const [a, b] = [(await opened(w.p1, 'timesheets', here)).reviewToken, (await opened(w.p2, 'timesheets', there)).reviewToken];
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    app.effects.plan.set(here, async (answer) => {
      await held;
      return answer;
    });
    const first = start(approve(app, w.p1, 'timesheets', here, { reviewToken: a }));
    let second;
    try {
      await expect.poll(() => app.effects.of(here).length).toBe(1);
      second = start(approve(app, w.p2, 'timesheets', there, { reviewToken: b }));
      // It must be seen waiting: the two share no row, only the worker's time.
      await waitForLockWaiters(h, 1);
    } finally {
      release();
    }
    sent(await first, 200);
    refusal(await second, 'CONTENT_CHANGED');
    await nothing(async () => overlapped(w.p2, there, undefined, here, w.s.j1));
  });
});

describe('G4-117, 128 finished jobs', () => {
  it.each(['closed', 'cancelled'] as const)('G4-117: a pending item that is not a late cost on a %s job is JOB_NOT_OPEN', async (to) => {
    const { jobId } = await jobIn(h, w.s, 'active', [w.s.worker1.userId]);
    const id = await cost({}, w, jobId);
    const token = (await opened(w.p1, 'expenses', id)).reviewToken;
    for (const next of to === 'closed' ? (['pending_closure', 'closed'] as const) : (['cancelled'] as const)) {
      await moveJob(h, w.s.companyId, jobId, next, w.s.ceo.userId);
    }
    await nothing(async () => refusal(await approve(app, w.p1, 'expenses', id, { reviewToken: token }), 'JOB_NOT_OPEN'));
  });

  it('G4-128: late costs are approved by the CEO and the PM and rejected, the job unchanged; a billable one is CEO_REQUIRED', async () => {
    const { jobId } = await jobIn(h, w.s, 'active', [w.s.worker1.userId]);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, w.s.companyId, jobId, next, w.s.ceo.userId);
    const send = async (more: Body = {}) => {
      const body = expense(jobId, { dateIncurred: ownDate(), ...more });
      sent(await post(app.gate, w.w1, '/me/expenses', body));
      return body.submissionId as string;
    };
    const [byPm, byCeo, no, billable] = [await send(), await send(), await send(), await send({ billableToClient: true })];
    const job = async () => (await h.ownerQuery('SELECT status FROM operational.jobs WHERE job_id = $1', [jobId])).rows;
    sent(await approveFresh(app, w.p1, 'expenses', byPm), 200);
    sent(await approveFresh(app, w.c, 'expenses', byCeo), 200);
    sent(await reject(app, w.p1, 'expenses', no), 200);
    await nothing(async () => refusal(await approve(app, w.p1, 'expenses', billable, { reviewToken: ANY }), 'CEO_REQUIRED'));
    for (const id of [byPm, byCeo]) expect(app.effects.of(id)[0]!.input).toMatchObject({ arrivedLate: true });
    expect(await job()).toEqual([{ status: 'closed' }]);
  });
});

describe('G4-87, 90 archived people', () => {
  const leave = (userId: string) => h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [userId]);

  it('G4-87: an archived worker\'s pending timesheet, report and expense are approved as anyone\'s, and they can correct nothing', async () => {
    const x = await world();
    const shift = await timesheet(h, x.s, { start: stretch() });
    const report = await sentReport(app, x.w1, shift.shift.shiftId);
    const [kept, gone] = [await cost({}, x), await cost({}, x)];
    sent(await reject(app, x.p1, 'expenses', gone), 200);
    await leave(x.s.worker1.userId);
    for (const [kind, id] of [['timesheets', shift.id], ['reports', report], ['expenses', kept]] as const) sent(await approveFresh(app, x.p1, kind, id), 200);
    await nothing(async () => {
      const res = await post(app.gate, x.w1, '/me/expenses', expense(x.s.j1, { dateIncurred: ownDate(), rejectedSubmissionRef: gone }));
      expect([401, 403]).toContain(res.status);
    }, x);
  });

  it('G4-90: the CEO approves what an archived PM had opened; the job\'s new PM approves the rest', async () => {
    const x = await world();
    const [openedByGone, other] = [await cost({}, x), await cost({}, x)];
    await opened(x.p1, 'expenses', openedByGone);
    await leave(x.s.pm1.userId);
    await nothing(async () => refusal(await approve(app, x.p2, 'expenses', openedByGone, { reviewToken: ANY }), 'NOT_FOUND'), x);
    sent(await approveFresh(app, x.c, 'expenses', openedByGone), 200);
    sent(await call(app.gate, 'post', `/jobs/${x.s.j1}/pm`, x.c, { assignedPmId: x.s.pm2.userId }), 200);
    sent(await approveFresh(app, x.p2, 'expenses', other), 200);
    expect(sent(await view(app, x.p2, 'expenses', openedByGone), 200).status).toBe('approved');
  });
});
