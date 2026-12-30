/** Phase 5 gate, part 5.2: what each approval makes (spec 9.3: G5-13 to 19; 4.5). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { seedWorkerRate } from '../../support/phase3/part-1.ts';
import { post, sent } from '../../support/phase4/intake.ts';
import { sentExpense, timesheet } from '../../support/phase4/review.ts';
import { seedLocation } from '../../support/phase4a/seeds.ts';
import {
  approval, approved, company5, eventsOf, failingInsert, footprint, gate5, recordsOf, reportSent, type Gate5,
} from '../../support/phase5/app.ts';
import type { Tokens } from '../../support/phase5/app.ts';
import type { World } from '../../support/phase5/world.ts';
import { endBody, hand, handBody, msIso, shifted, startBody, worker } from '../../support/phase3/shifts.ts';

let h: Harness;
let g: Gate5;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await gate5(h);
});
afterAll(async () => {
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

/** A cost with no receipt above the company's figure is approved only with a reason (Phase 4); below it, a reason is refused. */
async function approveCost(token: string, id: string): Promise<void> {
  const res = await approval(g, token, 'expenses', id);
  if (res.status === 200) return;
  // The only refusal retried: the one that asks for the reason.
  expect([res.status, res.body.error?.code]).toEqual([422, 'RECEIPT_REASON_REQUIRED']);
  await approved(g, token, 'expenses', id, { receiptOverrideReason: 'Gate receipt lost' });
}

const classify = (companyId: string, userId: string, classification: 'employee' | 'contractor') =>
  h.ownerQuery('UPDATE operational.worker_profiles SET classification = $3 WHERE company_id = $1 AND user_id = $2', [companyId, userId, classification]);

const lines = (w: { items: readonly string[]; assets: readonly string[] }, quantities: string[], minutes: number[]) => ({
  stockLines: quantities.map((quantity, i) => ({ stockItemId: w.items[i]!, quantity })),
  equipmentLines: minutes.map((durationMinutes, i) => ({ assetId: w.assets[i]!, durationMinutes })),
});
const newCost = (table: 'item' | 'asset', companyId: string, id: string, value: string, by: string) =>
  table === 'item'
    ? h.ownerQuery(
        `INSERT INTO inventory.stock_item_costs (company_id, cost_id, stock_item_id, unit_cost, currency, set_by) VALUES ($1, $2, $3, $4, 'GBP', $5)`,
        [companyId, randomUUID(), id, value, by],
      )
    : h.ownerQuery(
        `INSERT INTO inventory.asset_rates (company_id, rate_id, asset_id, cost_model, cost_rate, currency, set_by) VALUES ($1, $2, $3, 'per_hour', $4, 'GBP', $5)`,
        [companyId, randomUUID(), id, value, by],
      );

