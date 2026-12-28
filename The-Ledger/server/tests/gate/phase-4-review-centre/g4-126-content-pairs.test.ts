/**
 * G4-126: the late mark, a re-entry and the content pairs, as `ledger_app`, at commit. Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 3.11b, 4.16 and 9.4. Jobs G2a and M2a2.
 *
 * Every trial is one transaction that asks the deferred rules at its end and is then rolled back. A refusal by a trigger
 * also asks that it is not "permission denied"; a refusal by a check or key names it.
 *
 * Red under: no expense (or report) branch in the content trigger (pairs); no arrived_late check; no work_of check, or
 * `author_id` / `p.submitter_id` left in the lineage rule (re-entry); no self_open / self_decision change, or no CEO
 * rule for `submitter_id` on a re-entry (who opens and decides); `author_id` missing from the mutable list (good rows).
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Outcome } from '../../support/phase1/db-outcome.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import {
  committed, endedShift, expenseHeader, headerOf, insertRow, insertWithContent, type SeededShift, type Values,
} from '../../support/phase4/seeds.ts';

let h: Harness;
let a: Scene;
/** An ended shift of w1 with a rejected report on it, and a free one. */
let shift: SeededShift;
let free: SeededShift;
let rejectedReport: string;
/** A rejected expense of w1 for each use: one correction that counts per rejected row. */
let rejectedExpense: string;

const open = (c: pg.PoolClient, id: string, by: string) =>
  c.query(`UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $2 WHERE submission_id = $1`, [id, by]);
const settle = (c: pg.PoolClient, id: string, status: 'approved' | 'rejected', by: string) =>
  c.query(`UPDATE review.submissions SET status = $2, decided_at = clock_timestamp(), decided_by = $3 WHERE submission_id = $1`, [id, status, by]);
const reject = async (c: pg.PoolClient, id: string, by: string) => {
  await settle(c, id, 'rejected', by);
  await insertRow(c, 'rejections', { company_id: a.companyId, submission_id: id, reason: 'Gate rejection reason' });
};

/** One transaction of `ledger_app`, the deferred rules asked at the end. Nothing stays. */
const app = (work: (c: pg.PoolClient) => Promise<unknown>): Promise<Outcome> =>
  h.ownerTransaction(async (c) => {
    try {
      await c.query('SET LOCAL ROLE ledger_app');
      await work(c);
      await c.query('SET CONSTRAINTS ALL IMMEDIATE');
      return { ok: true };
    } catch (error) {
      const e = error as { code?: string; constraint?: string; message?: string };
      return { ok: false, code: e.code, constraint: e.constraint, message: e.message };
    }
  });

const byCheck = (o: Outcome, constraint: string, label = constraint) => expect([label, o.ok, o.code, o.constraint]).toEqual([label, false, '23514', constraint]);
const byTrigger = (o: Outcome, label: string) => expect([label, o.code, /permission denied/.test(o.message ?? '')]).toEqual([label, '42501', false]);

const rejectedRow = (header: Values) =>
  committed(h, async (c) => {
    const id = await insertWithContent(c, header);
    await reject(c, id, a.ceo.userId);
    return id;
  });

/** w1's rejected expense entered again by `sender`, `work_of` w1. */
const reentry = (sender: () => string, more: Values = {}) => () =>
  expenseHeader(a, { submitter_id: sender(), work_of: a.worker1.userId, rejected_submission_ref: rejectedExpense, ...more });
const sent = async (c: pg.PoolClient, header: Values) => insertWithContent(c, header);

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  a = await seedScene(h);
  shift = await endedShift(h, a);
  free = await endedShift(h, a);
  rejectedReport = await rejectedRow(headerOf(shift, { submission_type: 'report' }));
  rejectedExpense = await rejectedRow(expenseHeader(a));
});
afterAll(async () => {
  await h?.close();
});

describe('G4-126 content pairs', () => {
  it.each(['report', 'expense'] as const)('G4-126: a %s header with no row of its own is refused at commit; with it, it is accepted', async (type) => {
    const header = () => (type === 'report' ? headerOf(free, { submission_type: 'report' }) : expenseHeader(a));
    byTrigger(await app((c) => insertRow(c, 'submissions', header())), 'alone');
    expect(await app((c) => sent(c, header()))).toEqual({ ok: true });
  });
});

describe('G4-126 the late mark', () => {
  it('G4-126: arrived_late is stored on an expense and refused on a report', async () => {
    byCheck(await app((c) => sent(c, headerOf(free, { submission_type: 'report', arrived_late: true }))), 'submissions_arrived_late_check');
    expect(await app((c) => sent(c, expenseHeader(a, { arrived_late: true })))).toEqual({ ok: true });
  });
});

