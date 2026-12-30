/**
 * The bench of part 4a.3 (spec docs/backend/phases/PHASE-4a-inventory-asset.md 9.1, 9.4): the real tenant, identity,
 * Operational, Review Centre and Inventory modules, with no fake catalogue, so that the Review Centre asks Inventory's
 * own `review_centre.usageCatalogue`; a fake effects provider that prices a report with `priceUsage` as Financial
 * Normalization must (1.5); and assets seeded as the owner by 9.1's rules.
 *
 * What this file assumes of the plan where it gives no name: the port token is exported by the Review Centre's index
 * (found by its name, under any export name); `priceUsage` takes the override of a stock line as `locationId` and answers `{ stock, assets }`.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import { bind, type ModuleDeps, type ModuleRegistration, type PortToken, type UnitOfWork } from '../../../platform/testing/index.ts';
import type { Harness } from '../harness.ts';
import { msIso, shifted } from '../phase3/shifts.ts';
import { reviewBench, reviewExport, type Bench } from '../phase4/review.ts';
import { loadReview } from '../phase4/seams.ts';
import type { Scene } from './app.ts';
import { committed, insert } from './seeds.ts';

export interface PriceQuery {
  readonly jobId: string;
  readonly workerId: string;
  readonly stock: ReadonlyArray<{ lineNo: number; stockItemId: string; locationId?: string | null }>;
  readonly assets: ReadonlyArray<{ lineNo: number; assetId: string }>;
}
export interface Priced {
  readonly stock: Array<{ lineNo: number; locationId: string; locationName: string; unit: string; unitCost: string; currency: string }>;
  readonly assets: Array<{ lineNo: number; costModel: string; costRate: string; currency: string }>;
}
export type PriceUsage = (uow: UnitOfWork, query: PriceQuery) => Promise<Priced>;

/** Looked up when first asked, so that the file type-checks before the module job is merged. */
export async function priceUsage(): Promise<PriceUsage> {
  const index = (await import('../../../modules/inventory/index.ts')) as unknown as Record<string, unknown>;
  if (typeof index.priceUsage !== 'function') throw new Error('gate: needs M3: the inventory index exports no priceUsage');
  return index.priceUsage as PriceUsage;
}

export interface UsageCataloguePort {
  judgeNamedLocations(
    uow: UnitOfWork,
    query: { jobId: string; actor: { userId: string; role: string }; lines: Array<{ lineNo: number; locationId: string }> },
  ): Promise<unknown>;
  resolveStock(uow: UnitOfWork, ids: readonly string[]): Promise<unknown[]>;
  resolveAssets(uow: UnitOfWork, ids: readonly string[]): Promise<unknown[]>;
  describeUsage(uow: UnitOfWork, query: Record<string, unknown>): Promise<unknown>;
  suggestStockLocations(uow: UnitOfWork, query: { jobId: string; workerId: string; stockItemIds: readonly string[] }): Promise<unknown[]>;
}
export async function catalogueToken(): Promise<PortToken<UsageCataloguePort>> {
  const index = (await loadReview()) as unknown as Record<string, unknown>;
  const found = Object.values(index).find((v) => (v as { name?: unknown } | null)?.name === 'review_centre.usageCatalogue');
  if (found === undefined) throw new Error('gate: needs M3: the review index exports no token named review_centre.usageCatalogue');
  return found as PortToken<UsageCataloguePort>;
}

export interface UsageBench extends Bench {
  /** A test-owned module's dependencies and the catalogue port it required. */
  readonly ports: () => { deps: ModuleDeps; catalogue: UsageCataloguePort };
  /** What `priceUsage` answered, by submission id. */
  readonly priced: Map<string, Priced>;
}

