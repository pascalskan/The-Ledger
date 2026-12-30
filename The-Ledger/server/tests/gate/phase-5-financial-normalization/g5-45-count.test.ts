/** Phase 5 gate, part 5.4: stock corrections never applied, and the count through the routes (G5-45, 60; 4.8). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { runUntilIdle } from '../../support/outbox-helpers.ts';
import { endedShift } from '../../support/phase4/seeds.ts';
import { committed, insert, level, sumsHold } from '../../support/phase4a/seeds.ts';
import { company5, deliver5, gate5, type Gate5 } from '../../support/phase5/app.ts';
import { correctedByRoute } from '../../support/phase5/corrections.ts';
import { approvedUsage, data } from '../../support/phase5/figures.ts';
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

const at = (w: World) => level(h, w.companyId, w.items[0], w.depot);
const moved = (companyId: string) =>
  h.ownerQuery<Record<string, any>>(
    `SELECT quantity, source_correction_id FROM inventory.stock_movements WHERE company_id = $1 AND kind = 'correction' ORDER BY recorded_at, movement_id`,
    [companyId],
  ).then((r) => r.rows);
/** A report of five of the first item, approved; its one material record. */
async function used(token: string, w: World, quantity = '5') {
  const shift = await endedShift(h, w);
  const [record] = await approvedUsage(h, g, token, shift, { stock: [{ itemId: w.items[0], quantity }] });
  return record!.record_id as string;
}

describe('G5-60 the count follows corrections', () => {
  it('G5-60: adjust, void, reinstate through the routes: each step moves the level by the signed change and names the correction', async () => {
    const { w, t } = await company5(h);
    const recordId = await used(t.c1, w);
    await deliver5(h, g, w.companyId);
    expect(await at(w)).toBe(5);
    const steps = [[{ quantity: '2' }, '3.000', 8], ['void', '2.000', 10], [{ quantity: '4' }, '-4.000', 6]] as const;
    const made: Array<[string, string]> = [];
    for (const [values, change, expected] of steps) {
      const { answer } = await correctedByRoute(g, t.c1, t.c1, recordId, values as never);
      made.push([change, answer.correction.correctionId]);
      await deliver5(h, g, w.companyId);
      expect([change, await at(w)]).toEqual([change, expected]);
      expect((await moved(w.companyId)).map((m) => [m.quantity, m.source_correction_id])).toEqual(made);
      await sumsHold(h, w.companyId);
    }
  });

  it('G5-60: a correction delivered before its usage gives the same count', async () => {
    const { w, t } = await company5(h);
    const recordId = await used(t.c1, w);
    const usage = await h.ownerQuery<{ event_id: string }>(
      `SELECT event_id FROM intelligence.event_outbox WHERE company_id = $1 AND event_type = 'InventoryMutationCreated'`, [w.companyId]);
    const hold = (when: string) =>
      h.ownerQuery(`UPDATE intelligence.event_outbox SET next_attempt_at = ${when} WHERE event_id = $1`, [usage.rows[0]!.event_id]);
    await hold("now() + interval '1 hour'");
    await correctedByRoute(g, t.c1, t.c1, recordId, { quantity: '2' } as never);
    const others = await h.ownerQuery<{ event_id: string }>(
      `SELECT event_id FROM intelligence.event_outbox WHERE company_id = $1 AND status <> 'delivered' AND event_id <> $2`, [w.companyId, usage.rows[0]!.event_id]);
    await runUntilIdle([g.worker], h, others.rows.map((r) => r.event_id), 60);
    expect(await at(w)).toBe(13);
    await sumsHold(h, w.companyId);
    await hold('now()');
    await deliver5(h, g, w.companyId);
    expect(await at(w)).toBe(8);
    await sumsHold(h, w.companyId);
  });
});

/** An approved correction written by the owner, decided `age` ago; its id. */
async function aged(w: World, recordId: string, values: Record<string, unknown>, sequence: number, age = '1 hour'): Promise<string> {
  return committed(h, async (c) => {
    const requestId = await p5.requestCorrection(c, {
      companyId: w.companyId, recordId, kind: 'adjustment', requestedBy: w.ceo.userId, baseSequence: sequence,
      values,
    });
    await c.query(
      `UPDATE financial.correction_requests SET status = 'approved', decided_by = $3, decided_at = clock_timestamp() - $4::interval
        WHERE company_id = $1 AND request_id = $2`,
      [w.companyId, requestId, w.ceo.userId, age],
    );
    const id = await p5.correctionRecord(c, w.companyId, requestId);
    await p5.setRecordStatus(c, w.companyId, recordId, 'adjusted');
    return id;
  });
}

describe('G5-45 stock corrections never applied', () => {
  it('G5-45: the dead-lettered, the altered and a movement planted on a cost-only one are listed, and nothing else', async () => {
    const { w, t } = await company5(h);
    const b = await company5(h);
    const [twice, dead, altered, costOnly, planted, young] = [
      await used(t.c1, w), await used(t.c1, w, '1'), await used(t.c1, w, '1'), await used(t.c1, w, '1'), await used(t.c1, w, '1'),
      await used(t.c1, w, '1'),
    ];
    const theirs = await used(b.t.c1, b.w, '1');
    const movement = async (recordId: string, correctionId: string, quantity: string) => {
      const of = await h.ownerQuery<Record<string, any>>(
        `SELECT m.stock_item_id, m.location_id, r.job_id, r.worker_id, r.submission_id FROM financial.inventory_mutations m
           JOIN financial.records r USING (company_id, record_id) WHERE m.record_id = $1`, [recordId]);
      await committed(h, (c) => insert(c, 'inventory.stock_movements', {
        company_id: w.companyId, movement_id: randomUUID(), kind: 'correction', quantity, source_correction_id: correctionId, ...of.rows[0],
      }));
    };
    // 5 → 4 → 2: the second change is +2, from the first correction's 4, not from the 5 the record was approved at.
    await movement(twice, await aged(w, twice, { new_quantity: '4' }, 0), '1');
    await movement(twice, await aged(w, twice, { new_quantity: '2' }, 1), '2');
    const lost = await aged(w, dead, { new_quantity: '2' }, 0);
    const wrong = await aged(w, altered, { new_quantity: '2' }, 0);
    await movement(altered, wrong, '-2');
    await aged(w, costOnly, { new_unit_value: '3.0000' }, 0);
    const extra = await aged(w, planted, { new_unit_value: '3.0000' }, 0);
    await movement(planted, extra, '1');
    await aged(w, young, { new_quantity: '2' }, 0, '1 minute');
    await aged(b.w, theirs, { new_quantity: '2' }, 0);
    const listed = await data(g, t.c1, '/attention/unapplied-corrections?limit=100');
    expect(listed.map((row: { correctionId: string }) => row.correctionId).sort()).toEqual([lost, wrong, extra].sort());
  });
});
