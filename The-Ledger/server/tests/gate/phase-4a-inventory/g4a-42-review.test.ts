/**
 * G4a-42 to 50, 84, 87 and 96: the Review Centre with Inventory's own catalogue and pricing. Spec:
 * docs/backend/phases/PHASE-4a-inventory-asset.md 3.11, 4.5, 4.6 and 9.4. Job G3.
 *
 * Red under (9.6): an inactive item refused by the port (42); a price taken at the visit (48); only the first refused
 * override named (47); the job-site exception of D-45 dropped, or D-45 asked of the automatic choice (96); the sender
 * passed as `workerId` for a re-entry (87); step 3 of 4.5 skipped for an archived worker (84).
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExecutionContext, toCompanyId, type UnitOfWork } from '../../../platform/testing/index.ts';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { readBoundaryInputs } from '../../support/boundary-scanner.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { loadOperational, providesArchivedWork, requiresCeoReentry, seedWorkerProfile, seedWorkerRate } from '../../support/phase3/part-1.ts';
import { seedAssignment } from '../../support/phase3/part-2.ts';
import { msIso, seedShift, shifted } from '../../support/phase3/shifts.ts';
import { post as reviewPost, realModules, report, sent, still, tokenFor, type Body } from '../../support/phase4/intake.ts';
import { noCatalogue } from '../../support/phase4/catalogue.ts';
import { approve, approveFresh, open, reject, reviewTokenOf, sentReport, unmoved } from '../../support/phase4/review.ts';
import { identityApp } from '../../support/phase2/identity-app.ts';
import { loadReview, testFileStorage } from '../../support/phase4/seams.ts';
import { scene, stocked, archiveSite, setSitePm, type Scene, type Stocked } from '../../support/phase4a/app.ts';
import { seedItem, seedLocation, seedMovement, still as inventoryStill } from '../../support/phase4a/seeds.ts';
import { assign, priceUsage, seedAsset, usageBench, type UsageBench } from '../../support/phase4a/review.ts';
import { seedUser, type SeededUser } from '../../support/users.ts';

let h: Harness;
let b: UsageBench;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  b = await usageBench(h);
});
afterAll(async () => {
  b?.close();
  await h?.close();
});

/** A company of 9.1 with its stock: W1 on J1 with a van; a site store on S1, S2 and S3. */
interface World {
  readonly s: Scene;
  readonly st: Stocked;
  readonly assignment: string;
}
async function world(): Promise<World> {
  const s = await scene(h);
  const st = await stocked(b.gate, s);
  const assignment = await hand(s, s.worker1);
  return { s, st, assignment };
}
/** A worker with a profile and a rate, assigned to J1 long ago. */
async function hand(s: Scene, user: SeededUser): Promise<string> {
  await seedWorkerProfile(h, s.companyId, user.userId, s.ceo.userId);
  await seedWorkerRate(h, s.companyId, user.userId, s.ceo.userId);
  return seedAssignment(h, s.companyId, s.j1, user.userId, s.ceo.userId, { assignedAt: shifted(await msIso(h, 0), -30 * 86400) });
}
/** A finished shift of yesterday, an hour long. */
async function shiftOfW1(w: World): Promise<string> {
  const startedAt = await msIso(h, -86400);
  return seedShift(h, {
    companyId: w.s.companyId, jobId: w.s.j1, workerId: w.s.worker1.userId, assignmentId: w.assignment, startedAt, endedAt: shifted(startedAt, 3600),
  });
}
const stockLine = (stockItemId: string, quantity = '1') => ({ stockItemId, quantity });
const equipmentLine = (assetId: string) => ({ assetId, durationMinutes: 30 });
const reportOf = async (w: World, more: Body) => sentReport(b, w.s.w1, await shiftOfW1(w), more);
const detail = async (token: string, id: string) => sent(await open(b, token, 'reports', id), 200);
const flagsOf = (data: any): Record<string, number[]> =>
  Object.fromEntries(data.flags.filter((f: any) => f.lines !== undefined).map((f: any) => [f.code, f.lines.map((l: any) => l.lineNo)]));
const suggested = (data: any) => data.stockLines.map((l: any) => l.suggestedLocation?.locationId ?? null);
const rowStatus = async (id: string) =>
  (await h.ownerQuery<{ status: string }>('SELECT status FROM review.submissions WHERE submission_id = $1', [id])).rows[0]!.status;
/** Nothing of the review, of the inventory, of the audit or of the events moved. */
const nothing = (w: World, work: () => Promise<unknown>) => unmoved(h, b, w.s.companyId, () => inventoryStill(h, w.s.companyId, work));
/** Opens first (which writes), then asserts that the refused approval wrote nothing. */
async function refusedApproval(w: World, token: string, id: string, body: Body, code: string, lineNos: number[]): Promise<void> {
  const reviewToken = await reviewTokenOf(b, token, 'reports', id);
  await nothing(w, async () => refusedLines(await approve(b, token, 'reports', id, { reviewToken, ...body }), code, lineNos));
}
/** A refusal of the approval with these lines. */
function refusedLines(res: any, code: string, lineNos: number[], label = ''): void {
  expect([label, res.status, res.body?.error?.code, res.body?.error?.details?.lineNos]).toEqual([label, 422, code, lineNos]);
}
const applied = (data: any) => data.applied.stockLines.map((l: any) => [l.lineNo, l.locationId]);

