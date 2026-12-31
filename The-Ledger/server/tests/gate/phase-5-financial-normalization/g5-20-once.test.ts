/** Phase 5 gate, part 5.2: once, by the right people, and into the count (spec 9.3: G5-20 to 25). */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as financial from '../../../modules/financial_normalization/index.ts';
import { approvalEffectsPort } from '../../../modules/review_centre/index.ts';
import type { ModuleDeps, UnitOfWork } from '../../../platform/index.ts';
import { createExecutionContext, createSystemContext, toCompanyId, type ModuleRegistration } from '../../../platform/testing/index.ts';
import { modules as registered } from '../../../modules/registry.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { auditEntries } from '../../support/phase3/part-1.ts';
import { identityApp } from '../../support/phase2/identity-app.ts';
import { post, realModules, sent } from '../../support/phase4/intake.ts';
import { sentExpense, timesheet } from '../../support/phase4/review.ts';
import { holdRowLock, started } from '../../support/phase4a/races.ts';
import { level, seedAsset, seedItem, seedMovement } from '../../support/phase4a/seeds.ts';
import {
  appModules, approval, approved, company5, deliver5, eventsOf, gate5, recordsOf, reportSent, type Gate5,
} from '../../support/phase5/app.ts';
import { asked, correctedByRoute, reject } from '../../support/phase5/corrections.ts';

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

const MARK = 'Gatemarker-7391';
const stockLine = (itemId: string, quantity = '1') => ({ stockItemId: itemId, quantity });