describe('G5-13, 14 hours', () => {
  // A record that does not say what was approved is refused by the database's own trigger (`*_matches_source`), so
  // a wrong figure in the code shows here as a `500` at the approval, not as a wrong value.
  it('G5-13: one entry at the frozen rate, with the classification at approval, gross and UK work date, unchanged by later changes', async () => {
    const { w, t } = await company5(h);
    const made = await timesheet(h, w, {});
    // Between the shift's end and the approval: a new rate, and another classification.
    await seedWorkerRate(h, w.companyId, w.worker1.userId, w.ceo.userId, { rate: '31.00', setAt: new Date() });
    await classify(w.companyId, w.worker1.userId, 'contractor');
    await approved(g, t.p1, 'timesheets', made.id);
    const [entry, ...more] = await recordsOf(h, made.id);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({
      record_type: 'timesheet_entry', line_no: 0, worker_id: w.worker1.userId, job_id: w.j1, amount: '18.00', currency: 'GBP',
      status: 'normalized', approved_by: w.pm1.userId, at_decision: true,
    });
    const workDate = (await h.ownerQuery<{ d: string }>(`SELECT (($1::timestamptz AT TIME ZONE 'Europe/London')::date)::text AS d`, [made.shift.startedAt])).rows[0]!.d;
    expect(entry!.entry).toMatchObject({ classification: 'contractor', rate: 18, worked_seconds: 3600, billable_seconds: 3600, work_date: workDate });
    await seedWorkerRate(h, w.companyId, w.worker1.userId, w.ceo.userId, { rate: '44.00', setAt: new Date() });
    await classify(w.companyId, w.worker1.userId, 'employee');
    expect(await recordsOf(h, made.id)).toEqual([entry]);
  });

  it('G5-14: two like shifts, one with billable time lowered: both pay rate × worked time; billable and reason as approved', async () => {
    const { w, t } = await company5(h);
    const [full, lowered] = [await timesheet(h, w, {}), await timesheet(h, w, {})];
    await approved(g, t.p1, 'timesheets', full.id);
    await approved(g, t.p1, 'timesheets', lowered.id, { billableSeconds: 900, billableAdjustmentReason: 'Gate waiting time' });
    const [a] = await recordsOf(h, full.id);
    const [b] = await recordsOf(h, lowered.id);
    expect([a!.amount, b!.amount]).toEqual(['18.00', '18.00']);
    expect(a!.entry).toMatchObject({ billable_seconds: 3600, billable_adjustment_reason: null });
    expect(b!.entry).toMatchObject({ worked_seconds: 3600, billable_seconds: 900, billable_adjustment_reason: 'Gate waiting time' });
  });
});

/** A shift of `seconds` ended through the real routes: the worker's own start and end, or P1's hand entry. */
async function ended(w: World, t: Tokens, how: 'ended' | 'by hand', seconds: number, ago: number) {
  const startedAt = await msIso(h, -ago);
  const times = { startedAt, endedAt: shifted(startedAt, seconds) };
  const shiftId = randomUUID();
  if (how === 'by hand') {
    sent(await hand(g.gate, t.p1, w.j1, await handBody(h, w.worker1.userId, { shiftId, ...times })));
  } else {
    sent(await worker.start(g.gate, t.w1, await startBody(h, w.j1, { shiftId, startedAt })));
    sent(await worker.end(g.gate, t.w1, shiftId, await endBody(h, { endedAt: times.endedAt })), 200);
  }
  const found = await h.ownerQuery<{ submission_id: string; work_date: string }>(
    `SELECT submission_id, ($3::timestamptz AT TIME ZONE 'Europe/London')::date::text AS work_date
       FROM review.submissions WHERE company_id = $1 AND shift_id = $2`, [w.companyId, shiftId, startedAt]);
  return { id: found.rows[0]!.submission_id, workDate: found.rows[0]!.work_date };
}

describe('G5-13, 17 shifts ended through the real routes', () => {
  it.each(['ended', 'by hand'] as const)('G5-13: a shift %s: one entry at the rate at its end, whatever is set later', async (how) => {
    const { w, t } = await company5(h);
    const made = await ended(w, t, how, 3600, 7200);
    await seedWorkerRate(h, w.companyId, w.worker1.userId, w.ceo.userId, { rate: '31.00', setAt: new Date() });
    await classify(w.companyId, w.worker1.userId, 'contractor');
    await approved(g, t.c1, 'timesheets', made.id);
    const [entry, ...more] = await recordsOf(h, made.id);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ record_type: 'timesheet_entry', worker_id: w.worker1.userId, job_id: w.j1, amount: '18.00', approved_by: w.ceo.userId });
    expect(entry!.entry).toMatchObject({ classification: 'contractor', rate: 18, worked_seconds: 3600, billable_seconds: 3600, work_date: made.workDate });
  });

  it.each(['ended', 'by hand'] as const)('G5-17: one second, a shift %s: half a penny rounds away from zero', async (how) => {
    const { w, t } = await company5(h);
    const made = await ended(w, t, how, 1, 600);
    await approved(g, t.c1, 'timesheets', made.id);
    expect((await recordsOf(h, made.id)).map((r) => [r.amount, r.entry.worked_seconds])).toEqual([['0.01', 1]]);
  });
});