describe('G4a-42, 43 what a report may name', () => {
  it('G4a-42: a discontinued item, a retired asset and one in maintenance are taken with their flags; an unknown id and another company\'s are refused', async () => {
    const w = await world();
    const gone = await seedItem(h, w.s);
    await h.ownerQuery(
      `UPDATE inventory.stock_items SET status = 'discontinued', discontinued_at = now(), discontinued_by = $3, updated_at = now() WHERE company_id = $1 AND stock_item_id = $2`,
      [w.s.companyId, gone, w.s.ceo.userId],
    );
    const retired = await seedAsset(h, w.s, { status: 'retired' });
    const repairing = await seedAsset(h, w.s, { status: 'maintenance' });
    const other = await world();
    const theirAsset = await seedAsset(h, other.s);
    const shiftId = await shiftOfW1(w);
    await nothing(w, async () => {
      for (const [label, more] of [
        ['an unknown item', { stockLines: [stockLine(randomUUID())] }], ['another\'s item', { stockLines: [stockLine(other.st.itemId)] }],
        ['an unknown asset', { equipmentLines: [equipmentLine(randomUUID())] }], ['another\'s asset', { equipmentLines: [equipmentLine(theirAsset)] }],
      ] as const) {
        const res = await reviewPost(b.gate, w.s.w1, '/me/reports', report(shiftId, more));
        expect([label, res.status, res.body?.error?.code]).toEqual([label, 422, 'USAGE_NOT_AVAILABLE']);
      }
    });
    const id = await reportOf(w, { stockLines: [stockLine(gone)], equipmentLines: [equipmentLine(retired), equipmentLine(repairing)] });
    const flags = flagsOf(await detail(w.s.c1, id));
    expect([flags.item_discontinued, flags.asset_retired, flags.asset_in_maintenance]).toEqual([[1], [1], [2]]);
  });

  it('G4a-43: a report line with a random item or asset id is refused by its key, even for the owner', async () => {
    const w = await world();
    const asset = await seedAsset(h, w.s);
    const id = await reportOf(w, { stockLines: [stockLine(w.st.itemId)], equipmentLines: [equipmentLine(asset)] });
    for (const [table, column, value, constraint] of [
      ['report_stock_lines', 'stock_item_id', `, 1, 'box'`, 'report_stock_lines_stock_item_id_fkey'],
      ['report_equipment_lines', 'asset_id', `, 5`, 'report_equipment_lines_asset_id_fkey'],
    ] as const) {
      const columns = table === 'report_stock_lines' ? 'quantity, unit' : 'duration_minutes';
      const outcome = await h.ownerTransaction(async (c) => {
        try {
          // The insert rule of 0038 refuses a later line first: lifted in this transaction, which is rolled back.
          await c.query(`ALTER TABLE review.${table} DISABLE TRIGGER ${table}_insert_rule`);
          await c.query(
            `INSERT INTO review.${table} (company_id, submission_id, line_no, ${column}, ${columns}) VALUES ($1, $2, 2, $3${value})`,
            [w.s.companyId, id, randomUUID()],
          );
          return 'stored';
        } catch (error) {
          const failed = error as { code?: string; constraint?: string };
          return [failed.code, failed.constraint];
        }
      });
      expect([table, outcome]).toEqual([table, ['23503', constraint]]);
    }
  });
});

describe('G4a-44 the flags of an asset', () => {
  it('G4a-44: assigned to the job, the worker or the site, or during the shift, is no flag; ended before, or elsewhere only then, or never, is not assigned; elsewhere now says so', async () => {
    const w = await world();
    const made = async () => seedAsset(h, w.s);
    const DAY = 86_400;
    const [onJob, onWorker, onSite, endedBefore, endedDuring, elsewhereNow, elsewhereThen, never] = [
      await made(), await made(), await made(), await made(), await made(), await made(), await made(), await made(),
    ];
    await assign(h, w.s, onJob, { job: w.s.j1 });
    await assign(h, w.s, onWorker, { worker: w.s.worker1.userId });
    await assign(h, w.s, onSite, { site: w.s.s1 });
    // The shift ran from one day ago for an hour.
    await assign(h, w.s, endedBefore, { job: w.s.j1 }, 10 * DAY, 2 * DAY);
    await assign(h, w.s, endedDuring, { job: w.s.j1 }, 10 * DAY, DAY - 1800);
    await assign(h, w.s, elsewhereNow, { job: w.s.j2 });
    await assign(h, w.s, elsewhereThen, { job: w.s.j2 }, 10 * DAY, DAY - 1800);
    const all = [onJob, onWorker, onSite, endedBefore, endedDuring, elsewhereNow, elsewhereThen, never];
    const id = await reportOf(w, { equipmentLines: all.map(equipmentLine) });
    const flags = flagsOf(await detail(w.s.c1, id));
    expect([flags.asset_not_assigned, flags.asset_elsewhere]).toEqual([[4, 7, 8], [6]]);
  });
});

