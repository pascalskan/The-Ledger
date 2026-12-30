/**
 * Phase 5 gate, part 5.3: the record list's order, pages and filters, and usage approved but never applied (spec 9.4:
 * G5-31, 32; 3.10, 4.8, 6.4, 6.5). Records are seeded by the owner from submissions approved at chosen times.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { seedJob, seedAssignment } from '../../support/phase3/part-2.ts';
import { seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { committed, insertTimesheet, type SeededShift } from '../../support/phase4/seeds.ts';
import { equipmentUsed, mutation, run, usageWorker, EQUIPMENT, USED } from '../../support/phase4a/usage.ts';
import { seedAsset, seedItem, seedMovement } from '../../support/phase4a/seeds.ts';
import { company5, gate5, type Gate5 } from '../../support/phase5/app.ts';
import { corrected, get5, idsOf, listed, pages, read, shiftOf, status } from '../../support/phase5/figures.ts';
import * as p5 from '../../support/phase5/seeds.ts';
import type { World } from '../../support/phase5/world.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;
let g: Gate5;
let uw: TestWorker;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await gate5(h);
  uw = await usageWorker(h);
});
afterAll(async () => {
  await uw?.stop();
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

/** A database time `seconds` ago to the whole second, with these microseconds: text, so that none is lost. */
async function moment(seconds: number, micros = 0): Promise<string> {
  const found = await h.ownerQuery<{ t: string }>(
    `SELECT to_char((date_trunc('second', clock_timestamp()) - make_interval(secs => $1)) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS t`, [seconds]);
  return `${found.rows[0]!.t}.${String(micros).padStart(6, '0')}+00`;
}

interface Who {
  jobId?: string;
  submitterId?: string;
}
/** An expense record approved at `at`, billable ones with their line. */
const cost = (w: World, at: string, who: Who & { billable?: boolean } = {}) =>
  committed(h, async (c) => {
    const by = w.ceo.userId;
    const id = await p5.pendingExpense(c, {
      companyId: w.companyId, jobId: who.jobId ?? w.j1, submitterId: who.submitterId ?? w.worker1.userId, billable: who.billable ?? false,
    });
    await p5.openSubmission(c, w.companyId, id, by);
    await p5.approveSubmission(c, w.companyId, id, by, at);
    const entry = await p5.expenseEntry(c, w.companyId, id);
    const line = who.billable ? await p5.invoiceLine(c, w.companyId, id, entry) : null;
    return { entry, line, submissionId: id };
  });

/** The records of one report approved at `at`, seeded by the owner: stock first, then equipment. */
const usage = (w: World, shift: SeededShift, at: string, lines: { items?: string[]; assets?: string[]; quantity?: string }) =>
  committed(h, async (c) => {
    const by = w.ceo.userId;
    const submissionId = await p5.pendingReport(c, shift, {
      stock: (lines.items ?? []).map((itemId) => ({ itemId, quantity: lines.quantity ?? '2' })),
      equipment: (lines.assets ?? []).map((assetId) => ({ assetId, minutes: 45 })),
    });
    await p5.openSubmission(c, w.companyId, submissionId, by);
    await p5.approveSubmission(c, w.companyId, submissionId, by, at);
    const stock: string[] = [];
    const used: string[] = [];
    for (const [i] of (lines.items ?? []).entries()) {
      stock.push(await p5.inventoryMutation(c, w.companyId, submissionId, { lineNo: i + 1, locationId: w.depot }));
    }
    for (const [i] of (lines.assets ?? []).entries()) used.push(await p5.equipmentUsage(c, w.companyId, submissionId, { lineNo: i + 1 }));
    return { submissionId, stock, used };
  });

/** Every record of the company, in the order of 3.10. */
const ordered = async (w: World, where = 'true') =>
  (await h.ownerQuery<{ record_id: string }>(
    `SELECT record_id FROM financial.records WHERE company_id = $1 AND (${where}) ORDER BY approved_at DESC, record_id DESC`, [w.companyId])).rows.map((r) => r.record_id);

