/**
 * Phase 5 gate, part 5.4: what a correction records, hours moved to the right job, an expense's facts, and a cost and
 * its client charge corrected apart (spec 9.5: G5-42, 43, 79, 86, 87; 4.7, 7, 8, D-36, D-49, D-51).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { eventsOfType } from '../../support/phase2/seed.ts';
import { hand, rateAt } from '../../support/phase3/shifts.ts';
import { seedAsset, seedItem, seedMovement } from '../../support/phase4a/seeds.ts';
import { approval, approved, company5, gate5, recordsOf, type Gate5, type Tokens } from '../../support/phase5/app.ts';
import { ask, approvedRequest, asked, correctedByRoute, reject, requestDetail, type Values } from '../../support/phase5/corrections.ts';
import { approvedCost, approvedHours, approvedUsage, data, listed, shiftOf, status } from '../../support/phase5/figures.ts';
import { original, refusedAsk } from '../../support/phase5/g4.ts';
import * as p5 from '../../support/phase5/seeds.ts';
import type { World } from '../../support/phase5/world.ts';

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

async function stocked(w: World, t: Tokens) {
  const itemId = await seedItem(h, w, { cost: '2.5000', name: 'Gate fact item' });
  await seedMovement(h, w as never, { itemId, locationId: w.depot, quantity: '100' });
  const [record] = await approvedUsage(h, g, t.c1, await shiftOf(h, w), { stock: [{ itemId, quantity: '4' }] });
  return { itemId, recordId: record!.record_id as string, submissionId: record!.submission_id as string };
}

// ---------------------------------------------------------------------------
// G5-42
// ---------------------------------------------------------------------------

interface Entry {
  entry_type: string;
  source_object_type: string;
  source_object_id: string;
  destination_object_type: string | null;
  destination_object_id: string | null;
  job_id: string | null;
  values: string;
}
/** The audit entries written since `seen`, and the number there are now. */
async function auditSince(companyId: string, seen: number): Promise<Entry[]> {
  const found = await h.ownerQuery<Entry>(
    `SELECT entry_type, source_object_type, source_object_id, destination_object_type, destination_object_id, job_id,
            concat(previous_value::text, ' ', new_value::text, ' ', metadata::text) AS values
       FROM audit.audit_entries WHERE company_id = $1 ORDER BY sequence_no`, [companyId]);
  return found.rows.slice(seen);
}
const EVENTS = ['CorrectionRequestCreated', 'CorrectionApproved', 'CorrectionRejected', 'VoidRecordCreated', 'AdjustmentRecordCreated'];
const eventsNow = async (companyId: string) => {
  const all = [];
  for (const type of EVENTS) all.push(...(await eventsOfType(h, companyId, type)).map((e) => ({ type, payload: e.payload })));
  return all;
};
const keys = (value: object) => Object.keys(value).sort();