describe('G4a-45 the suggested location', () => {
  it('G4a-45: the job\'s site store with stock, else the worker\'s van with stock, else the default depot; a closed or empty place is passed over', async () => {
    const w = await world();
    const suggest = async (itemId: string) => suggested(await detail(w.s.c1, await reportOf(w, { stockLines: [stockLine(itemId)] })))[0];
    const stockedAt = async (...places: string[]) => {
      const item = await seedItem(h, w.s);
      for (const locationId of places) await seedMovement(h, w.s, { itemId: item, locationId, quantity: '5' });
      return item;
    };
    expect(await suggest(await stockedAt(w.st.store1, w.st.van, w.st.depot))).toBe(w.st.store1);
    expect(await suggest(await stockedAt(w.st.van, w.st.store2, w.st.depot))).toBe(w.st.van);
    // A store with nothing left, and a van with nothing left.
    const emptied = await stockedAt(w.st.store1, w.st.depot);
    await seedMovement(h, w.s, { itemId: emptied, locationId: w.st.store1, quantity: '-5' });
    expect(await suggest(emptied)).toBe(w.st.depot);
    const drained = await stockedAt(w.st.van);
    await seedMovement(h, w.s, { itemId: drained, locationId: w.st.van, quantity: '-5' });
    expect(await suggest(drained)).toBe(w.st.depot);
    // Nothing anywhere: the depot, whatever its level.
    expect(await suggest(await stockedAt())).toBe(w.st.depot);
    // An inactive store is passed over.
    const inactive = await stockedAt(w.st.store1, w.st.van);
    await h.ownerQuery(`UPDATE inventory.stock_locations SET status = 'inactive', updated_at = now() WHERE location_id = $1`, [w.st.store1]);
    expect(await suggest(inactive)).toBe(w.st.van);
  });

  it('G4a-45: a store on an archived site is passed over', async () => {
    const w = await world();
    const item = await seedItem(h, w.s);
    for (const locationId of [w.st.store1, w.st.van]) await seedMovement(h, w.s, { itemId: item, locationId, quantity: '5' });
    const id = await reportOf(w, { stockLines: [stockLine(item)] });
    expect(suggested(await detail(w.s.c1, id))).toEqual([w.st.store1]);
    await archiveSite(h, w.s, w.s.s1);
    expect(suggested(await detail(w.s.c1, id))).toEqual([w.st.van]);
  });
});