describe('G5-15 costs', () => {
  // A record that does not say what was approved is refused by the database's own trigger (`*_matches_source`), so
  // a wrong figure in the code shows here as a `500` at the approval, not as a wrong value.
  it('G5-15: billable, not billable, in EUR, over £500: one entry each; a waiting charge only for the billable, same money', async () => {
    const { w, t } = await company5(h);
    for (const [label, body, billed] of [
      ['billable', { amount: '12.50', billableToClient: true }, true],
      ['not billable', { amount: '13.50', billableToClient: false }, false],
      ['EUR', { amount: '40.00', currency: 'EUR', billableToClient: true }, true],
      ['over £500', { amount: '900.00', billableToClient: true }, true],
    ] as const) {
      const id = await sentExpense({ ...g } as never, t.w1, w.j1, body);
      await approveCost(t.c1, id);
      const records = await recordsOf(h, id);
      const money = [body.amount, 'currency' in body ? body.currency : 'GBP'];
      expect([label, records.map((r) => r.record_type)]).toEqual([label, billed ? ['expense_entry', 'invoice_line_item'] : ['expense_entry']]);
      for (const r of records) expect([label, r.amount, r.currency, r.line_no, r.worker_id]).toEqual([label, ...money, 0, w.worker1.userId]);
      if (billed) expect(records[1]!.line).toMatchObject({ source_record_id: records[0]!.record_id, inclusion_status: 'pending_inclusion' });
    }
  });
});

describe('G5-16, 17 reports', () => {
  it('G5-16: each line at the price in force at approval and the chosen place; `applied` equals the records; nothing else', async () => {
    const { w, t } = await company5(h);
    const store = await seedLocation(h, w, 'depot', { name: 'Second depot' });
    const id = await reportSent(h, g, w, t.w1, lines(w, ['2', '3'], [60, 90]));
    await newCost('item', w.companyId, w.items[0], '2.5000', w.ceo.userId);
    await newCost('asset', w.companyId, w.assets[0], '7.00', w.ceo.userId);
    const data = await approved(g, t.p1, 'reports', id, { stockLocations: [{ lineNo: 2, locationId: store }] });
    const records = await recordsOf(h, id);
    expect(records.map((r) => [r.record_type, r.line_no, r.amount, r.worker_id])).toEqual([
      ['equipment_usage_record', 1, '7.00', w.worker1.userId], ['equipment_usage_record', 2, '4.50', w.worker1.userId],
      ['inventory_mutation', 1, '5.00', w.worker1.userId], ['inventory_mutation', 2, '3.00', w.worker1.userId],
    ]);
    expect(records.slice(2).map((r) => [r.stock.location_id, Number(r.stock.unit_cost)])).toEqual([[w.depot, 2.5], [store, 1]]);
    expect(records.slice(0, 2).map((r) => [r.equipment.duration_minutes, Number(r.equipment.cost_rate)])).toEqual([[60, 7], [90, 3]]);
    expect(data.applied.stockLines.map((l: any) => [l.lineNo, l.locationId, l.unitCost])).toEqual([[1, w.depot, '2.5000'], [2, store, '1.0000']]);
    expect(data.applied.equipmentLines.map((l: any) => [l.lineNo, l.costRate])).toEqual([[1, '7.00'], [2, '3.00']]);

    const empty = await reportSent(h, g, w, t.w1, {});
    await approved(g, t.p1, 'reports', empty);
    expect(await recordsOf(h, empty)).toEqual([]);
  });

  // A record that does not say what was approved is refused by the database's own trigger (`*_matches_source`), so
  // a wrong figure in the code shows here as a `500` at the approval, not as a wrong value.
  it('G5-17: exactly half a penny rounds away from zero, once; the largest quantity × unit cost is stored', async () => {
    const { w, t } = await company5(h);
    await newCost('item', w.companyId, w.items[0], '0.0100', w.ceo.userId);
    await newCost('asset', w.companyId, w.assets[0], '0.30', w.ceo.userId);
    await newCost('item', w.companyId, w.items[1], '99999999.9999', w.ceo.userId);
    // 0.5 × 0.01 = 0.005; 1 minute at 0.30 an hour = 0.005.
    const id = await reportSent(h, g, w, t.w1, lines(w, ['0.5', '999999999.999'], [1]));
    await approved(g, t.p1, 'reports', id);
    const records = await recordsOf(h, id);
    const exact = (await h.ownerQuery<{ a: string }>('SELECT round(999999999.999::numeric * 99999999.9999, 2)::text AS a')).rows[0]!.a;
    expect(records.map((r) => r.amount)).toEqual(['0.01', '0.01', exact]);
    // A worked time × rate on half a penny: 1 second at 18.00 is 0.005.
    const made = await timesheet(h, w, { seconds: 1, pricing: { gross_value: '0.01' } });
    await approved(g, t.p1, 'timesheets', made.id);
    expect((await recordsOf(h, made.id))[0]!.amount).toBe('0.01');
  });
});