// ---------------------------------------------------------------------------
// G5-31
// ---------------------------------------------------------------------------

describe('G5-31 the record list', () => {
  let w: World;
  let token: string;
  let ids: { j2Cost: string; w2Cost: string; voided: string; adjusted: string };

  beforeAll(async () => {
    const made = await company5(h);
    w = made.w;
    token = made.t.c1;
    const item = await seedItem(h, w, { cost: '1.0000', name: 'Gate listed item' });
    // Three lines of one report share a time; two costs differ by one microsecond.
    await usage(w, await shiftOf(h, w), await moment(3600, 500), { items: [item, item, item] });
    // One reading of the clock, so that a second ticking over cannot put them a second apart.
    const tick = await moment(3600);
    const early = await cost(w, tick.replace('.000000', '.123456'), { billable: true });
    await cost(w, tick.replace('.000000', '.123457'), { billable: true });
    const j2Cost = (await cost(w, await moment(4000), { jobId: w.j2 })).entry;
    const w2Cost = (await cost(w, await moment(5000), { submitterId: w.worker2.userId })).entry;
    const voided = (await cost(w, await moment(6000))).entry;
    const adjusted = (await cost(w, await moment(7000))).entry;
    await corrected(h, w, voided, 'void');
    await corrected(h, w, adjusted, { new_amount: '1.00' });
    await corrected(h, w, early.entry, 'void');
    ids = { j2Cost, w2Cost, voided, adjusted };
  });

  it('G5-31: page by page, two at a time and one at a time, every record once, newest first', async () => {
    const all = await ordered(w);
    expect(all).toHaveLength(11);
    for (const limit of [2, 1, 100]) {
      const got = await pages(g, token, '/records', limit);
      expect([limit, got.flat().map((r: any) => r.recordId)]).toEqual([limit, all]);
      expect(got.slice(0, -1).every((page) => page.length === limit)).toBe(true);
    }
    const rows = await listed(g, token);
    // The rows of equal time and of a microsecond's difference are really there.
    const times = (await h.ownerQuery<{ n: string; m: string }>(
      `SELECT count(*) - count(DISTINCT approved_at) AS n, count(DISTINCT approved_at) - count(DISTINCT date_trunc('milliseconds', approved_at)) AS m
         FROM financial.records WHERE company_id = $1`, [w.companyId])).rows[0]!;
    expect([Number(times.n) >= 2, Number(times.m) >= 1]).toEqual([true, true]);
    expect(rows.map((r) => r.recordId)).toEqual(all);
  });

  it('G5-31: each filter gives its rows and no other', async () => {
    const cases: Array<[string, string]> = [
      [`jobId=${w.j2}`, `job_id = '${w.j2}'`],
      [`workerId=${w.worker2.userId}`, `worker_id = '${w.worker2.userId}'`],
      ['type=inventory_mutation', `record_type = 'inventory_mutation'`],
      ['type=invoice_line_item', `record_type = 'invoice_line_item'`],
      ['status=voided', `status = 'voided'`],
      ['status=adjusted', `status = 'adjusted'`],
      ['status=normalized', `status = 'normalized'`],
      [`type=expense_entry&status=voided&jobId=${w.j1}`, `record_type = 'expense_entry' AND status = 'voided' AND job_id = '${w.j1}'`],
    ];
    for (const [query, where] of cases) {
      const wanted = await ordered(w, where);
      expect([query, wanted.length > 0]).toEqual([query, true]);
      expect([query, (await listed(g, token, `/records?${query}`)).map((r) => r.recordId)]).toEqual([query, wanted]);
    }
    expect(idsOf(await listed(g, token, '/records?chargeDiffers=true'))).toHaveLength(2);
    expect((await listed(g, token, `/records?jobId=${w.j2}`)).map((r) => r.recordId)).toEqual([ids.j2Cost]);
  });

  it('G5-31: a query no one may send is 400, and its twin without it is 200', async () => {
    expect(await status(g, token, '/records')).toBe(200);
    for (const query of ['type=nonsense', 'status=pending', 'limit=0', 'limit=many', 'cursor=abc', 'jobId=not-an-id', 'workerId=x', 'payrollRecordId=x', 'chargeDiffers=maybe']) {
      expect([query, await status(g, token, `/records?${query}`)]).toEqual([query, 400]);
    }
  });

  it('G5-31: as many statements for 50 records of 50 people, jobs and items as for one, of each kind', async () => {
    /** One company with `n` records of one kind, each of its own worker, job and, for stock, item. */
    async function company(kind: 'expense' | 'stock' | 'hours', n: number) {
      const { w: c5, t } = await company5(h);
      for (let i = 0; i < n; i += 1) {
        const userId = (await seedUser(h, { companyId: c5.companyId, role: 'worker' })).userId;
        const jobId = await seedJob(h, c5.companyId, {
          clientId: c5.clientId, siteId: c5.siteId, createdBy: c5.ceo.userId, assignedPmId: c5.pm1.userId, status: 'active', title: `Gate job ${i}`,
        });
        if (kind === 'expense') {
          await cost(c5, await moment(3600, i), { jobId, submitterId: userId });
          continue;
        }
        await seedWorkerProfile(h, c5.companyId, userId, c5.ceo.userId);
        const assignmentId = await seedAssignment(h, c5.companyId, jobId, userId, c5.ceo.userId);
        const shift = await shiftOf(h, c5, { workerId: userId, jobId, assignmentId });
        if (kind === 'stock') {
          const item = await seedItem(h, c5, { cost: '1.0000', name: `Gate counted item ${i}` });
          await usage(c5, shift, await moment(3600, i), { items: [item] });
          continue;
        }
        await committed(h, async (c) => {
          const id = await insertTimesheet(c, c5, shift);
          await p5.openSubmission(c, c5.companyId, id, c5.ceo.userId);
          await p5.approveSubmission(c, c5.companyId, id, c5.ceo.userId);
          await p5.timesheetEntry(c, c5.companyId, id);
        });
      }
      return t;
    }
    const counted = async (token5: string) => {
      const spy = spyOnStatements();
      try {
        const body = await read(g, token5, '/records?limit=100');
        return [body.data.length, spy.statements.length];
      } finally {
        spy.restore();
      }
    };
    for (const kind of ['expense', 'stock', 'hours'] as const) {
      const [one, fifty] = [await company(kind, 1), await company(kind, 50)];
      for (const role of ['c1', 'p1'] as const) {
        const [small, large] = [await counted(one[role]), await counted(fifty[role])];
        expect([kind, role, small[0], large[0]]).toEqual([kind, role, 1, 50]);
        expect([kind, role, large[1]]).toEqual([kind, role, small[1]]);
      }
    }
  });
  it.todo('G5-31: the correction-request list with no `status`, its order and counts (waits for part 5.4)');
});