describe('G5-20 once', () => {
  it('G5-20: approved twice: one set of records, and the repeat answers `applied: null`', async () => {
    const { w, t } = await company5(h);
    const id = await reportSent(h, g, w, t.w1, { stockLines: [stockLine(w.items[0])] });
    await approved(g, t.p1, 'reports', id);
    const first = await recordsOf(h, id);
    const again = sent(await post(g.gate, t.p1, `/reports/${id}/approve`, { reviewToken: 'x' }), 200);
    expect(again.applied).toBeNull();
    expect(await recordsOf(h, id)).toEqual(first);
    expect(first).toHaveLength(1);
  });

  it('G5-20 (L): two approvals at once: one set of records', async () => {
    const { w, t } = await company5(h);
    const id = await reportSent(h, g, w, t.w1, { stockLines: [stockLine(w.items[0])] });
    const tokens = [
      sent(await post(g.gate, t.c1, `/reports/${id}/open`), 200).reviewToken,
      sent(await post(g.gate, t.p1, `/reports/${id}/open`), 200).reviewToken,
    ];
    const held = await holdRowLock(h, 'SELECT 1 FROM review.submissions WHERE submission_id = $1 FOR UPDATE', [id]);
    const both = [t.c1, t.p1].map((token, i) => started(post(g.gate, token, `/reports/${id}/approve`, { reviewToken: tokens[i] })));
    try {
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    const answers = await Promise.all(both.map((one) => one.answer));
    expect(answers.map((a: any) => a.status)).toEqual([200, 200]);
    expect(await recordsOf(h, id)).toHaveLength(1);
    expect(await eventsOf(h, w.companyId, 'InventoryMutationCreated')).toHaveLength(1);
  });
});

describe('G5-21, 22 who may, and who provides', () => {
  it('G5-21: a worker’s approval is `403`, for each kind, and writes nothing', async () => {
    const { w, t } = await company5(h);
    const hours = await timesheet(h, w, {});
    const cost = await sentExpense({ ...g } as never, t.w1, w.j1);
    const report = await reportSent(h, g, w, t.w1, { stockLines: [stockLine(w.items[0])] });
    for (const [kind, id] of [['timesheets', hours.id], ['expenses', cost], ['reports', report]] as const) {
      const res = await post(g.gate, t.w1, `/${kind}/${id}/approve`, { reviewToken: 'x' });
      expect([kind, res.status, res.body.error?.code]).toEqual([kind, 403, 'FORBIDDEN']);
      expect(await recordsOf(h, id)).toEqual([]);
    }
  });
  it('G5-21: every handler refuses a system, subscriber and script unit, and nothing is written; a worker process cannot hold the port', async () => {
    let taken: { deps: ModuleDeps; effects: Record<string, (uow: UnitOfWork, given: never) => Promise<unknown>> } | undefined;
    const caller: ModuleRegistration = {
      name: 'gate_effects_caller',
      requiresPorts: [approvalEffectsPort],
      apiRouters: {
        '/__effects': (deps) => {
          taken = { deps, effects: deps.ports.get(approvalEffectsPort) as never };
          return Router();
        },
      },
    };
    const wired = [...(await appModules()), caller];
    await identityApp(h, { modules: () => wired });
    const { w } = await company5(h);
    const companyId = toCompanyId(w.companyId);
    const caused = { eventId: randomUUID(), humanActorId: w.ceo.userId };
    const contexts = {
      system: createSystemContext(w.companyId, 'script'),
      worker: createExecutionContext({ companyId, actor: { kind: 'system', component: 'worker' } }),
      subscriber: createExecutionContext({ companyId, actor: { kind: 'system', component: 'subscriber' }, causation: caused }),
    };
    const count = async () => (await h.ownerQuery('SELECT 1 FROM financial.records WHERE company_id = $1', [w.companyId])).rowCount;
    const before = await count();
    for (const [label, context] of Object.entries(contexts)) {
      for (const name of ['timesheetApproved', 'expenseApproved', 'reportApproved']) {
        await expect(taken!.deps.runInTransaction(context, (uow) => taken!.effects[name]!(uow, {} as never)), `${label} ${name}`)
          .rejects.toMatchObject({ name: 'HumanActorRequiredError' });
      }
    }
    expect(await count()).toBe(before);

    const holder: ModuleRegistration = {
      name: 'gate_effects_holder',
      requiresPorts: [approvalEffectsPort],
      subscribers: (deps) => {
        deps.ports.get(approvalEffectsPort);
        return [];
      },
    };
    await expect(h.createTestWorker({ modules: [...(await appModules()), holder] })).rejects.toThrow(/human-only/);
  });

  it('G5-22: the real registry has one provider of the approval port; the Review Centre without it does not start', async () => {
    const providers = registered.filter((m) => (m.providesPorts ?? []).some((p) => p.token.name === 'review_centre.approvalEffects'));
    expect(providers.map((m) => m.name)).toEqual(['financial_normalization']);
    // `undefined` leaves the factory's own default, which `realModules` would otherwise set to `false`.
    const without = await realModules({ requireApprovalEffects: undefined });
    await expect(h.createTestWorker({ modules: without })).rejects.toThrow(/review_centre\.approvalEffects/);
  });

  it('G5-22: the module exports its factory and at most the three accounting reads, and only it imports `priceUsage`', () => {
    // Phase 6 4.7 adds three reads; until then there are none. No command and nothing else may appear.
    const reads = ['listExpensesApprovedAfter', 'listExpenseChangesAfter', 'readAccountingFacts'];
    expect(Object.keys(financial)).toContain('createFinancialNormalizationModule');
    expect(Object.keys(financial).filter((name) => name !== 'createFinancialNormalizationModule' && !reads.includes(name))).toEqual([]);
    const root = fileURLToPath(new URL('../../../modules/', import.meta.url));
    const importers = (readdirSync(root, { recursive: true }) as string[])
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.startsWith('inventory/'))
      .filter((file) => /import\s*\{[^}]*\bpriceUsage\b[^}]*\}\s*from/.test(readFileSync(join(root, file), 'utf8')));
    expect([...new Set(importers.map((file) => file.split('/')[0]))]).toEqual(['financial_normalization']);
  });
});