describe('G5-42 the audit and events of a request, an approval and a rejection', () => {
  interface Case {
    readonly name: string;
    readonly kind: 'timesheet_entry' | 'inventory_mutation';
    readonly values: Values;
    /** The signed change to the count, previous minus corrected; `null` when no stock quantity changes. */
    readonly stock: number | null;
    readonly secrets: readonly string[];
  }
  const CASES: Case[] = [
    { name: 'a quantity', kind: 'inventory_mutation', values: { quantity: '2.5' }, stock: 1.5, secrets: ['6.25', '10.00', '2.5000'] },
    { name: 'a cost alone', kind: 'inventory_mutation', values: { unitCost: '7.7777' }, stock: null, secrets: ['7.7777', '31.11', '10.00'] },
    { name: 'a void of stock', kind: 'inventory_mutation', values: 'void', stock: 4, secrets: ['10.00', '2.5000'] },
    { name: 'a timesheet', kind: 'timesheet_entry', values: { rate: '23.45' }, stock: null, secrets: ['23.45', '18.00'] },
  ];

  it.each(CASES)('G5-42: $name', async (c) => {
    const { w, t } = await company5(h);
    let recordId: string;
    let workerId: string;
    let submissionId: string;
    let itemId = '';
    if (c.kind === 'timesheet_entry') {
      const made = await approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w), rate: '18.00', gross: '18.00' });
      [recordId, submissionId, workerId] = [made.record.record_id, made.submissionId, w.worker1.userId];
    } else {
      const made = await stocked(w, t);
      [recordId, submissionId, workerId, itemId] = [made.recordId, made.submissionId, w.worker1.userId, made.itemId];
    }
    let seen = (await auditSince(w.companyId, 0)).length;
    let events = await eventsNow(w.companyId);
    const fresh = async () => {
      const entries = await auditSince(w.companyId, seen);
      const all = await eventsNow(w.companyId);
      const added = all.filter((e) => !events.some((old) => JSON.stringify(old) === JSON.stringify(e)));
      seen += entries.length;
      events = all;
      const text = JSON.stringify(added.map((e) => e.payload));
      for (const secret of [...c.secrets, 'zzq-event-reason', 'zzq-event-note']) expect([secret, text.includes(secret)]).toEqual([secret, false]);
      return { entries, events: Object.fromEntries(added.map((e) => [e.type, e.payload as any])) };
    };
    const about = (entry: Entry, type: string, destination: string, id?: string) => {
      expect([entry.entry_type, entry.source_object_type, entry.source_object_id, entry.destination_object_type, entry.job_id])
        .toEqual([type, c.kind, recordId, destination, w.j1]);
      if (id !== undefined) expect(entry.destination_object_id).toBe(id);
    };
    const requestType = c.values === 'void' ? 'void_request_created' : 'adjustment_request_created';

    // The one to be rejected.
    const first = await asked(g, t.p1, recordId, c.kind === 'timesheet_entry' ? { workedSeconds: 1800, billableSeconds: 1800 } : c.values, { reason: 'zzq-event-reason' });
    let got = await fresh();
    expect(got.entries).toHaveLength(1);
    about(got.entries[0]!, c.kind === 'timesheet_entry' ? 'adjustment_request_created' : requestType, 'correction_request', first.requestId);
    expect(got.entries[0]!.values).toContain('zzq-event-reason');
    expect(Object.keys(got.events)).toEqual(['CorrectionRequestCreated']);
    expect(keys(got.events.CorrectionRequestCreated)).toEqual(['jobId', 'kind', 'recordId', 'recordType', 'requestId', 'requestedBy']);
    expect(got.events.CorrectionRequestCreated).toMatchObject({ requestId: first.requestId, recordId, recordType: c.kind, jobId: w.j1, requestedBy: w.pm1.userId });

    expect((await reject(g, t.c1, first.requestId, 'zzq-event-note')).status).toBe(200);
    got = await fresh();
    expect(got.entries).toHaveLength(1);
    about(got.entries[0]!, 'correction_rejected', 'correction_request', first.requestId);
    expect(got.entries[0]!.values).toContain('zzq-event-note');
    expect(Object.keys(got.events)).toEqual(['CorrectionRejected']);
    expect(got.events.CorrectionRejected).toEqual({ requestId: first.requestId, recordId, jobId: w.j1 });

    const second = await asked(g, t.c1, recordId, c.values, { reason: 'zzq-event-reason' });
    got = await fresh();
    about(got.entries[0]!, requestType, 'correction_request', second.requestId);
    const answer = await approvedRequest(g, t.c1, second.requestId);
    got = await fresh();
    expect(got.entries).toHaveLength(1);
    about(got.entries[0]!, 'correction_approved', 'correction_record', answer.correction.correctionId);
    expect(got.entries[0]!.values).toContain(second.requestId);
    const made = c.values === 'void' ? 'VoidRecordCreated' : 'AdjustmentRecordCreated';
    expect(Object.keys(got.events).sort()).toEqual([made, 'CorrectionApproved'].sort());
    const approvedEvent = got.events.CorrectionApproved;
    expect(keys(approvedEvent)).toEqual(['jobId', 'payFlagged', 'recordId', 'requestId']);
    expect(approvedEvent).toMatchObject({ requestId: second.requestId, recordId, jobId: w.j1 });
    // Only an exported entry's pay can be flagged (4.9); nothing here is exported.
    if (c.kind === 'inventory_mutation') expect(approvedEvent.payFlagged).toBe(false);
    const created = got.events[made];
    expect(keys(created)).toEqual(['correctionId', 'jobId', 'recordId', 'recordType', 'stock', 'submissionId', 'workerId']);
    expect(created).toMatchObject({ correctionId: answer.correction.correctionId, recordId, recordType: c.kind, jobId: w.j1, workerId, submissionId });
    if (c.stock === null) expect(created.stock).toBeNull();
    else {
      expect(keys(created.stock)).toEqual(['locationId', 'quantity', 'stockItemId']);
      expect([created.stock.stockItemId, created.stock.locationId, Number(created.stock.quantity)]).toEqual([itemId, w.depot, c.stock]);
    }
  });
});

