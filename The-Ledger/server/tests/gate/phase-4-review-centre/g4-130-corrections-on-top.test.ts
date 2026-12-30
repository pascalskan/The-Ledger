/**
 * G4-130 and 131: corrections on top of a decided item (D-36). Spec: docs/backend/phases/PHASE-4-review-centre.md 3.7a,
 * 4.16a, 6, 7 and 8. Job M3e.
 *
 * Red under: a field of the table refused, or one outside it taken (130); `previous` from the client or the original only;
 * an approved timesheet, expense or report line corrected here; the sender, `work_of` or the only CEO let through; a
 * status, price, flag, record or token changed; a worker shown it; two corrections with one number, or a stored one
 * changed (131); 30 February read as 2 March, or a cost dated ahead, taken; one line's `previous` given for another's; a
 * 101st correction, by the route or past `item_corrections_no_check` (130).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { returnUser } from '../../support/phase4/people.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { start } from '../../support/phase2/http.ts';
import { auditEntries, recordedEvents, seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { moveJob, seedAssignment } from '../../support/phase3/part-2.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import { seedCatalogued } from '../../support/phase4/catalogue.ts';
import { expense, get, jobIn, newHand, post, refusal, sent, still, tokenFor, type Body } from '../../support/phase4/intake.ts';
import {
  approveFresh, headerRow, ownDate, ownerDecide, reject, reviewBench, sentExpense, sentReport, timesheet, view, withdraw,
  type Bench, type Kind,
} from '../../support/phase4/review.ts';
import { reviewState } from '../../support/phase4/seeds.ts';

const ITEM = randomUUID();
const TOOL = randomUUID();
const catalogue = {
  resolveStock: async (_u: unknown, ids: string[]) => ids.filter((id) => id === ITEM).map((id) => ({ id, unit: 'boxes', active: true })),
  resolveAssets: async (_u: unknown, ids: string[]) => ids.filter((id) => id === TOOL).map((id) => ({ id, active: true })),
  describeUsage: async (_u: unknown, q: { stockItemIds: string[]; assetIds: string[] }) => ({
    stock: q.stockItemIds.map((id) => ({ id, name: 'Gate screws', unit: 'boxes', status: 'active' })),
    assets: q.assetIds.map((id) => ({ id, name: 'Gate drill', status: 'available', assignment: 'here' })),
  }),
  suggestStockLocations: async () => [],
};
const REASON = 'Gate correction reason';

let h: Harness;
let app: Bench;
let s: Scene;
const t = { c: '', p1: '', p2: '', w1: '' };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
  await seedCatalogued(h, s, { stock: [ITEM], assets: [TOOL] });
  app = await reviewBench(h, { usageCatalogue: catalogue });
  // PM1 sends an expense of their own, which needs an assignment to the job (4.5).
  await seedWorkerProfile(h, s.companyId, s.pm1.userId, s.ceo.userId);
  await seedAssignment(h, s.companyId, s.j1, s.pm1.userId, s.ceo.userId);
  for (const [key, user] of [['c', s.ceo], ['p1', s.pm1], ['p2', s.pm2], ['w1', s.worker1]] as const) t[key] = await tokenFor(h, user);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

type Change = { field: string; lineNo?: number; value: unknown };
const body = (changes: Change[], after = 0, more: Body = {}): Body => ({
  correctionId: randomUUID(), afterCorrectionNo: after, reason: REASON, changes, ...more,
});
const correct = (token: string, id: string, b: Body) => post(app.gate, token, `/submissions/${id}/corrections`, b);
const one = (value: unknown = 'Gate right text', field = 'description'): Change[] => [{ field, value }];
const rejected = async (kind: Kind, id: string, token = t.c) => sent(await reject(app, token, kind, id), 200);

const cost = (more: Body = {}) => sentExpense(app, t.w1, s.j1, more);
const rejectedCost = async (more: Body = {}) => {
  const id = await cost(more);
  await rejected('expenses', id);
  return id;
};
const written = async () =>
  sentReport(app, t.w1, (await timesheet(h, s)).shift.shiftId, {
    stockLines: [{ stockItemId: ITEM, quantity: '2' }],
    equipmentLines: [{ assetId: TOOL, durationMinutes: 10 }],
    observations: [{ type: 'completed', description: 'Gate observed', photos: [] }],
  });
const stored = (changes: any[]) => changes.map((c) => [c.field, c.lineNo, c.previous, c.value]);

describe('G4-130 each field of 4.16a', () => {
  it('G4-130: a rejected timesheet: its five fields, with the server\'s `previous`; the event and the entry, with no free text in it', async () => {
    const sheet = await timesheet(h, s);
    await rejected('timesheets', sheet.id);
    const { startedAt, endedAt } = sheet.shift;
    const [from, to] = [new Date(Date.parse(startedAt) + 60_000).toISOString(), new Date(Date.parse(endedAt) - 60_000).toISOString()];
    const sentBody = body([
      { field: 'startedAt', value: from }, { field: 'endedAt', value: to }, { field: 'breakMinutes', value: 5 },
      { field: 'workedSeconds', value: 3000 }, { field: 'notes', value: 'GATE-NOTE-c41' },
    ]);
    const data = sent(await correct(t.p1, sheet.id, sentBody));
    expect([data.correctionId, data.submissionId, data.correctionNo, data.correctedBy.userId, data.reason]).toEqual([
      sentBody.correctionId, sheet.id, 1, s.pm1.userId, REASON,
    ]);
    expect(typeof data.correctedAt).toBe('string');
    expect(data.changes.map((c: any) => [c.field, c.lineNo])).toEqual(['startedAt', 'endedAt', 'breakMinutes', 'workedSeconds', 'notes'].map((f) => [f, null]));
    const previous = data.changes.map((c: any) => c.previous);
    expect([Date.parse(previous[0]), Date.parse(previous[1]), previous[2], previous[3], previous[4]]).toEqual([
      Date.parse(startedAt), Date.parse(endedAt), 0, 3600, null,
    ]);
    expect((await recordedEvents(h, s.companyId, { sourceObjectId: sheet.id })).filter((e) => e.event_type === 'SubmissionCorrected').map((e) => e.payload)).toEqual([
      { submissionId: sheet.id, jobId: s.j1, correctionId: sentBody.correctionId },
    ]);
    const [entry] = await auditEntries(h, s.companyId, { sourceObjectId: sheet.id, type: 'submission_corrected_on_top' });
    const text = JSON.stringify([entry!.previous_value, entry!.new_value, entry!.metadata]);
    for (const value of ['workedSeconds', '3600', '3000', REASON]) expect(text).toContain(value);
    expect(text).not.toContain('GATE-NOTE-c41');
  });

  it('G4-130: a rejected expense: its six fields, by the job\'s PM even where it was CEO-only', async () => {
    const id = await rejectedCost({ amount: '600.00' });
    const date = ownDate();
    const day = (await h.ownerQuery<{ d: string }>(`SELECT date_incurred::text AS d FROM review.expense_submissions WHERE submission_id = $1`, [id])).rows[0]!.d;
    const data = sent(await correct(t.p1, id, body([
      { field: 'amount', value: '13.00' }, { field: 'currency', value: 'EUR' }, { field: 'category', value: 'materials' },
      { field: 'dateIncurred', value: date }, { field: 'description', value: 'Gate right text' }, { field: 'billableToClient', value: true },
    ])));
    expect(stored(data.changes)).toEqual([
      ['amount', null, '600.00', '13.00'], ['currency', null, 'GBP', 'EUR'], ['category', null, 'travel', 'materials'],
      ['dateIncurred', null, day, date], ['description', null, 'Gate expense', 'Gate right text'], ['billableToClient', null, false, true],
    ]);
  });

  const reportFields: Change[] = [
    { field: 'workSummary', value: 'Gate right summary' }, { field: 'observations.type', lineNo: 1, value: 'defect' },
    { field: 'observations.description', lineNo: 1, value: 'Gate right observation' },
  ];
  const lineFields: Change[] = [
    { field: 'stockLines.quantity', lineNo: 1, value: '3' }, { field: 'stockLines.notes', lineNo: 1, value: 'Gate line note' },
    { field: 'equipmentLines.durationMinutes', lineNo: 1, value: 20 }, { field: 'equipmentLines.notes', lineNo: 1, value: 'Gate line note' },
  ];

  it('G4-130: a rejected report: the summary, the observation and both kinds of line', async () => {
    const id = await written();
    await rejected('reports', id);
    const data = sent(await correct(t.c, id, body([...reportFields, ...lineFields])));
    expect(data.changes.map((c: any) => [c.field, c.lineNo])).toEqual([...reportFields, ...lineFields].map((c) => [c.field, c.lineNo ?? null]));
    const previous = Object.fromEntries(data.changes.map((c: any) => [c.field, c.previous]));
    expect([previous.workSummary, previous['observations.type'], previous['observations.description'], Number(previous['stockLines.quantity']), previous['equipmentLines.durationMinutes']]).toEqual([
      'Gate work summary', 'completed', 'Gate observed', 2, 10,
    ]);
  });

  it('G4-130: an approved report takes its text, and its lines, an approved timesheet and an approved expense are CORRECT_THE_RECORD', async () => {
    const report = await written();
    sent(await approveFresh(app, t.p1, 'reports', report), 200);
    const sheet = await timesheet(h, s);
    sent(await approveFresh(app, t.p1, 'timesheets', sheet.id), 200);
    const paid = await cost();
    sent(await approveFresh(app, t.p1, 'expenses', paid), 200);
    await still(h, s.companyId, async () => {
      for (const change of lineFields) refusal(await correct(t.c, report, body([change])), 'CORRECT_THE_RECORD', change.field);
      refusal(await correct(t.c, sheet.id, body([{ field: 'breakMinutes', value: 5 }])), 'CORRECT_THE_RECORD');
      refusal(await correct(t.c, paid, body(one())), 'CORRECT_THE_RECORD');
    });
    sent(await correct(t.p1, report, body(reportFields)));
  });
});

describe('G4-130 who and what is refused', () => {
  it('G4-130: pending and withdrawn items, another PM, a worker, another company, the sender, and a changed or unknown field', async () => {
    const [pending, gone, done] = [await cost(), await cost(), await rejectedCost()];
    sent(await withdraw(app, t.w1, gone), 200);
    const report = await written();
    await rejected('reports', report);
    const mine = await sentExpense(app, t.p1, s.j1);
    await rejected('expenses', mine);
    const other = await seedScene(h);
    const foreign = await tokenFor(h, other.ceo);
    await still(h, s.companyId, async () => {
      for (const id of [pending, gone]) refusal(await correct(t.c, id, body(one())), 'CORRECTION_NOT_ALLOWED');
      for (const token of [t.p2, foreign]) refusal(await correct(token, done, body(one())), 'NOT_FOUND');
      refusal(await correct(t.w1, done, body(one())), 'FORBIDDEN');
      refusal(await correct(t.p1, mine, body(one())), 'OWN_SUBMISSION');
      refusal(await correct(t.c, done, body(one(), 1)), 'CONTENT_CHANGED');
      const invalid: Body[] = [
        body([]), body(one('Gate expense')), body(one('x', 'workSummary')), body([...one(), ...one()]), body(one('13', 'jobId')),
        body(one(13, 'amount')), body(one(), 0, { reason: 'too short' }), body(one(), 0, { status: 'approved' }),
      ];
      for (const b of invalid) refusal(await correct(t.c, done, b), 'VALIDATION_ERROR', JSON.stringify(b.changes));
      for (const change of [{ field: 'stockLines.stockItemId', lineNo: 1, value: randomUUID() }, { field: 'stockLines.quantity', lineNo: 9, value: '3' }]) {
        refusal(await correct(t.c, report, body([change])), 'VALIDATION_ERROR', change.field);
      }
    });
    sent(await correct(t.c, done, body(one())));
  });

  it('G4-130: neither the sender nor the author of a re-entry, the only CEO included', async () => {
    const own = await seedScene(h);
    const c = await tokenFor(h, own.ceo);
    const hand = await newHand(h, own);
    const original = await sentExpense(app, hand.token, own.j1, { billableToClient: true });
    await rejected('expenses', original, c);
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [hand.user.userId]);
    const again = expense(own.j1, { dateIncurred: ownDate(), rejectedSubmissionRef: original, billableToClient: true });
    sent(await post(app.gate, c, '/me/expenses', again));
    const id = again.submissionId as string;
    await rejected('expenses', id, c);
    await still(h, own.companyId, async () => refusal(await correct(c, id, body(one())), 'OWN_SUBMISSION'));
    await returnUser(h, hand.user.userId);
    await h.ownerQuery(`UPDATE identity.user_roles SET role = 'ceo' WHERE user_id = $1`, [hand.user.userId]);
    const author = await tokenFor(h, { ...hand.user, role: 'ceo' });
    await still(h, own.companyId, async () => refusal(await correct(author, id, body(one())), 'OWN_SUBMISSION'));
  });
});

describe('G4-130 values, lines and the limit', () => {
  it('G4-130: 30 February as a time and a cost dated ahead are 400 and write nothing', async () => {
    const sheet = await timesheet(h, s);
    await rejected('timesheets', sheet.id);
    const paid = await rejectedCost();
    const ahead = (await h.ownerQuery<{ d: string }>(`SELECT (current_date + 3)::text AS d`)).rows[0]!.d;
    await still(h, s.companyId, async () => {
      for (const field of ['startedAt', 'endedAt']) {
        refusal(await correct(t.c, sheet.id, body([{ field, value: '2026-02-30T08:00:00.000Z' }])), 'VALIDATION_ERROR', field);
      }
      for (const value of ['2026-02-30', ahead]) {
        refusal(await correct(t.c, paid, body([{ field: 'dateIncurred', value }])), 'VALIDATION_ERROR', value);
      }
    });
  });

  it('G4-130: a correction on a second line has that line\'s `previous`, and leaves the first line\'s to follow its own', async () => {
    const id = await sentReport(app, t.w1, (await timesheet(h, s)).shift.shiftId, {
      observations: [
        { type: 'completed', description: 'Gate observed first', photos: [] },
        { type: 'defect', description: 'Gate observed second', photos: [] },
      ],
    });
    await rejected('reports', id);
    const line = async (lineNo: number, value: string, after: number) =>
      stored(sent(await correct(t.c, id, body([{ field: 'observations.description', lineNo, value }], after))).changes);
    expect(await line(1, 'Gate right first', 0)).toEqual([['observations.description', 1, 'Gate observed first', 'Gate right first']]);
    expect(await line(2, 'Gate right second', 1)).toEqual([['observations.description', 2, 'Gate observed second', 'Gate right second']]);
    expect(await line(1, 'Gate right again', 2)).toEqual([['observations.description', 1, 'Gate right first', 'Gate right again']]);
  });

  it('G4-130: one item takes a hundred corrections, and the 101st is CORRECTION_NOT_ALLOWED', async () => {
    const id = await rejectedCost();
    // The first 99 by the owner: the route makes the hundredth.
    await h.ownerQuery(
      `INSERT INTO review.item_corrections (company_id, correction_id, submission_id, correction_no, corrected_by, reason, changes)
       SELECT $1, gen_random_uuid(), $2, n, $3, 'Gate correction reason',
              jsonb_build_array(jsonb_build_object('field', 'description', 'lineNo', NULL, 'previous', 'Gate ' || (n - 1), 'value', 'Gate ' || n))
         FROM generate_series(1, 99) AS n`,
      [s.companyId, id, s.ceo.userId],
    );
    const hundredth = body(one('Gate hundredth'), 99);
    const made = sent(await correct(t.c, id, hundredth));
    expect([made.correctionNo, stored(made.changes)]).toEqual([100, [['description', null, 'Gate 99', 'Gate hundredth']]]);
    await still(h, s.companyId, async () => {
      refusal(await correct(t.c, id, body(one('Gate one too many'), 100)), 'CORRECTION_NOT_ALLOWED');
      // The repeat of one already made comes before the limit.
      expect(sent(await correct(t.c, id, hundredth), 200).correctionNo).toBe(100);
    });
    const insert = (no: number) =>
      asRole(
        h, 'ledger_app',
        `INSERT INTO review.item_corrections (company_id, correction_id, submission_id, correction_no, corrected_by, reason, changes)
         VALUES ($1, gen_random_uuid(), $2, $3, $4, 'Gate correction reason', '[{"field":"description","lineNo":null,"previous":"a","value":"b"}]')`,
        [s.companyId, id, no, s.ceo.userId],
      );
    for (const no of [0, 101]) {
      const out = await insert(no);
      expect([no, out.ok, out.code, /item_corrections_no_check/.test(out.message ?? '')]).toEqual([no, false, '23514', true]);
    }
  });
});

describe('G4-130 the chain says which entries have corrections', () => {
  it('G4-130: `correctionCount` of each entry of the chain: two on the rejected cost, none on the one that replaced it', async () => {
    const id = await rejectedCost();
    sent(await correct(t.p1, id, body(one('Gate first'))));
    sent(await correct(t.c, id, body(one('Gate second'), 1)));
    const successor = await cost({ rejectedSubmissionRef: id });
    sent(await post(app.gate, t.c, `/expenses/${successor}/open`), 200);
    const countIn = async (seen: string, of: string) => {
      const chain = sent(await view(app, t.c, 'expenses', seen), 200).chain as { submissionId: string; correctionCount: number }[];
      return chain.find((x) => x.submissionId === of)?.correctionCount;
    };
    expect([await countIn(successor, id), await countIn(id, successor)]).toEqual([2, 0]);
  });
});

describe('G4-130 what a correction leaves alone', () => {
  it('G4-130: two in turn on a closed job: `previous` follows, nothing of the item changes, the worker sees none, the history counts two', async () => {
    const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const id = await sentExpense(app, t.w1, jobId);
    await rejected('expenses', id);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, jobId, next, s.ceo.userId);
    const detail = async (token: string) => sent(await view(app, token, 'expenses', id), 200);
    const before = await detail(t.p1);
    const rows = async () => ({ ...(await reviewState(h, s.companyId)), item_corrections: [] });
    const state = await rows();
    const calls = app.effects.calls.length;
    sent(await correct(t.p1, id, body([{ field: 'amount', value: '13.00' }])));
    const second = sent(await correct(t.c, id, body([{ field: 'amount', value: '14.00' }], 1)));
    expect([second.correctionNo, stored(second.changes)]).toEqual([2, [['amount', null, '13.00', '14.00']]]);
    for (const token of [t.c, t.p1]) {
      const after = await detail(token);
      expect(after.corrections.map((c: any) => c.correctionNo)).toEqual([1, 2]);
      if (token === t.p1) {
        expect([after.status, after.amount, after.flags, after.reviewToken]).toEqual([before.status, before.amount, before.flags, before.reviewToken]);
      }
    }
    expect([await rows(), app.effects.calls.length]).toEqual([state, calls]);
    for (const path of [`/me/submissions/${id}`, '/me/submissions']) {
      const text = JSON.stringify(sent(await get(app.gate, t.w1, path), 200));
      expect(text).not.toContain(REASON);
      expect(text).not.toContain('correctionCount');
      expect(text).not.toContain('14.00');
    }
    const history = sent(await get(app.gate, t.c, `/submissions?status=decided&jobId=${jobId}`), 200) as any[];
    expect(history.map((x) => [x.submissionId, x.correctionCount])).toEqual([[id, 2]]);
  });
});

describe('G4-131 one at a time, and for good', () => {
  it('G4-131: two at once on one number: one; a resend is 200; its id with another reason is SUBMISSION_KEY_REUSED', async () => {
    const id = await rejectedCost();
    const bodies = [body(one('Gate first')), body(one('Gate second'))];
    const both = await Promise.all([start(correct(t.c, id, bodies[0]!)), start(correct(t.p1, id, bodies[1]!))]);
    expect(both.map((r) => [r.status, r.body.error?.code]).sort()).toEqual([[201, undefined], [409, 'CONTENT_CHANGED']]);
    const won = both[0]!.status === 201 ? 0 : 1;
    const token = [t.c, t.p1][won]!;
    await still(h, s.companyId, async () => {
      expect(sent(await correct(token, id, bodies[won]!), 200).correctionNo).toBe(1);
      refusal(await correct(token, id, { ...bodies[won]!, reason: 'Gate another reason' }), 'SUBMISSION_KEY_REUSED');
    });
  });

  it('G4-131: the app cannot change or remove one, and cannot write one on a pending row, as the sender, or on an approved expense', async () => {
    const id = await rejectedCost();
    sent(await correct(t.c, id, body(one())));
    const [pending, paid] = [await cost(), await cost()];
    await ownerDecide(h, s.companyId, paid, 'approved', s.ceo.userId);
    const insert = (submissionId: string, by: string) =>
      asRole(
        h, 'ledger_app',
        `INSERT INTO review.item_corrections (company_id, correction_id, submission_id, correction_no, corrected_by, reason, changes)
         VALUES ($1, gen_random_uuid(), $2, 2, $3, 'Gate correction reason', '[{"field":"description","lineNo":null,"previous":"a","value":"b"}]')`,
        [s.companyId, submissionId, by],
      );
    // The control: the same statement on the rejected row, by the CEO, is taken.
    expect((await insert(id, s.ceo.userId)).ok).toBe(true);
    for (const statement of ["UPDATE review.item_corrections SET reason = 'Gate changed reason'", 'DELETE FROM review.item_corrections']) {
      expect([statement, await asRole(h, 'ledger_app', statement)]).toMatchObject([statement, { ok: false, code: '42501' }]);
    }
    for (const [what, submissionId, by] of [['pending', pending, s.ceo.userId], ['sender', id, s.worker1.userId], ['approved', paid, s.ceo.userId]]) {
      // The insert rule's refusal, not a missing grant.
      const out = await insert(submissionId!, by!);
      expect([what, out.ok, out.code, /permission denied/.test(out.message ?? '')]).toEqual([what, false, '42501', false]);
    }
    expect((await headerRow(h, id)).status).toBe('rejected');
  });
});