export async function usageBench(h: Harness): Promise<UsageBench> {
  const token = await reviewExport('approvalEffectsPort');
  const catalogue = await catalogueToken();
  const refusal = await reviewExport<new (code: string, lineNos?: readonly number[]) => Error>('ApprovalRefused');
  const read = await reviewExport<(uow: UnitOfWork, id: string) => Promise<unknown>>('readApprovalForEffects');
  const priced = new Map<string, Priced>();
  let taken: { deps: ModuleDeps; catalogue: UsageCataloguePort } | undefined;
  const made = (recordType: string) => ({ recordType, recordId: randomUUID() });
  const provider: ModuleRegistration = {
    name: 'financial_normalization',
    providesPorts: [
      bind(token as PortToken<any>, () => ({
        timesheetApproved: async () => [made('timesheet_entry')],
        expenseApproved: async (_u: UnitOfWork, input: any) => [made('expense_entry'), ...(input.billable ? [made('invoice_line_item')] : [])],
        reportApproved: async (uow: UnitOfWork, input: any) => {
          await read(uow, input.submissionId);
          let answer: Priced;
          try {
            answer = await (await priceUsage())(uow, {
              jobId: input.jobId,
              workerId: input.workerId,
              stock: input.stockLines.map((l: any) => ({ lineNo: l.lineNo, stockItemId: l.stockItemId, locationId: l.locationId })),
              assets: input.equipmentLines.map((l: any) => ({ lineNo: l.lineNo, assetId: l.assetId })),
            });
          } catch (error) {
            // 1.5: the port turns this one refusal into Phase 4's, keeping every line.
            const refused = error as { code?: string; details?: { lineNos?: number[] } };
            if (refused.code !== 'LOCATION_NOT_AVAILABLE') throw error;
            throw new refusal('LOCATION_NOT_AVAILABLE', refused.details?.lineNos);
          }
          priced.set(input.submissionId, answer);
          return {
            records: [...input.stockLines.map(() => made('inventory_mutation')), ...input.equipmentLines.map(() => made('equipment_usage_record'))],
            applied: {
              stockLines: answer.stock.map(({ lineNo, locationId, locationName, unitCost, currency }) => ({ lineNo, locationId, locationName, unitCost, currency })),
              equipmentLines: answer.assets.map(({ lineNo, costModel, costRate, currency }) => ({ lineNo, costModel, costRate, currency })),
            },
          };
        },
      })),
    ],
  } as unknown as ModuleRegistration;
  const caller: ModuleRegistration = {
    name: 'gate_catalogue_caller',
    requiresPorts: [catalogue],
    apiRouters: {
      '/__catalogue': (deps) => {
        taken = { deps, catalogue: deps.ports.get(catalogue) };
        return Router();
      },
    },
  };
  const bench = await reviewBench(h, {
    effects: false,
    // `undefined` takes away the fake catalogue the shared bench passes: the port is then Inventory's.
    review: { usageCatalogue: undefined, requireUnfinishedAssets: true },
    requireArchivedEquipment: true,
    extraModules: [createInventoryModule(), provider, caller],
  });
  return { ...bench, priced, ports: () => taken! };
}

// ---------------------------------------------------------------------------
// Assets (3.5 to 3.7), seeded as the owner
// ---------------------------------------------------------------------------

export interface SeedAsset {
  readonly name?: string;
  readonly status?: 'available' | 'maintenance' | 'retired';
  readonly costRate?: string;
}
export async function seedAsset(h: Harness, s: Scene, more: SeedAsset = {}): Promise<string> {
  const id = randomUUID();
  const status = more.status ?? 'available';
  const by = s.ceo.userId;
  await committed(h, async (c) => {
    await insert(c, 'inventory.assets', {
      company_id: s.companyId, asset_id: id, name: more.name ?? 'Seeded asset', asset_type: 'security_equipment', status, created_by: by,
      ...(status === 'retired' ? { retired_at: new Date().toISOString(), retired_by: by } : {}),
    });
    await insert(c, 'inventory.asset_rates', {
      company_id: s.companyId, rate_id: randomUUID(), asset_id: id, cost_model: 'per_hour', cost_rate: more.costRate ?? '3.00', currency: 'GBP', set_by: by,
    });
    if (status === 'maintenance') {
      await insert(c, 'inventory.asset_maintenance', { company_id: s.companyId, maintenance_id: randomUUID(), asset_id: id, started_by: by });
    }
  });
  return id;
}

export type Target = { job: string } | { worker: string } | { site: string };
/** An assignment from `from` seconds before now; ended at `ended` seconds before now, else open. */
export async function assign(h: Harness, s: Scene, assetId: string, target: Target, from = 40 * 86400, ended?: number): Promise<void> {
  const now = await msIso(h, 0);
  const at = (ago: number) => shifted(now, -ago);
  await committed(h, async (c: pg.PoolClient) => {
    await insert(c, 'inventory.asset_assignments', {
      company_id: s.companyId, assignment_id: randomUUID(), asset_id: assetId,
      target_type: 'job' in target ? 'job' : 'worker' in target ? 'worker' : 'site',
      job_id: 'job' in target ? target.job : null, worker_id: 'worker' in target ? target.worker : null, site_id: 'site' in target ? target.site : null,
      assigned_by: s.ceo.userId, assigned_at: at(from),
      ...(ended === undefined ? {} : { ended_at: at(ended), ended_by: s.ceo.userId, end_reason: 'returned' }),
    });
    if (ended === undefined) await c.query(`UPDATE inventory.assets SET status = 'assigned' WHERE company_id = $1 AND asset_id = $2`, [s.companyId, assetId]);
  });
}