describe('G4a-46, 48 the price at approval', () => {
  it('G4a-46: a cost and levels changed after the opening approve with the new cost; an item discontinued after it is CONTENT_CHANGED with the old token', async () => {
    const w = await world();
    const id = await reportOf(w, { stockLines: [stockLine(w.st.itemId)] });
    const token = await reviewTokenOf(b, w.s.c1, 'reports', id);
    await h.ownerQuery(
      `INSERT INTO inventory.stock_item_costs (company_id, cost_id, stock_item_id, unit_cost, currency, set_by) VALUES ($1, $2, $3, '9.1700', 'GBP', $4)`,
      [w.s.companyId, randomUUID(), w.st.itemId, w.s.ceo.userId],
    );
    // The automatic choice moves from the depot to the job's own store: the token holds neither.
    await seedMovement(h, w.s, { itemId: w.st.itemId, locationId: w.st.store1, quantity: '3' });
    const data = sent(await approve(b, w.s.c1, 'reports', id, { reviewToken: token }), 200);
    expect(data.applied.stockLines.map((l: any) => [l.unitCost, l.locationId])).toEqual([['9.1700', w.st.store1]]);

    const second = await reportOf(w, { stockLines: [stockLine(w.st.itemId)] });
    const old = await reviewTokenOf(b, w.s.c1, 'reports', second);
    await h.ownerQuery(
      `UPDATE inventory.stock_items SET status = 'discontinued', discontinued_at = now(), discontinued_by = $3, updated_at = now() WHERE company_id = $1 AND stock_item_id = $2`,
      [w.s.companyId, w.st.itemId, w.s.ceo.userId],
    );
    await nothing(w, async () => {
      const res = await approve(b, w.s.c1, 'reports', second, { reviewToken: old });
      expect([res.status, res.body?.error?.code]).toEqual([409, 'CONTENT_CHANGED']);
    });
    sent(await approveFresh(b, w.s.c1, 'reports', second), 200);
  });

  it('G4a-47: four refused overrides name all four lines and leave the report pending; with good ones the answer carries what was used', async () => {
    const w = await world();
    const other = await world();
    const inactive = await seedLocation(h, w.s, 'depot', { status: 'inactive', name: 'Gate closed depot' });
    const spare = await seedLocation(h, w.s, 'depot', { name: 'Gate spare depot' });
    await archiveSite(h, w.s, w.s.s3);
    const id = await reportOf(w, { stockLines: [1, 2, 3, 4].map(() => stockLine(w.st.itemId)) });
    const named = (ids: string[]) => ({ stockLocations: ids.map((locationId, i) => ({ lineNo: i + 1, locationId })) });
    await refusedApproval(w, w.s.c1, id, named([inactive, other.st.depot, randomUUID(), w.st.store3]), 'LOCATION_NOT_AVAILABLE', [1, 2, 3, 4]);
    expect(await rowStatus(id)).toBe('pending_review');
    const good = [w.st.depot, w.st.van, w.st.store2, spare];
    const data = sent(await approveFresh(b, w.s.c1, 'reports', id, named(good)), 200);
    expect(applied(data)).toEqual(good.map((locationId, i) => [i + 1, locationId]));
    expect(data.applied.stockLines.map((l: any) => [l.locationName, l.unitCost, l.currency])).toEqual([
      ['Gate depot', '2.5000', 'GBP'], ['Gate van', '2.5000', 'GBP'], ['Gate store', '2.5000', 'GBP'], ['Gate spare depot', '2.5000', 'GBP'],
    ]);
  });

  it('G4a-48: `priceUsage` is refused to a worker, the system and a subscriber; the price is that of the approval; a retired asset is priced', async () => {
    const w = await world();
    const price = await priceUsage();
    const asset = await seedAsset(h, w.s, { status: 'retired', costRate: '4.00' });
    const query = {
      jobId: w.s.j1, workerId: w.s.worker1.userId, stock: [{ lineNo: 1, stockItemId: w.st.itemId }], assets: [{ lineNo: 1, assetId: asset }],
    };
    const { deps } = b.ports();
    const person = (role: 'ceo' | 'pm' | 'worker', userId: string) => h.userContext({ role, companyId: w.s.companyId, userId });
    const companyId = toCompanyId(w.s.companyId);
    const caused = { eventId: randomUUID(), humanActorId: w.s.ceo.userId };
    const refused: Array<[string, ReturnType<typeof person>]> = [
      ['a worker', person('worker', w.s.worker1.userId)],
      ['the system', createExecutionContext({ companyId, actor: { kind: 'system', component: 'gate' } })],
      ['a subscriber', createExecutionContext({ companyId, actor: { kind: 'system', component: 'gate' }, causation: caused })],
    ];
    // Refused by `priceUsage` itself: no cost or rate is read, so it is not a database refusal of a later statement.
    await nothing(w, async () => {
      for (const [label, context] of refused) {
        const sql = await statements(() => expect(deps.runInTransaction(context, (uow) => price(uow, query)), label).rejects.toThrow());
        expect([label, sql.filter((text) => /stock_item_costs|asset_rates/.test(text))]).toEqual([label, []]);
      }
    });
    const before = await deps.runInTransaction(person('ceo', w.s.ceo.userId), (uow) => price(uow, query));
    expect(before.stock.map((l) => [l.locationId, l.unitCost, l.unit])).toEqual([[w.st.depot, '2.5000', 'bottle']]);
    expect(before.assets.map((l) => [l.costModel, l.costRate])).toEqual([['per_hour', '4.00']]);

    // A price set after the visit is the one an approval takes.
    const id = await reportOf(w, { stockLines: [stockLine(w.st.itemId)] });
    await h.ownerQuery(
      `INSERT INTO inventory.stock_item_costs (company_id, cost_id, stock_item_id, unit_cost, currency, set_by) VALUES ($1, $2, $3, '7391.1700', 'GBP', $4)`,
      [w.s.companyId, randomUUID(), w.st.itemId, w.s.ceo.userId],
    );
    const data = sent(await approveFresh(b, w.s.p1, 'reports', id), 200);
    expect(data.applied.stockLines.map((l: any) => l.unitCost)).toEqual(['7391.1700']);
  });

  it('G4a-48: only Financial Normalization imports `priceUsage`', () => {
    const synthetic = (path: string, text: string) => ({ path, text });
    const takes = "import { priceUsage } from '../inventory/index.ts';";
    expect(importersOfPricing([
      synthetic('server/modules/review_centre/a.ts', takes),
      synthetic('server/modules/operational/b.ts', "export { priceUsage as p } from '../inventory/index.ts';"),
      synthetic('server/modules/identity/c.ts', "import * as inventory from '../inventory/index.ts';"),
      synthetic('server/modules/financial_normalization/d.ts', takes),
      synthetic('server/modules/tenant/e.ts', "import { createInventoryModule } from '../inventory/index.ts';"),
    ])).toEqual(['server/modules/review_centre/a.ts', 'server/modules/operational/b.ts', 'server/modules/identity/c.ts']);
    expect(importersOfPricing(readBoundaryInputs().sources)).toEqual([]);
  });
});