describe('G5-23 the count moves once', () => {
  it('G5-23: the real registry’s worker takes the two usage events into Inventory', async () => {
    const worker = await h.createTestWorker({ modules: registered });
    try {
      expect(['InventoryMutationCreated', 'EquipmentUsageRecorded'].map((type) => worker.registries.subscribers.subscribersFor(type).map((one) => one.subscriber.name)))
        .toEqual([['inventory.applyStockUsage'], ['inventory.applyAssetUsage']]);
    } finally {
      await worker.stop();
    }
  });

  it('G5-23: approve, run the real worker, redeliver, run again: one movement for each stock line, one history row for each equipment line', async () => {
    const { w, t } = await company5(h);
    const id = await reportSent(h, g, w, t.w1, {
      stockLines: [stockLine(w.items[0], '2'), stockLine(w.items[1], '3')],
      equipmentLines: [{ assetId: w.assets[0], durationMinutes: 45 }],
    });
    await approved(g, t.p1, 'reports', id);
    await deliver5(h, g, w.companyId);
    const count = async () => [
      (await h.ownerQuery(`SELECT 1 FROM inventory.stock_movements WHERE company_id = $1 AND kind = 'usage'`, [w.companyId])).rowCount,
      (await h.ownerQuery('SELECT 1 FROM inventory.asset_usage WHERE company_id = $1', [w.companyId])).rowCount,
      await level(h, w.companyId, w.items[0], w.depot),
      await level(h, w.companyId, w.items[1], w.depot),
    ];
    expect(await count()).toEqual([2, 1, 8, 7]);
    await h.ownerQuery(
      `UPDATE intelligence.event_outbox SET status = 'pending', delivered_at = NULL, delivered_subscribers = '{}', next_attempt_at = now()
        WHERE company_id = $1 AND event_type IN ('InventoryMutationCreated', 'EquipmentUsageRecorded')`,
      [w.companyId],
    );
    await deliver5(h, g, w.companyId);
    expect(await count()).toEqual([2, 1, 8, 7]);
  });
});

describe('G5-24 what each approval writes down and tells', () => {
  it('G5-24: the audit entries and events of §7 and §8, and no amount, cost or free text in an event or log', async () => {
    const { w, t } = await company5(h);
    await h.ownerQuery(
      `INSERT INTO inventory.stock_item_costs (company_id, cost_id, stock_item_id, unit_cost, currency, set_by) VALUES ($1, gen_random_uuid(), $2, 7391.17, 'GBP', $3)`,
      [w.companyId, w.items[0], w.ceo.userId],
    );
    const report = await reportSent(h, g, w, t.w1, { workSummary: MARK, stockLines: [stockLine(w.items[0])], equipmentLines: [{ assetId: w.assets[0], durationMinutes: 45 }] });
    const cost = await sentExpense({ ...g } as never, t.w1, w.j1, { billableToClient: true, amount: '7373.73', description: MARK });
    const hours = await timesheet(h, w, {});
    const expected: Array<[string, string, string[], Array<[string, string]>]> = [
      ['timesheets', hours.id, ['TimesheetEntryCreated', 'PayrollRecordContributed'], []],
      ['expenses', cost, ['ExpenseEntryCreated', 'InvoiceLineItemCreated'], []],
      ['reports', report, ['InventoryMutationCreated', 'EquipmentUsageRecorded'], [
        ['inventory_mutation_created', 'inventory_mutation'], ['equipment_usage_recorded', 'equipment_usage_record'],
      ]],
    ];
    for (const [kind, id, events, audit] of expected) {
      const toldBefore = (await eventsOf(h, w.companyId)).length;
      const writtenBefore = (await auditEntries(h, w.companyId)).length;
      await approved(g, t.c1, kind as 'reports', id, kind === 'expenses' ? { receiptOverrideReason: 'Gate receipt lost' } : {});
      const told = (await eventsOf(h, w.companyId)).slice(toldBefore).filter((e) => e.source_module === 'financial_normalization');
      expect([kind, told.map((e) => e.event_type).sort()]).toEqual([kind, [...events].sort()]);
      expect([kind, told.every((e) => e.job_id === w.j1)]).toEqual([kind, true]);
      const mine = (await auditEntries(h, w.companyId)).slice(writtenBefore).filter((e) => /^(inventory_mutation|equipment_usage)/.test(e.entry_type));
      expect([kind, mine.map((e) => [e.entry_type, e.destination_object_type, e.source_object_type, e.source_object_id, e.job_id]).sort()]).toEqual([
        kind, audit.map(([type, record]) => [type, record, 'Report', id, w.j1]).sort(),
      ]);
    }
    // The corrections of §7: a stock count lowered, a cost voided, and a change rejected.
    const [material] = (await recordsOf(h, report)).filter((r) => r.record_type === 'inventory_mutation');
    const [spent] = (await recordsOf(h, cost)).filter((r) => r.record_type === 'expense_entry');
    const [entry] = await recordsOf(h, hours.id);
    await correctedByRoute(g, t.c1, t.c1, material!.record_id, { quantity: '7' } as never, { reason: MARK });
    await correctedByRoute(g, t.c1, t.c1, spent!.record_id, 'void', { reason: MARK });
    const turnedDown = await asked(g, t.c1, entry!.record_id, 'void', { reason: MARK });
    expect((await reject(g, t.c1, turnedDown.requestId, MARK)).status).toBe(200);
    await deliver5(h, g, w.companyId);
    const all = (await eventsOf(h, w.companyId)).filter((e) => e.source_module === 'financial_normalization');
    const RECORD = ['recordId', 'submissionId', 'jobId', 'workerId'];
    const DECIDED = ['requestId', 'recordId', 'jobId'];
    const MADE = ['correctionId', 'recordId', 'recordType', 'jobId', 'workerId', 'submissionId', 'stock'];
    const KEYS: Record<string, string[]> = {
      TimesheetEntryCreated: RECORD, ExpenseEntryCreated: RECORD,
      InvoiceLineItemCreated: ['recordId', 'sourceRecordId', 'submissionId', 'jobId'],
      PayrollRecordContributed: [...RECORD, 'workDate'],
      InventoryMutationCreated: ['mutationId', 'jobId', 'workerId', 'submissionId', 'stockItemId', 'locationId', 'quantity'],
      EquipmentUsageRecorded: ['equipmentRecordId', 'jobId', 'workerId', 'submissionId', 'assetId', 'durationMinutes'],
      CorrectionRequestCreated: ['requestId', 'recordId', 'recordType', 'jobId', 'kind', 'requestedBy'],
      CorrectionApproved: [...DECIDED, 'payFlagged'], CorrectionRejected: DECIDED,
      VoidRecordCreated: MADE, AdjustmentRecordCreated: MADE,
    };
    expect([...new Set(all.map((e) => e.event_type))].sort()).toEqual(Object.keys(KEYS).sort());
    for (const event of all) {
      expect([event.event_type, Object.keys(event.payload).sort()]).toEqual([event.event_type, [...KEYS[event.event_type]!].sort()]);
      const stock = event.payload.stock as object | null | undefined;
      if (stock) expect(Object.keys(stock).sort()).toEqual(['locationId', 'quantity', 'stockItemId']);
    }
    const swept = JSON.stringify([all.map((e) => e.payload), h.logs.atLevel('ERROR'), h.logs.atLevel('WARN'), h.logs.atLevel('INFO')]);
    for (const marker of [MARK, '7391.17', '7373.73']) expect(swept).not.toContain(marker);
  });
});

