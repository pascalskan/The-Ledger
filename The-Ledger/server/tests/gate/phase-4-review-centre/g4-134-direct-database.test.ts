/**
 * G4-134 and 140: pay follows the hours worked (D-47) and the database holds the direct cost's mark (D-48). Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 3.4, 3.11c and 9.6a. Job A1.
 *
 * Red under: the gross computed from billable time on any path, or its update granted or allowed again (134); `is_direct`
 * dropped from one condition of a check or trigger (140).
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Outcome } from '../../support/phase1/db-outcome.ts';
import { hand, handBody } from '../../support/phase3/shifts.ts';
import { at, reviewGate, seedScene, signIn, type Scene } from '../../support/phase4/app.ts';
import {
  committed, endedShift, expenseHeader, expenseOf, headerOf, insertRow, insertTimesheet, reportOf, submissionsOf, type Values,
} from '../../support/phase4/seeds.ts';
import { seedUser } from '../../support/users.ts';

/** A marker rate (9.1): half an hour of it is 3695.585, a half penny. */
const RATE = '7391.17';
const WORKED = 1800;
const GROSS = '3695.59';

let h: Harness;
let s: Scene;
let submissionId: string;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h, { rate1: RATE });
});
afterAll(async () => {
  await h?.close();
});

/** One transaction as `ledger_app` or the owner, the deferred rules asked at the end. Nothing stays. */
const trial = (role: 'app' | 'owner', work: (c: pg.PoolClient) => Promise<unknown>): Promise<Outcome> =>
  h.ownerTransaction(async (c) => {
    try {
      if (role === 'app') await c.query('SET LOCAL ROLE ledger_app');
      await work(c);
      await c.query('SET CONSTRAINTS ALL IMMEDIATE');
      return { ok: true };
    } catch (error) {
      const e = error as { code?: string; constraint?: string; message?: string };
      return { ok: false, code: e.code, constraint: e.constraint, message: e.message };
    }
  });
const byCheck = (o: Outcome, constraint: string, label = constraint) =>
  expect([label, o.ok, o.code, o.constraint]).toEqual([label, false, '23514', constraint]);
const byTrigger = (o: Outcome, label: string) => expect([label, o.code, /permission denied/.test(o.message ?? '')]).toEqual([label, '42501', false]);
const byGrant = (o: Outcome, label: string) => expect([label, o.code, /permission denied/.test(o.message ?? '')]).toEqual([label, '42501', true]);

/** An approval of the timesheet as the CEO, with `price` written first, as 4.7 orders. */
const approval = (price: string, values: unknown[] = []) => async (c: pg.PoolClient) => {
  await c.query('UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $2 WHERE submission_id = $1', [submissionId, s.ceo.userId]);
  await c.query(`UPDATE review.timesheet_pricing SET ${price} WHERE submission_id = $1`, [submissionId, ...values]);
  await c.query(`UPDATE review.submissions SET status = 'approved', decided_at = clock_timestamp(), decided_by = $2 WHERE submission_id = $1`, [submissionId, s.ceo.userId]);
};

describe('G4-134 D-47 in the database', () => {
  beforeAll(async () => {
    const g = await reviewGate(h);
    const [pm] = await signIn(g, [s.pm1]);
    const shiftId = randomUUID();
    const body = await handBody(h, s.worker1.userId, { shiftId, startedAt: at(s, -86400), endedAt: at(s, -86400 + WORKED) });
    const res = await hand(g, pm!, s.j1, body);
    expect([res.status, res.body?.error]).toEqual([201, undefined]);
    const [made] = await submissionsOf(h, s.companyId, shiftId);
    submissionId = made!.header.submission_id;
    // A half penny goes up, and billable time starts as the hours worked.
    expect([made!.rate, Number(made!.pricing.worked_seconds), Number(made!.pricing.billable_seconds), made!.gross]).toEqual([RATE, WORKED, WORKED, GROSS]);
  });

  it('G4-134: the app updates no gross value, alone or with a lowered billable time inside an approval', async () => {
    const statement = 'UPDATE review.timesheet_pricing SET gross_value = 1.00 WHERE submission_id = $1';
    byGrant(await trial('app', (c) => c.query(statement, [submissionId])), 'alone');
    byGrant(
      await trial('app', approval(`billable_seconds = 900, billable_adjustment_reason = 'Gate lower reason', gross_value = 1847.79`)),
      'inside an approval',
    );
    // The twin: the same approval without the value.
    expect(await trial('app', approval(`billable_seconds = 900, billable_adjustment_reason = 'Gate lower reason'`))).toEqual({ ok: true });
  });

  it('G4-134: the owner cannot store the value of the billable time: the check on insert, the trigger on update', async () => {
    const priced = (more: Values) => async (c: pg.PoolClient) => {
      const shift = await endedShift(h, s);
      await insertTimesheet(c, s, shift, {
        timesheet: { worked_seconds: 3600 },
        pricing: { rate: RATE, billable_seconds: 1800, billable_adjustment_reason: 'Gate lower reason', ...more },
      });
    };
    byCheck(await trial('owner', priced({ gross_value: GROSS })), 'timesheet_pricing_gross_check', 'the billable half');
    expect(await trial('owner', priced({ gross_value: RATE }))).toEqual({ ok: true });
    byTrigger(
      await trial('owner', approval(`billable_seconds = 900, billable_adjustment_reason = 'Gate lower reason', gross_value = round(rate * 900 / 3600, 2)`)),
      'lowered and repriced',
    );
    byTrigger(await trial('owner', (c) => c.query('UPDATE review.timesheet_pricing SET gross_value = 1847.79 WHERE submission_id = $1', [submissionId])), 'alone');
    expect(await trial('owner', approval(`billable_seconds = 900, billable_adjustment_reason = 'Gate lower reason'`))).toEqual({ ok: true });
  });

  it('G4-134: a half penny of rate times worked seconds is stored rounded up, and the penny below is refused', async () => {
    const half = (gross: string) => async (c: pg.PoolClient) => {
      const shift = await endedShift(h, s);
      await insertTimesheet(c, s, shift, {
        timesheet: { worked_seconds: WORKED },
        pricing: { rate: RATE, worked_seconds: WORKED, billable_seconds: WORKED, gross_value: gross },
      });
    };
    byCheck(await trial('owner', half('3695.58')), 'timesheet_pricing_gross_check', 'rounded down');
    await expect(committed(h, half(GROSS))).resolves.toBeUndefined();
  });
});