/** Product files outside Inventory and Financial Normalization that can reach `priceUsage`. */
function importersOfPricing(sources: ReadonlyArray<{ path: string; text: string }>): string[] {
  return sources
    .filter((f) => f.path.startsWith('server/modules/') && !/\.test\.ts$/.test(f.path))
    .filter((f) => !/^server\/modules\/(inventory|financial_normalization)\//.test(f.path))
    .filter((f) => ts.createSourceFile(f.path, f.text, ts.ScriptTarget.Latest, true).statements.some((node) => {
      if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return false;
      const from = node.moduleSpecifier;
      if (from === undefined || !ts.isStringLiteral(from) || !/inventory/.test(from.text)) return false;
      const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      if (bindings === undefined) return ts.isExportDeclaration(node);
      if (!ts.isNamedImports(bindings) && !ts.isNamedExports(bindings)) return true;
      return bindings.elements.some((e) => (e.propertyName ?? e.name).text === 'priceUsage');
    }))
    .map((f) => f.path);
}

describe('G4a-49 wiring', () => {
  it('G4a-49: the Review Centre with no inventory does not start, naming the port; with it, it does', async () => {
    const operational = (await loadOperational()).operationalModule;
    const review = (await loadReview()).createReviewCentreModule;
    const modules = (inventory: boolean) => [
      createIdentityModule({
        requireArchivedWork: providesArchivedWork(operational as never), provideCeoReentry: requiresCeoReentry(operational as never),
        requireArchivedEquipment: inventory,
      }),
      tenantModule,
      operational,
      review({ requireApprovalEffects: false }),
      ...(inventory ? [createInventoryModule()] : []),
    ];
    const root = mkdtempSync(join(tmpdir(), 'ledger-gate-wiring-'));
    const start = (inventory: boolean) => identityApp(h, { fileStorage: testFileStorage(root), modules: () => modules(inventory) });
    await expect(start(false)).rejects.toThrow('review_centre.usageCatalogue');
    await expect(start(true)).resolves.toBeDefined();
    rmSync(root, { recursive: true, force: true });
  });
});

/** The statements the database got while `work` ran. */
async function statements(work: () => Promise<unknown>): Promise<string[]> {
  const { default: driver } = await import('pg');
  const prototype = driver.Client.prototype as unknown as { query: (...a: unknown[]) => unknown };
  const real = prototype.query;
  const texts: string[] = [];
  prototype.query = function (this: unknown, ...args: unknown[]) {
    texts.push(typeof args[0] === 'string' ? args[0] : String((args[0] as { text?: unknown } | null)?.text ?? ''));
    return real.apply(this, args);
  };
  try {
    await work();
  } finally {
    prototype.query = real;
  }
  return texts;
}
/** Reads of the port's own tables; the outbox worker and the transaction's own statements are not counted. */
const portReads = (sql: string[]) => sql.filter((text) => /"?(inventory|operational)"?\./.test(text));

describe('G4a-50 the port by set', () => {
  it('G4a-50: each method takes as many statements for 50 lines as for one, and answers no money', async () => {
    const w = await world();
    const items: string[] = [];
    const assets: string[] = [];
    for (let i = 0; i < 50; i += 1) {
      items.push(await seedItem(h, w.s, { cost: '7391.1700' }));
      assets.push(await seedAsset(h, w.s, { costRate: '7391.17' }));
    }
    const { deps, catalogue } = b.ports();
    const context = h.userContext({ role: 'pm', companyId: w.s.companyId, userId: w.s.pm1.userId });
    const now = await msIso(h, 0);
    const methods: Array<[string, (n: number) => (uow: UnitOfWork) => Promise<unknown>]> = [
      ['resolveStock', (n) => (uow) => catalogue.resolveStock(uow, items.slice(0, n))],
      ['resolveAssets', (n) => (uow) => catalogue.resolveAssets(uow, assets.slice(0, n))],
      ['describeUsage', (n) => (uow) => catalogue.describeUsage(uow, {
        jobId: w.s.j1, workerId: w.s.worker1.userId, from: new Date(shifted(now, -3600)), to: new Date(now), stockItemIds: items.slice(0, n), assetIds: assets.slice(0, n),
      })],
      ['suggestStockLocations', (n) => (uow) => catalogue.suggestStockLocations(uow, { jobId: w.s.j1, workerId: w.s.worker1.userId, stockItemIds: items.slice(0, n) })],
      ['judgeNamedLocations', (n) => (uow) => catalogue.judgeNamedLocations(uow, {
        jobId: w.s.j1, actor: { userId: w.s.pm1.userId, role: 'pm' },
        lines: Array.from({ length: n }, (_, i) => ({ lineNo: i + 1, locationId: i % 2 === 0 ? w.st.store2 : w.st.depot })),
      })],
    ];
    for (const [name, call] of methods) {
      const took: number[] = [];
      let answer: unknown;
      for (const n of [2, 50]) took.push(portReads(await statements(async () => (answer = await deps.runInTransaction(context, call(n))))).length);
      // One read for each kind of thing asked about (items, assets, assignments, locations, levels, sites): never one per line.
      expect([name, took[0]! > 0, took[0]! <= 4, took[1]]).toEqual([name, true, true, took[0]]);
      expect(JSON.stringify(answer ?? null), name).not.toMatch(/7391\.17|2\.5000|unitCost|costRate|cost_rate|unit_cost|currency/);
    }
  });
});

describe('G4a-84 a departed worker\'s van', () => {
  it('G4a-84: approved from W1\'s van while it is still theirs, from the default depot once it is W2\'s', async () => {
    const w = await world();
    const item = await seedItem(h, w.s);
    await seedMovement(h, w.s, { itemId: item, locationId: w.st.van, quantity: '5' });
    await h.ownerQuery(`UPDATE inventory.stock_locations SET status = 'inactive', updated_at = now() WHERE location_id = $1`, [w.st.store1]);
    const [first, second] = [await reportOf(w, { stockLines: [stockLine(item)] }), await reportOf(w, { stockLines: [stockLine(item)] })];
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [w.s.worker1.userId]);
    expect(applied(sent(await approveFresh(b, w.s.c1, 'reports', first), 200))).toEqual([[1, w.st.van]]);
    await h.ownerQuery('UPDATE inventory.stock_locations SET holder_worker_id = $2, updated_at = now() WHERE location_id = $1', [w.st.van, w.s.worker2.userId]);
    expect(applied(sent(await approveFresh(b, w.s.c1, 'reports', second), 200))).toEqual([[1, w.st.depot]]);
  });
});