describe('G4-126 a re-entry', () => {
  it('G4-126: an expense and a report entered again for their author are accepted, the report on the author\'s shift', async () => {
    expect(await app((c) => sent(c, reentry(() => a.pm1.userId)()))).toEqual({ ok: true });
    const report = (author: () => string) => headerOf(shift, {
      submission_type: 'report', submitter_id: a.pm1.userId, work_of: author(), rejected_submission_ref: rejectedReport,
    });
    expect(await app((c) => sent(c, report(() => a.worker1.userId)))).toEqual({ ok: true });
  });

  it('G4-126: work_of equal to the sender, on a timesheet, or with no reference is refused by submissions_work_of_check', async () => {
    byCheck(await app((c) => sent(c, reentry(() => a.worker1.userId)())), 'submissions_work_of_check', 'equal to the sender');
    byCheck(await app((c) => sent(c, expenseHeader(a, { submitter_id: a.pm1.userId, work_of: a.worker1.userId }))), 'submissions_work_of_check', 'no reference');
    const timesheet = headerOf(free, { submitter_id: a.pm1.userId, work_of: a.worker1.userId });
    byCheck(await app((c) => insertRow(c, 'submissions', timesheet)), 'submissions_work_of_check', 'a timesheet with no reference');
  });

  it('G4-126: a correction of another author\'s row is refused, sent as one\'s own or for a third person', async () => {
    byTrigger(await app((c) => sent(c, expenseHeader(a, { submitter_id: a.worker2.userId, rejected_submission_ref: rejectedExpense }))), 'as own');
    byTrigger(await app((c) => sent(c, expenseHeader(a, { submitter_id: a.pm1.userId, work_of: a.worker2.userId, rejected_submission_ref: rejectedExpense }))), 'for another');
    // The sender's own name does not make the row theirs: the author is w1.
    byTrigger(await app((c) => sent(c, expenseHeader(a, { submitter_id: a.pm1.userId, rejected_submission_ref: rejectedExpense }))), 'no work_of');
  });

  it('G4-126: a rejected re-entry is corrected by the returned author, or entered again; not taken over by its sender', async () => {
    for (const [label, header, accepted] of [
      ['the author', () => expenseHeader(a), true],
      ['entered again', () => expenseHeader(a, { submitter_id: a.pm1.userId, work_of: a.worker1.userId }), true],
      ['the sender as own', () => expenseHeader(a, { submitter_id: a.pm1.userId }), false],
    ] as Array<[string, () => Values, boolean]>) {
      let reached = 'the rejected re-entry';
      const outcome = await app(async (c) => {
        const first = await sent(c, reentry(() => a.pm1.userId)());
        await open(c, first, a.ceo.userId);
        await reject(c, first, a.ceo.userId);
        reached = 'the correction';
        await sent(c, { ...header(), rejected_submission_ref: first });
      });
      expect([label, reached]).toEqual([label, 'the correction']);
      if (accepted) expect([label, outcome]).toEqual([label, { ok: true }]);
      else byTrigger(outcome, label);
    }
  });

  it('G4-126: opened_by and decided_by are never work_of, nor the sender of an ordinary row', async () => {
    const rows: Array<[string, () => Values, () => string]> = [
      ['work_of', reentry(() => a.pm1.userId), () => a.worker1.userId],
      ['the sender', () => expenseHeader(a), () => a.worker1.userId],
    ];
    for (const [label, header, who] of rows) {
      byCheck(await app(async (c) => open(c, await sent(c, header()), who())), 'submissions_self_open_check', `opened by ${label}`);
      byCheck(
        await app(async (c) => {
          const id = await sent(c, header());
          await open(c, id, a.ceo.userId);
          await settle(c, id, 'approved', who());
        }),
        'submissions_self_decision_check',
        `decided by ${label}`,
      );
    }
  });

  it('G4-126: on a re-entry, a sender who is not a CEO neither opens nor decides it', async () => {
    byTrigger(await app(async (c) => open(c, await sent(c, reentry(() => a.pm1.userId)()), a.pm1.userId)), 'opens');
    for (const status of ['approved', 'rejected'] as const) {
      byTrigger(
        await app(async (c) => {
          const id = await sent(c, reentry(() => a.pm1.userId)());
          await open(c, id, a.ceo.userId);
          await (status === 'approved' ? settle(c, id, status, a.pm1.userId) : reject(c, id, a.pm1.userId));
        }),
        status,
      );
    }
  });
});

describe('G4-126 good rows move on', () => {
  const GOOD: Array<[string, () => Values]> = [
    ['an expense', () => expenseHeader(a)],
    ['a report', () => headerOf(free, { submission_type: 'report' })],
    ['a re-entry', reentry(() => a.pm1.userId)],
  ];

  it.each(GOOD)('G4-126: %s is opened then approved, rejected, and withdrawn unopened', async (_label, header) => {
    for (const status of ['approved', 'rejected'] as const) {
      expect(
        await app(async (c) => {
          const id = await sent(c, header());
          await open(c, id, a.ceo.userId);
          await (status === 'approved' ? settle(c, id, status, a.ceo.userId) : reject(c, id, a.ceo.userId));
        }),
        status,
      ).toEqual({ ok: true });
    }
    expect(
      await app(async (c) => {
        const id = await sent(c, header());
        await c.query(`UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = now() WHERE submission_id = $1`, [id]);
      }),
      'withdrawn',
    ).toEqual({ ok: true });
  });

  it('G4-126: a CEO opens and approves their own re-entry', async () => {
    expect(
      await app(async (c) => {
        const id = await sent(c, reentry(() => a.ceo.userId)());
        await open(c, id, a.ceo.userId);
        await settle(c, id, 'approved', a.ceo.userId);
      }),
    ).toEqual({ ok: true });
  });
});