// ---------------------------------------------------------------------------
// G5-43
// ---------------------------------------------------------------------------

describe('G5-43 hours approved on the wrong job', () => {
  it('G5-43: voided there, typed in on the right one and approved naming the first: its cost leaves one job and takes the other’s special rate', async () => {
    const { w, t } = await company5(h);
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '18.00', '2020-01-01T00:00:00Z');
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '25.00', '2020-01-02T00:00:00Z', w.j2);
    const shift = await shiftOf(h, w);
    const first = await approvedHours(h, g, w, t.c1, { shift, rate: '18.00', gross: '18.00' });
    await correctedByRoute(g, t.c1, t.c1, first.record.record_id, 'void');
    const shiftId = randomUUID();
    const typed = await hand(g.gate, t.c1, w.j2, {
      shiftId, workerId: w.worker1.userId, startedAt: shift.startedAt, endedAt: shift.endedAt, breakMinutes: 0, reason: 'Gate right job',
    });
    expect([typed.status, typed.body?.error?.code]).toEqual([201, undefined]);
    const submissionId = (await h.ownerQuery<{ submission_id: string }>(
      'SELECT submission_id FROM review.submissions WHERE company_id = $1 AND shift_id = $2', [w.companyId, shiftId])).rows[0]!.submission_id;
    const unnamed = await approval(g, t.c1, 'timesheets', submissionId);
    expect([unnamed.status, unnamed.body.error?.code]).toEqual([409, 'OVERLAP_NOT_CONFIRMED']);
    await approved(g, t.c1, 'timesheets', submissionId, { confirmedOverlaps: [first.submissionId] });
    const [entry] = await recordsOf(h, submissionId);
    expect([entry!.job_id, entry!.amount, entry!.entry.rate]).toEqual([w.j2, '25.00', 25]);
    expect((await data(g, t.c1, `/jobs/${w.j1}/totals`)).labourCost).toBe('0.00');
    expect((await data(g, t.c1, `/jobs/${w.j2}/totals`)).labourCost).toBe('25.00');
  });
});

// ---------------------------------------------------------------------------
// G5-79
// ---------------------------------------------------------------------------