describe('G4a-87 a report entered again is the author\'s use', () => {
  it('G4a-87: W1\'s asset is not flagged unassigned and W1\'s van is suggested and applied, when P1 enters it again', async () => {
    const w = await world();
    const item = await seedItem(h, w.s);
    await seedMovement(h, w.s, { itemId: item, locationId: w.st.van, quantity: '5' });
    const asset = await seedAsset(h, w.s);
    await assign(h, w.s, asset, { worker: w.s.worker1.userId });
    const shiftId = await shiftOfW1(w);
    const lines = { stockLines: [stockLine(item)], equipmentLines: [equipmentLine(asset)] };
    const written = await sentReport(b, w.s.w1, shiftId, lines);
    sent(await reject(b, w.s.c1, 'reports', written), 200);
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [w.s.worker1.userId]);
    const again = report(shiftId, { ...lines, rejectedSubmissionRef: written });
    sent(await reviewPost(b.gate, w.s.p1, '/me/reports', again));
    const id = again.submissionId as string;
    const data = await detail(w.s.c1, id);
    const flags = flagsOf(data);
    expect([flags.asset_not_assigned, flags.asset_elsewhere]).toEqual([undefined, undefined]);
    expect(suggested(data)).toEqual([w.st.van]);
    const done = sent(await approveFresh(b, w.s.c1, 'reports', id), 200);
    expect(applied(done)).toEqual([[1, w.st.van]]);
    expect(b.priced.get(id)!.stock[0]!.locationId).toBe(w.st.van);
  });
});