describe('G5-25 statements', () => {
  it('G5-25: ten stock lines, or ten equipment lines, cost two statements more than one for each added line', async () => {
    for (const kind of ['stock', 'equipment'] as const) {
      const counts: number[] = [];
      for (const n of [1, 10]) {
        const { w, t } = await company5(h);
        const ids: string[] = [];
        for (let i = 0; i < n; i += 1) {
          if (kind === 'stock') {
            const itemId = await seedItem(h, w, { name: `Line item ${i}` });
            await seedMovement(h, w as never, { itemId, locationId: w.depot, quantity: '5' });
            ids.push(itemId);
          } else ids.push((await seedAsset(h, w as never, {})).assetId);
        }
        const id = await reportSent(h, g, w, t.w1, kind === 'stock'
          ? { stockLines: ids.map((itemId) => stockLine(itemId)) }
          : { equipmentLines: ids.map((assetId) => ({ assetId, durationMinutes: 30 })) });
        const reviewToken = sent(await post(g.gate, t.p1, `/reports/${id}/open`), 200).reviewToken;
        const spy = spyOnStatements();
        try {
          sent(await post(g.gate, t.p1, `/reports/${id}/approve`, { reviewToken }), 200);
          counts.push(spy.statements.length);
        } finally {
          spy.restore();
        }
      }
      expect([kind, counts[1]! - counts[0]!]).toEqual([kind, 2 * 9]);
    }
  });
});