describe('G5-79 an expense’s facts (D-36)', () => {
  it('G5-79: description alone, then category and date with a new amount, then a void: every earlier value kept, the line its own', async () => {
    const { w, t } = await company5(h);
    const made = await approvedCost(h, g, w, t.c1, { amount: '64.00', billable: true, description: 'zzq-first-words' });
    const id = made.entry;
    const before = await original(h, made.line!);
    const first = await correctedByRoute(g, t.p1, t.c1, id, { description: 'zzq-second-words' });
    expect([first.answer.correction.delta, first.answer.correction.correctedAmount]).toEqual(['0.00', '64.00']);
    expect((await data(g, t.p1, `/records/${id}`)).current).toEqual({ category: 'travel', dateIncurred: '2026-01-05', description: 'zzq-second-words' });
    await correctedByRoute(g, t.p1, t.c1, id, { category: 'materials', dateIncurred: '2026-01-07', amount: '66.00' });
    await correctedByRoute(g, t.c1, t.c1, id, 'void');
    const record = await data(g, t.c1, `/records/${id}`);
    expect(record.current).toEqual({ category: 'materials', dateIncurred: '2026-01-07', description: 'zzq-second-words' });
    expect(record.detail).toMatchObject({ category: 'travel', dateIncurred: '2026-01-05', description: 'zzq-first-words' });
    expect(record.corrections.map((c: any) => [c.previousAmount, c.correctedAmount, c.delta, c.previousCategory, c.correctedCategory,
      c.previousDateIncurred, c.correctedDateIncurred, c.previousDescription, c.correctedDescription])).toEqual([
      ['64.00', '64.00', '0.00', 'travel', 'travel', '2026-01-05', '2026-01-05', 'zzq-first-words', 'zzq-second-words'],
      ['64.00', '66.00', '2.00', 'travel', 'materials', '2026-01-05', '2026-01-07', 'zzq-second-words', 'zzq-second-words'],
      ['66.00', '0.00', '-66.00', 'materials', 'materials', '2026-01-07', '2026-01-07', 'zzq-second-words', 'zzq-second-words'],
    ]);
    const listedCost = (await listed(g, t.c1)).find((r) => r.recordId === id);
    expect(listedCost.current.description).toBe('zzq-second-words');
    expect(await original(h, made.line!)).toBe(before);
    expect((await data(g, t.c1, `/records/${made.line}`)).currentAmount).toBe('64.00');
    const movements = await h.ownerQuery('SELECT 1 FROM inventory.stock_movements WHERE company_id = $1 AND source_mutation_id = $2', [w.companyId, id]);
    expect(movements.rows).toEqual([]);
    const audited = JSON.stringify((await auditSince(w.companyId, 0)).filter((e) => e.entry_type.includes('correction') || e.entry_type.includes('request')));
    for (const words of ['zzq-first-words', 'zzq-second-words']) expect([words, audited.includes(words)]).toEqual([words, false]);
    expect(audited).toContain('descriptionChanged');
    expect((await auditSince(w.companyId, 0)).map((e) => e.entry_type)).not.toContain('payroll_record_correction_required');
  });

  /** The latest date a cost may have: today at UTC+14; `days` later than it. */
  const dayAt14 = (days: number) => new Date(Date.now() + (14 * 3600 + days * 86400) * 1000).toISOString().slice(0, 10);

  it('G5-79: facts of anything but a cost, a void with one, and bad values are 400; the database refuses them written directly', async () => {
    const { w, t } = await company5(h);
    const cost = await approvedCost(h, g, w, t.c1, { amount: '64.00', billable: true });
    const hours = (await approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w), rate: '18.00', gross: '18.00' })).record.record_id as string;
    const stock = (await stocked(w, t)).recordId;
    const asset = (await seedAsset(h, w, { rate: '3.00' })).assetId;
    const [used] = await approvedUsage(h, g, t.c1, await shiftOf(h, w), { equipment: [{ assetId: asset, minutes: 60 }] });
    const no = (id: string, values: Values, label: string) =>
      refusedAsk(h, g, w.companyId, t.c1, id, values, 400, 'VALIDATION_ERROR', { label });
    const facts = [{ category: 'materials' }, { dateIncurred: '2026-01-07' }, { description: 'Gate words' }];
    for (const id of [hours, stock, used!.record_id as string, cost.line!]) {
      for (const fact of facts) await no(id, fact, JSON.stringify(fact));
    }
    await no(cost.entry, { category: 'gifts' }, 'unknown category');
    await no(cost.entry, { dateIncurred: dayAt14(1) }, 'tomorrow at UTC+14');
    await no(cost.entry, { description: 'x'.repeat(501) }, '501 characters');
    await no(cost.entry, { description: '' }, 'empty');
    for (const fact of facts) {
      const body = { requestId: randomUUID(), kind: 'void', reason: 'Gate reason', baseSequence: 0, ...fact };
      const res = await ask(g, t.c1, cost.entry, body);
      expect([fact, res.status]).toEqual([fact, 400]);
    }
    // At the limits.
    for (const values of [{ description: 'x'.repeat(500) }, { dateIncurred: dayAt14(0) }]) {
      const { requestId } = await asked(g, t.c1, cost.entry, values);
      expect((await reject(g, t.c1, requestId)).status).toBe(200);
    }

    /** As the API's role, rolled back. */
    const direct = async (recordId: string, values: Record<string, unknown>) =>
      h.pools.app.withClient(async (client) => {
        await client.query('BEGIN');
        try {
          await client.query(`SELECT set_config('app.company_id', $1, true)`, [w.companyId]);
          await p5.requestCorrection(client, { companyId: w.companyId, recordId, kind: 'adjustment', requestedBy: w.ceo.userId, baseSequence: 0, values });
        } finally {
          await client.query('ROLLBACK');
        }
      });
    // The twin proves the role's grant: the refusals below, 42501 among them, are the database's rules.
    await direct(cost.entry, { new_description: 'Gate direct words' });
    const refusedByDatabase = async (id: string, values: Record<string, unknown>) =>
      expect(direct(id, values), `${JSON.stringify(values).slice(0, 60)}`).rejects.toMatchObject({ code: expect.stringMatching(/^(23|P0001|42501)/) });
    for (const id of [hours, stock, used!.record_id as string, cost.line!]) {
      await refusedByDatabase(id, { new_category: 'materials' });
      await refusedByDatabase(id, { new_date_incurred: '2026-01-07' });
      await refusedByDatabase(id, { new_description: 'Gate direct words' });
    }
    await refusedByDatabase(cost.entry, { new_category: 'gifts' });
    await refusedByDatabase(cost.entry, { new_description: 'x'.repeat(501) });
  });
  it.todo('G5-79: a reason-only adjustment of an exported timesheet entry flags and lists nothing (waits for part 5.5)');
});