describe('G4a-96 D-45 at approval', () => {
  const named = (ids: string[]) => ({ stockLocations: ids.map((locationId, i) => ({ lineNo: i + 1, locationId })) });
  const three = (w: World) => reportOf(w, { stockLines: [1, 2, 3].map(() => stockLine(w.st.itemId)) });

  it('G4a-96: a PM may not name another PM\'s store, or one with no manager, but may name the job\'s own; nothing is written', async () => {
    const w = await world();
    const other = await world();
    const id = await three(w);
    await refusedApproval(w, w.s.p1, id, named([w.st.store2, w.st.store2, w.st.store1]), 'LOCATION_NOT_ALLOWED', [1, 2]);
    await refusedApproval(w, w.s.p1, id, named([w.st.store3, w.st.store3, w.st.store1]), 'LOCATION_NOT_ALLOWED', [1, 2]);
    await refusedApproval(w, w.s.p1, id, named([randomUUID(), other.st.depot, w.st.depot]), 'LOCATION_NOT_AVAILABLE', [1, 2]);
    expect(await rowStatus(id)).toBe('pending_review');
    // The job's own site store stays P1's to name, though the site is now P2's.
    await setSitePm(h, w.s, w.s.s1, w.s.pm2.userId);
    const data = sent(await approveFresh(b, w.s.p1, 'reports', id, named([w.st.store1, w.st.depot, w.st.van])), 200);
    expect(applied(data)).toEqual([[1, w.st.store1], [2, w.st.depot], [3, w.st.van]]);
  });

  it('G4a-96: what is picked automatically is never refused, and the CEO may name any store', async () => {
    const w = await world();
    // W1's job's site is now P2's, and the automatic choice is its store.
    await seedMovement(h, w.s, { itemId: w.st.itemId, locationId: w.st.store1, quantity: '5' });
    await setSitePm(h, w.s, w.s.s1, w.s.pm2.userId);
    const id = await three(w);
    const data = sent(await approveFresh(b, w.s.p1, 'reports', id), 200);
    expect(applied(data)).toEqual([[1, w.st.store1], [2, w.st.store1], [3, w.st.store1]]);
    const byCeo = await three(w);
    const done = sent(await approveFresh(b, w.s.c1, 'reports', byCeo, named([w.st.store2, w.st.store2, w.st.store2])), 200);
    expect(applied(done)).toEqual([[1, w.st.store2], [2, w.st.store2], [3, w.st.store2]]);
  });

  it('G4a-96: `judgeNamedLocations` asked directly answers null for a CEO and for a location that is not the company\'s', async () => {
    const w = await world();
    const other = await world();
    const { deps, catalogue } = b.ports();
    const judge = async (role: 'ceo' | 'pm', userId: string, locationId: string) =>
      deps.runInTransaction(h.userContext({ role, companyId: w.s.companyId, userId }), (uow) =>
        catalogue.judgeNamedLocations(uow, { jobId: w.s.j1, actor: { userId, role }, lines: [{ lineNo: 1, locationId }] }));
    expect(await judge('ceo', w.s.ceo.userId, w.st.store2)).toBeNull();
    expect(await judge('pm', w.s.pm1.userId, other.st.depot)).toBeNull();
    // The twin: a PM naming another PM's store is answered with the line.
    expect(await judge('pm', w.s.pm1.userId, w.st.store2)).toEqual({ code: 'LOCATION_NOT_ALLOWED', lineNos: [1] });
  });
});

describe('G4a-79, 83 what a report sees of a person who was archived (the 4a.3 clauses)', () => {
  const setStatus = (userId: string, status: 'deactivated' | 'invited') =>
    h.ownerQuery(
      `UPDATE identity.users SET status = $2, deactivated_at = CASE WHEN $2 = 'deactivated' THEN now() END WHERE user_id = $1`,
      [userId, status],
    );

  it('G4a-79: their van is still suggested, while archived and while invited again', async () => {
    const w = await world();
    const item = await seedItem(h, w.s);
    await seedMovement(h, w.s, { itemId: item, locationId: w.st.van, quantity: '5' });
    const id = await reportOf(w, { stockLines: [stockLine(item)] });
    for (const status of ['deactivated', 'invited'] as const) {
      await setStatus(w.s.worker1.userId, status);
      expect([status, suggested(await detail(w.s.c1, id))]).toEqual([status, [w.st.van]]);
    }
  });

  it('G4a-83: another worker\'s report on the job may name an asset the archived, then returning, worker holds', async () => {
    const w = await world();
    const asset = await seedAsset(h, w.s);
    await assign(h, w.s, asset, { worker: w.s.worker1.userId });
    const onJ1 = await hand(w.s, w.s.worker2);
    const token = await tokenFor(h, w.s.worker2);
    const reportByW2 = async (label: string) => {
      const startedAt = await msIso(h, -86400);
      const shiftId = await seedShift(h, {
        companyId: w.s.companyId, jobId: w.s.j1, workerId: w.s.worker2.userId, assignmentId: onJ1, startedAt, endedAt: shifted(startedAt, 3600),
      });
      const id = await sentReport(b, token, shiftId, { equipmentLines: [equipmentLine(asset)] });
      expect([label, flagsOf(await detail(w.s.c1, id)).asset_elsewhere]).toEqual([label, [1]]);
    };
    await setStatus(w.s.worker1.userId, 'deactivated');
    await reportByW2('while the holder is archived');
    await setStatus(w.s.worker1.userId, 'invited');
    await reportByW2('once they are reactivated');
  });
});

describe('the real catalogue answers here, not the shared fake', () => {
  it('G4a-42: a report naming a real item is taken and shown with Inventory\'s own place; the shared apps\' fake knows no id', async () => {
    const w = await world();
    const item = await seedItem(h, w.s);
    await seedMovement(h, w.s, { itemId: item, locationId: w.st.van, quantity: '5' });
    // `reviewGate` passes `noCatalogue`, also beside Inventory: under it this report is USAGE_NOT_AVAILABLE and no place is suggested.
    expect(await noCatalogue.resolveStock(undefined as never, [item])).toEqual([]);
    const data = await detail(w.s.c1, await reportOf(w, { stockLines: [stockLine(item)] }));
    expect(data.stockLines.map((l: any) => [l.suggestedLocation?.locationId, l.suggestedLocation?.name])).toEqual([[w.st.van, 'Gate van']]);
  });
});