describe('G5-18, 19 an approval that cannot be completed', () => {
  it('G5-18: two lines at an inactive and another company’s place: `422` naming both, the report still waits', async () => {
    const { w, t } = await company5(h);
    const other = await company5(h);
    const closed = await seedLocation(h, w, 'depot', { name: 'Closed depot' });
    await h.ownerQuery(`UPDATE inventory.stock_locations SET status = 'inactive' WHERE location_id = $1`, [closed]);
    const id = await reportSent(h, g, w, t.w1, lines(w, ['1', '1'], []));
    const before = await footprint(h, w.companyId);
    const res = await approval(g, t.p1, 'reports', id, { stockLocations: [{ lineNo: 1, locationId: closed }, { lineNo: 2, locationId: other.w.depot }] });
    expect([res.status, res.body.error?.code]).toEqual([422, 'LOCATION_NOT_AVAILABLE']);
    expect(res.body.error.details.lineNos).toEqual([1, 2]);
    expect(await footprint(h, w.companyId)).toEqual(before);
    await approved(g, t.p1, 'reports', id);
  });

  it.each(['timesheets', 'expenses', 'reports'] as const)(
    'G5-19: a failing record insert, audit append or event write leaves nothing of an approval of %s',
    async (kind) => {
      const { w, t } = await company5(h);
      const id =
        kind === 'timesheets' ? (await timesheet(h, w, {})).id
        : kind === 'expenses' ? await sentExpense({ ...g } as never, t.w1, w.j1, { billableToClient: true })
        : await reportSent(h, g, w, t.w1, lines(w, ['1'], [30]));
      const reviewToken = sent(await post(g.gate, t.c1, `/${kind}/${id}/open`), 200).reviewToken;
      const before = await footprint(h, w.companyId);
      const ours = `NEW.company_id = '${w.companyId}'::uuid`;
      const writes: Array<[string, string, string]> = [
        ['record', 'financial.records', ours],
        // For a report, this module's own entries, so that the Review Centre's is not the one that fails.
        ['audit', 'audit.audit_entries', kind === 'reports' ? `${ours} AND NEW.entry_type IN ('inventory_mutation_created', 'equipment_usage_recorded')` : ours],
        ['event', 'intelligence.event_outbox', `${ours} AND NEW.source_module = 'financial_normalization'`],
      ];
      for (const [label, table, when] of writes) {
        const restore = await failingInsert(h, table, when);
        try {
          const res = await post(g.gate, t.c1, `/${kind}/${id}/approve`, { reviewToken });
          expect([label, res.status]).toEqual([label, 500]);
        } finally {
          await restore();
        }
        expect([label, await footprint(h, w.companyId)]).toEqual([label, before]);
      }
      sent(await post(g.gate, t.c1, `/${kind}/${id}/approve`, { reviewToken }), 200);
      expect((await recordsOf(h, id)).length).toBeGreaterThan(0);
      expect((await eventsOf(h, w.companyId)).some((e) => e.source_module === 'financial_normalization')).toBe(true);
    },
  );
});
