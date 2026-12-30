/**
 * G4-134: pay follows the hours worked (D-47), asked of the database. Spec: docs/backend/phases/PHASE-4-review-centre.md
 * 3.4, 3.11c and 9.6a. Job A1.
 *
 * Red under: the gross computed from billable time on any path, or its update granted or allowed again (134).
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Outcome } from '../../support/phase1/db-outcome.ts';
import { hand, handBody } from '../../support/phase3/shifts.ts';
import { at, reviewGate, seedScene, signIn, type Scene } from '../../support/phase4/app.ts';
import { committed, endedShift, insertTimesheet, submissionsOf, type Values } from '../../support/phase4/seeds.ts';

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