describe('G4a-45, 47 a closed place, named or picked', () => {
  const price = async (w: World, itemId: string, locationId?: string) => {
    const ask = await priceUsage();
    const context = h.userContext({ role: 'ceo', companyId: w.s.companyId, userId: w.s.ceo.userId });
    const answer = await b.ports().deps.runInTransaction(context, (uow) =>
      ask(uow, { jobId: w.s.j1, workerId: w.s.worker1.userId, stock: [{ lineNo: 1, stockItemId: itemId, locationId }], assets: [] }));
    return answer.stock[0]!.locationId;
  };
  const close = (locationId: string) =>
    h.ownerQuery(`UPDATE inventory.stock_locations SET status = 'inactive', updated_at = now() WHERE location_id = $1`, [locationId]);

  it.each([
    ['an inactive site store', ['store1'], (w: World) => close(w.st.store1), 'van'],
    ['an inactive van', ['store1', 'van'], async (w: World) => { await close(w.st.store1); await close(w.st.van); }, 'depot'],
    ['the store of an archived site', ['store1'], (w: World) => archiveSite(h, w.s, w.s.s1), 'van'],
  ] as const)('G4a-45, 47: %s with stock in it is passed over by the suggestion and the price, and refused by name', async (_label, closed, shut, next) => {
    const w = await world();
    const item = await seedItem(h, w.s);
    for (const locationId of [w.st.store1, w.st.van, w.st.depot]) await seedMovement(h, w.s, { itemId: item, locationId, quantity: '5' });
    const id = await reportOf(w, { stockLines: [stockLine(item)] });
    await shut(w);
    expect(suggested(await detail(w.s.c1, id))).toEqual([w.st[next]]);
    expect(await price(w, item)).toBe(w.st[next]);
    for (const place of closed) {
      await expect(price(w, item, w.st[place]), place).rejects.toMatchObject({ code: 'LOCATION_NOT_AVAILABLE' });
      await refusedApproval(w, w.s.c1, id, { stockLocations: [{ lineNo: 1, locationId: w.st[place] }] }, 'LOCATION_NOT_AVAILABLE', [1]);
    }
    expect(applied(sent(await approveFresh(b, w.s.c1, 'reports', id), 200))).toEqual([[1, w.st[next]]]);
  });
});

describe('G4a-44 the edges of the shift', () => {
  it('G4a-44: ended exactly at the start or begun exactly at the end is here; given after the shift and since returned is none', async () => {
    const w = await world();
    const startedAt = await msIso(h, -86400);
    const endedAt = shifted(startedAt, 3600);
    const shiftId = await seedShift(h, {
      companyId: w.s.companyId, jobId: w.s.j1, workerId: w.s.worker1.userId, assignmentId: w.assignment, startedAt, endedAt,
    });
    /** An assignment of a new asset to W1 or to another job, over exactly these instants. */
    const held = async (target: 'w1' | 'j2', from: string, to: string) => {
      const asset = await seedAsset(h, w.s);
      await h.ownerQuery(
        `INSERT INTO inventory.asset_assignments (company_id, assignment_id, asset_id, target_type, job_id, worker_id, assigned_by, assigned_at, ended_at, ended_by, end_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $7, 'returned')`,
        [w.s.companyId, randomUUID(), asset, target === 'w1' ? 'worker' : 'job', target === 'w1' ? null : w.s.j2,
          target === 'w1' ? w.s.worker1.userId : null, w.s.ceo.userId, from, to],
      );
      return asset;
    };
    const assets = [
      await held('w1', shifted(startedAt, -7200), startedAt),
      await held('w1', endedAt, shifted(endedAt, 7200)),
      await held('w1', shifted(endedAt, 3600), shifted(endedAt, 7200)),
      await held('j2', shifted(endedAt, 3600), shifted(endedAt, 7200)),
    ];
    const id = await sentReport(b, w.s.w1, shiftId, { equipmentLines: assets.map(equipmentLine) });
    const flags = flagsOf(await detail(w.s.c1, id));
    expect([flags.asset_not_assigned, flags.asset_elsewhere]).toEqual([[3, 4], undefined]);
  });
});

describe('G4a-49 the real start-up', () => {
  it('G4a-49: neither the API nor the worker starts without the catalogue\'s provider, naming the port; with it both do', async () => {
    const modules = async (inventory: boolean) => [
      ...(await realModules({ usageCatalogue: undefined }, () => new Date(), inventory)),
      ...(inventory ? [createInventoryModule()] : []),
    ];
    const root = mkdtempSync(join(tmpdir(), 'ledger-gate-wiring-'));
    try {
      const [without, complete] = [await modules(false), await modules(true)];
      await expect(identityApp(h, { fileStorage: testFileStorage(root), modules: () => without })).rejects.toThrow('review_centre.usageCatalogue');
      await expect(h.createTestWorker({ modules: without })).rejects.toThrow('review_centre.usageCatalogue');
      await expect(identityApp(h, { fileStorage: testFileStorage(root), modules: () => complete })).resolves.toBeDefined();
      await expect(h.createTestWorker({ modules: complete })).resolves.toBeDefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