// ---------------------------------------------------------------------------
// G5-32
// ---------------------------------------------------------------------------

describe('G5-32 usage approved and never applied', () => {
  const PATH = '/attention/unapplied-usage';

  /** A company with a stocked item and an asset, and its own reports of chosen ages. */
  async function stocked() {
    const { w, t } = await company5(h);
    const item = await seedItem(h, w, { cost: '1.0000', name: 'Gate used item' });
    await seedMovement(h, w as never, { itemId: item, locationId: w.depot, quantity: '100' });
    const asset = (await seedAsset(h, w, { rate: '3.00' })).assetId;
    const st = { itemId: item, depot: w.depot };
    /** One approved record of this age; `publish` is what Inventory is then told of it. */
    const stockRecord = async (age: number, publish: 'nothing' | 'honest' | 'unknown item' = 'nothing') => {
      const shift = await shiftOf(h, w);
      const made = await usage(w, shift, await moment(age), { items: [item] });
      const recordId = made.stock[0]!;
      if (publish !== 'nothing') {
        const payload = mutation(w as never, st, '2', {
          mutationId: recordId, submissionId: made.submissionId, ...(publish === 'unknown item' ? { stockItemId: randomUUID() } : {}),
        });
        expect(await run(h, uw, w as never, USED, payload)).toBe(publish === 'honest' ? 'delivered' : 'dead_lettered');
      }
      return recordId;
    };
    const hoursRecord = async (age: number, publish: 'nothing' | 'honest' = 'nothing') => {
      const made = await usage(w, await shiftOf(h, w), await moment(age), { assets: [asset] });
      const recordId = made.used[0]!;
      if (publish === 'honest') {
        const payload = equipmentUsed(w as never, asset, { equipmentRecordId: recordId, submissionId: made.submissionId });
        expect(await run(h, uw, w as never, EQUIPMENT, payload)).toBe('delivered');
      }
      return recordId;
    };
    return { w, t, stockRecord, hoursRecord };
  }
  /** As no command can: what was applied is made to differ from what was approved. */
  async function altered(table: 'stock_movements' | 'asset_usage', set: string, column: string, companyId: string, id: string) {
    await committed(h, async (c) => {
      await c.query(`ALTER TABLE inventory.${table} DISABLE TRIGGER USER`);
      const done = await c.query(`UPDATE inventory.${table} SET ${set} WHERE company_id = $1 AND ${column} = $2`, [companyId, id]);
      expect(done.rowCount).toBe(1);
      await c.query(`ALTER TABLE inventory.${table} ENABLE TRIGGER USER`);
    });
  }

  it('G5-32: exactly the unapplied and the altered, older than 15 minutes, of this company, over every page', async () => {
    const a = await stocked();
    const b = await stocked();
    // By age, two candidates a page: the second page is two applied ones, so it is empty and still goes on.
    await a.stockRecord(1200, 'honest');
    await a.hoursRecord(1300, 'honest');
    await a.stockRecord(1350, 'honest');
    const dead = await a.stockRecord(1400, 'unknown item');
    const changed = await a.stockRecord(1500, 'honest');
    await a.stockRecord(1600, 'honest');
    const changedHours = await a.hoursRecord(1700, 'honest');
    const never = await a.stockRecord(1800);
    const neverHours = await a.hoursRecord(960);
    const young = await a.stockRecord(840);
    await a.stockRecord(0);
    await b.stockRecord(1800);
    await altered('stock_movements', 'quantity = quantity * 2', 'source_mutation_id', a.w.companyId, changed);
    await altered('asset_usage', 'duration_minutes = 1', 'equipment_record_id', a.w.companyId, changedHours);

    const wanted = [neverHours, dead, changed, changedHours, never];
    for (const limit of [2, 1, 100]) {
      const got = await pages(g, a.t.c1, PATH, limit);
      expect([limit, got.flat().map((r: any) => r.recordId)]).toEqual([limit, wanted]);
      expect(got.every((page) => page.length <= limit)).toBe(true);
    }
    const first = await read(g, a.t.c1, `${PATH}?limit=2`);
    expect(first.pagination.hasMore).toBe(true);
    expect((await pages(g, a.t.c1, PATH, 2)).some((page) => page.length === 0)).toBe(true);
    const rows = (await read(g, a.t.c1, PATH)).data;
    expect(rows.map((r: any) => Object.keys(r).sort())).toEqual(rows.map(() => ['approvedAt', 'jobId', 'recordId', 'recordType']));
    expect(rows[0]).toMatchObject({ recordId: neverHours, recordType: 'equipment_usage_record', jobId: a.w.j1 });
    expect(rows.map((r: any) => r.recordId)).not.toContain(young);

    const refused = await get5(g, a.t.p1, PATH);
    expect([refused.status, refused.body.error?.code, refused.body.data]).toEqual([403, 'FORBIDDEN', undefined]);
  });

  it.todo('G5-32: corrections never applied, their own list (G5-45, waits for part 5.4)');
});