describe('G4-140 the database holds the mark of a direct cost', () => {
  let ceo2: string;
  /** Committed rows of the owner: an opened and an unopened cost of a worker, a PM's re-entry, direct costs, rejected rows. */
  const made = { opened: '', unopened: '', reentry: '', waiting: '', rejectedDirect: '', rejected: '', rejectedOfCeo: '' };

  const own = () => s.ceo.userId;
  const header = (more: Values = {}) => expenseHeader(s, more);
  const directHeader = (more: Values = {}) => header({ submitter_id: own(), is_direct: true, requires_ceo: true, ...more });
  const put = async (c: pg.PoolClient, head: Values, content: Values = {}) => {
    await insertRow(c, 'submissions', head);
    await insertRow(c, 'expense_submissions', expenseOf(s.companyId, head.submission_id, content));
    return head.submission_id as string;
  };
  const putDirect = (c: pg.PoolClient, more: Values = {}, content: Values = {}) =>
    put(c, directHeader(more), { direct_reason: 'Gate direct reason', ...content });
  const open = (c: pg.PoolClient, id: string, by: string) =>
    c.query('UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $2 WHERE submission_id = $1', [id, by]);
  const settle = async (c: pg.PoolClient, id: string, status: 'approved' | 'rejected', by: string) => {
    await c.query('UPDATE review.submissions SET status = $2, decided_at = clock_timestamp(), decided_by = $3 WHERE submission_id = $1', [id, status, by]);
    if (status === 'rejected') await insertRow(c, 'rejections', { company_id: s.companyId, submission_id: id, reason: 'Gate rejection reason' });
  };
  /** Committed by the owner; `then` in the same transaction. */
  const stored = (work: (c: pg.PoolClient) => Promise<string>, then?: (c: pg.PoolClient, id: string) => Promise<unknown>) =>
    committed(h, async (c) => {
      const id = await work(c);
      await then?.(c, id);
      return id;
    });
  const rejectedBy = (by: string) => async (c: pg.PoolClient, id: string) => settle(c, id, 'rejected', by);
  const app = (work: (c: pg.PoolClient) => Promise<unknown>) => trial('app', work);
  const ok = async (work: (c: pg.PoolClient) => Promise<unknown>, label: string) => expect([label, await app(work)]).toEqual([label, { ok: true }]);

  beforeAll(async () => {
    ceo2 = (await seedUser(h, { companyId: s.companyId, role: 'ceo' })).userId;
    made.opened = await stored((c) => put(c, header()), (c, id) => open(c, id, own()));
    made.unopened = await stored((c) => put(c, header()));
    made.rejected = await stored((c) => put(c, header()), rejectedBy(own()));
    const ref = await stored((c) => put(c, header()), rejectedBy(own()));
    made.reentry = await stored((c) => put(c, header({ submitter_id: s.pm1.userId, work_of: s.worker1.userId, rejected_submission_ref: ref })));
    made.waiting = await stored((c) => putDirect(c));
    made.rejectedDirect = await stored((c) => putDirect(c), rejectedBy(ceo2));
    made.rejectedOfCeo = await stored((c) => put(c, header({ submitter_id: own() })), rejectedBy(ceo2));
  });

  it('G4-140: added, approved unopened by its sender and given its override reason in one unit', async () => {
    await ok(async (c) => {
      const id = await putDirect(c);
      await c.query(`UPDATE review.expense_submissions SET receipt_override_reason = 'Gate direct reason' WHERE submission_id = $1`, [id]);
      await settle(c, id, 'approved', own());
    }, 'one unit');
  });

  it('G4-140: an ordinary expense is neither approved nor opened by its sender', async () => {
    byCheck(await app((c) => settle(c, made.opened, 'approved', s.worker1.userId)), 'submissions_self_decision_check');
    await ok((c) => settle(c, made.opened, 'approved', own()), 'another approves');
    byCheck(await app((c) => open(c, made.unopened, s.worker1.userId)), 'submissions_self_open_check');
    await ok((c) => open(c, made.unopened, own()), 'another opens');
  });

  it('G4-140: a PM neither opens nor decides a re-entry they sent', async () => {
    byTrigger(await app((c) => open(c, made.reentry, s.pm1.userId)), 'opened_by');
    byTrigger(await app((c) => settle(c, made.reentry, 'rejected', s.pm1.userId)), 'decided_by');
    await ok(async (c) => {
      await open(c, made.reentry, own());
      await settle(c, made.reentry, 'rejected', own());
    }, 'a CEO opens and rejects');
  });

  it('G4-140: the mark and the reason are never updated', async () => {
    for (const statement of [
      'UPDATE review.submissions SET is_direct = NOT is_direct WHERE submission_id = $1',
      `UPDATE review.expense_submissions SET direct_reason = 'Gate changed' WHERE submission_id = $1`,
    ]) {
      byGrant(await app((c) => c.query(statement, [made.waiting])), statement);
      byTrigger(await trial('owner', (c) => c.query(statement, [made.waiting])), `owner: ${statement}`);
    }
  });

  it('G4-140: its sender opens and approves a direct cost, and never rejects it', async () => {
    await ok((c) => open(c, made.waiting, own()), 'the sender opens');
    await ok(async (c) => {
      await open(c, made.waiting, own());
      await settle(c, made.waiting, 'approved', own());
    }, 'the sender approves what they opened');
    byCheck(await app((c) => settle(c, made.waiting, 'rejected', own())), 'submissions_self_decision_check');
    await ok((c) => settle(c, made.waiting, 'rejected', ceo2), 'another rejects');
  });

  it('G4-140: a waiting one is not approved unopened, by another or in a later unit by its sender', async () => {
    byTrigger(await app((c) => settle(c, made.waiting, 'approved', ceo2)), 'another');
    byTrigger(await app((c) => settle(c, made.waiting, 'approved', own())), 'its sender, later');
    byTrigger(
      await app(async (c) => {
        const id = await putDirect(c);
        await settle(c, id, 'approved', ceo2);
      }),
      'another, in the unit that added it',
    );
  });

  it('G4-140: the mark is on a plain expense alone', async () => {
    const shift = await endedShift(h, s);
    const report = (is_direct: boolean) => async (c: pg.PoolClient) => {
      const head = headerOf(shift, { submission_type: 'report', is_direct });
      await insertRow(c, 'submissions', head);
      await insertRow(c, 'report_submissions', reportOf(s.companyId, head.submission_id));
    };
    byCheck(await app(report(true)), 'submissions_direct_check', 'a report');
    await ok(report(false), 'a report without the mark');
    const reentry = { work_of: s.worker1.userId, rejected_submission_ref: made.rejected };
    byCheck(await app((c) => putDirect(c, reentry)), 'submissions_direct_check', 'work_of');
    byCheck(await app((c) => putDirect(c, { rejected_submission_ref: made.rejectedOfCeo })), 'submissions_direct_check', 'a reference');
    byCheck(await app((c) => putDirect(c, { offline_queued: true })), 'submissions_direct_check', 'offline');
    byCheck(await app((c) => putDirect(c, { device_id: 'gate-device' })), 'submissions_direct_check', 'a device');
    await ok((c) => putDirect(c), 'a plain one');
  });

  it('G4-140: the mark and the reason go together, and a direct cost has no issue and no removal', async () => {
    byTrigger(await app((c) => put(c, directHeader())), 'the mark without a reason');
    byTrigger(await app((c) => put(c, header(), { direct_reason: 'Gate direct reason' })), 'a reason without the mark');
    byTrigger(await app((c) => putDirect(c, {}, { assignment_removed_at: new Date() })), 'a removal');
    const issueId = randomUUID();
    byTrigger(
      await app(async (c) => {
        await insertRow(c, 'issue_logs', {
          company_id: s.companyId, issue_id: issueId, job_id: s.j1, site_id: s.siteId, reported_by: own(), issue_type: 'access',
          severity: 'operational', title: 'Gate issue', description: 'Gate issue description',
        });
        await putDirect(c, {}, { source_issue_id: issueId });
      }),
      'an issue',
    );
    await ok((c) => putDirect(c), 'the pair');
  });

  it('G4-140: no correction and no re-entry names a rejected direct cost', async () => {
    byTrigger(await app((c) => put(c, header({ submitter_id: own(), rejected_submission_ref: made.rejectedDirect }))), 'by its sender');
    byTrigger(
      await app((c) => put(c, header({ submitter_id: s.pm1.userId, work_of: own(), rejected_submission_ref: made.rejectedDirect }))),
      'entered again',
    );
    await ok((c) => put(c, header({ submitter_id: own(), rejected_submission_ref: made.rejectedOfCeo })), 'an ordinary rejected one');
  });
});