// ---------------------------------------------------------------------------
// G5-86 and G5-87
// ---------------------------------------------------------------------------

async function billed(amount: string) {
  const { w, t } = await company5(h);
  const made = await approvedCost(h, g, w, t.c1, { amount, billable: true });
  return { w, t, entry: made.entry, line: made.line! };
}
const corrections = async (recordId: string) =>
  (await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM financial.correction_records WHERE record_id = $1', [recordId])).rows[0]!.n;

describe('G5-86 a cost and its charge are corrected apart (D-49)', () => {
  /** Asks and approves on `id`: one correction record more for it, and nothing of `other` moves. */
  async function alone(t: Tokens, id: string, other: string, values: Values, amount: string) {
    const [rows, correctionsBefore, mine] = [await original(h, other), await corrections(other), await corrections(id)];
    const shown = await data(g, t.c1, `/records/${other}`);
    await correctedByRoute(g, t.c1, t.c1, id, values);
    expect((await data(g, t.c1, `/records/${id}`)).currentAmount).toBe(amount);
    expect([await original(h, other), await corrections(other), await corrections(id)]).toEqual([rows, correctionsBefore, mine + 1]);
    const now = await data(g, t.c1, `/records/${other}`);
    expect([now.status, now.currentAmount]).toEqual([shown.status, shown.currentAmount]);
    // Each record's own words for the two amounts are what the two records now hold.
    for (const recordId of [id, other]) {
      const { charge } = await data(g, t.c1, `/records/${recordId}`);
      const held = async (of: string) => (await data(g, t.c1, `/records/${of}`)).currentAmount;
      expect([charge.expenseAmount, charge.chargeAmount]).toEqual([await held(charge.expenseRecordId), await held(charge.lineRecordId)]);
    }
  }

  it('G5-86(a)(b): void and reinstate the cost; the charge above, below, after the cost’s void, and voided alone', async () => {
    const { t, entry, line } = await billed('100.00');
    await alone(t, entry, line, 'void', '0.00');
    await alone(t, entry, line, { amount: '90.00' }, '90.00');
    await alone(t, line, entry, { amount: '150.00' }, '150.00');
    await alone(t, line, entry, { amount: '40.00' }, '40.00');
    await alone(t, entry, line, 'void', '0.00');
    await alone(t, line, entry, { amount: '45.00' }, '45.00');
    await alone(t, line, entry, 'void', '0.00');
  });

  it('G5-86(c): a request waits on the line while the cost is corrected; both wait at once and each is decided', async () => {
    const { t, entry, line } = await billed('100.00');
    const onLine = await asked(g, t.p1, line, { amount: '110.00' });
    const onEntry = await asked(g, t.c1, entry, { amount: '95.00' });
    for (const id of [line, entry]) expect((await data(g, t.c1, `/records/${id}`)).pendingRequestId).not.toBeNull();
    await approvedRequest(g, t.c1, onEntry.requestId);
    await approvedRequest(g, t.c1, onLine.requestId);
    expect((await data(g, t.c1, `/records/${line}`)).currentAmount).toBe('110.00');
  });

  it('G5-86(d): with nothing waiting, the job’s manager asks on the line for the CEO to approve; another finds nothing', async () => {
    const { w, t, entry, line } = await billed('100.00');
    await correctedByRoute(g, t.p1, t.c1, line, { amount: '120.00' });
    await refusedAsk(h, g, w.companyId, t.p2, line, { amount: '1.00' }, 404, 'NOT_FOUND');
    await refusedAsk(h, g, w.companyId, t.p2, entry, 'void', 404, 'NOT_FOUND');
  });
});

describe('G5-87 the warning in the request and the approval', () => {
  const charge = (entry: string, line: string, cost: string, charged: string) => ({
    expenseRecordId: entry, expenseAmount: cost, lineRecordId: line, chargeAmount: charged, chargeDiffers: cost !== charged,
  });
  const after = (cost: string, charged: string) => ({ expenseAmount: cost, chargeAmount: charged, chargeDiffers: cost !== charged });
  const shown = async (token: string, requestId: string) => (await requestDetail(g, token, requestId)).body.data;

  it('G5-87: a pending request shows the amounts as they are and as they would be, and whether a charge stays behind', async () => {
    const { t, entry, line } = await billed('100.00');
    const other = await company5(h);
    const voiding = await asked(g, t.p1, entry, 'void');
    for (const token of [t.c1, t.p1]) {
      const got = await shown(token, voiding.requestId);
      expect([got.record.charge, got.chargeAfter, got.chargeStands]).toEqual([charge(entry, line, '100.00', '100.00'), after('0.00', '100.00'), true]);
    }
    expect((await requestDetail(g, other.t.c1, voiding.requestId)).status).toBe(404);
    const answer = await approvedRequest(g, t.c1, voiding.requestId);
    expect(answer.record.charge).toEqual(charge(entry, line, '0.00', '100.00'));
    expect([answer.chargeAfter, answer.chargeStands]).toEqual([null, true]);

    // A request on the line leaves no charge behind of its own.
    const onLine = await asked(g, t.c1, line, 'void');
    const waiting = await shown(t.c1, onLine.requestId);
    expect([waiting.record.charge, waiting.chargeAfter, waiting.chargeStands]).toEqual([charge(entry, line, '0.00', '100.00'), after('0.00', '0.00'), false]);
    const gone = await approvedRequest(g, t.c1, onLine.requestId);
    expect(gone.record.charge).toEqual(charge(entry, line, '0.00', '0.00'));
    // The request approved earlier: whether a charge stood is as of its approval, the amounts are as they are.
    const earlier = await shown(t.c1, voiding.requestId);
    expect([earlier.chargeStands, earlier.record.charge]).toEqual([true, charge(entry, line, '0.00', '0.00')]);

    // With the line at 0, reinstating the cost leaves nothing behind.
    const back = await asked(g, t.c1, entry, { amount: '100.00' });
    const again = await shown(t.c1, back.requestId);
    expect([again.chargeAfter, again.chargeStands]).toEqual([after('100.00', '0.00'), false]);
    const rejected = await reject(g, t.c1, back.requestId);
    expect([rejected.status, rejected.body.data.status]).toEqual([200, 'rejected']);
    for (const key of ['record', 'chargeAfter', 'chargeStands', 'resultingAmount']) expect([key, key in rejected.body.data]).toEqual([key, false]);
    expect((await shown(t.c1, back.requestId)).chargeStands).toBe(false);
    expect(await status(g, other.t.c1, `/records/${entry}`)).toBe(404);
  });

  it('G5-87: an amount changed with a charge standing says so; a change of text does not; a cost not billable has no charge', async () => {
    const { w, t, entry, line } = await billed('100.00');
    const lowered = await asked(g, t.c1, entry, { amount: '80.00' });
    const got = await shown(t.c1, lowered.requestId);
    expect([got.chargeAfter, got.chargeStands]).toEqual([after('80.00', '100.00'), true]);
    expect((await reject(g, t.c1, lowered.requestId)).status).toBe(200);
    const words = await asked(g, t.c1, entry, { description: 'Gate other words' });
    const text = await shown(t.c1, words.requestId);
    expect([text.chargeAfter, text.chargeStands]).toEqual([after('100.00', '100.00'), false]);
    await approvedRequest(g, t.c1, words.requestId);
    expect((await data(g, t.c1, `/records/${line}`)).charge.chargeDiffers).toBe(false);
    const plain = (await approvedCost(h, g, w, t.c1, { amount: '30.00' })).entry;
    const voided = await asked(g, t.c1, plain, 'void');
    const none = await shown(t.c1, voided.requestId);
    expect([none.record.charge, none.chargeAfter, none.chargeStands]).toEqual([null, null, false]);
    expect((await approvedRequest(g, t.c1, voided.requestId)).record.charge).toBeNull();
  });
});
