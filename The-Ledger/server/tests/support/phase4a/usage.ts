/**
 * Approved usage as Financial Normalization will tell it (Phase 4a spec §4.7, §9.1). This file is the one place that
 * seeds it: Phase 5 adds keys from the usage rows to real financial records, so a later job makes `record` write those
 * records first, here, and no row changes.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { ModuleRegistration } from '../../../platform/index.ts';
import { createExecutionContext, toCompanyId } from '../../../platform/testing/index.ts';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import type { Harness, TestWorker } from '../harness.ts';
import { outboxRow, runUntilIdle } from '../outbox-helpers.ts';
import { reviewModules } from '../phase4/app.ts';
import type { Scene } from './app.ts';

export const USED = 'InventoryMutationCreated';
export const EQUIPMENT = 'EquipmentUsageRecorded';
const SOURCE = 'gate_finance';

const source: ModuleRegistration = {
  name: SOURCE,
  producesEvents: [{ type: USED, jobRequired: false }, { type: EQUIPMENT, jobRequired: false }],
};

/** The database role each usage subscriber's unit ran as. */
export const rolesSeen = new Set<string>();

function inventory(): ModuleRegistration {
  const module = createInventoryModule({ consumeUsage: true });
  return {
    ...module,
    subscribers: (deps) =>
      module.subscribers!(deps).map((one) => ({
        ...one,
        async handle(event, uow) {
          const found = await uow.tx.execute(sql`SELECT current_user AS role`);
          rolesSeen.add(String((found.rows[0] as { role: string }).role));
          await one.handle(event, uow);
        },
      })),
  };
}

export const usageModules = async (): Promise<ModuleRegistration[]> => [
  ...(await reviewModules({ requireArchivedEquipment: true, requireUnfinishedAssets: true, extraModules: [inventory(), source] }))(),
];

export const usageWorker = async (h: Harness, settings: Record<string, number> = {}): Promise<TestWorker> =>
  h.createTestWorker({ modules: await usageModules(), settings: { maxAttempts: 1, ...settings } });

export const asCeo = (s: { companyId: string; ceo: { userId: string } }) =>
  createExecutionContext({ companyId: toCompanyId(s.companyId), actor: { kind: 'user', userId: s.ceo.userId, role: 'ceo' } });

/** Records one event in a unit of the company's CEO, as the approval will, and answers its id. */
export function record(w: TestWorker, s: Scene, type: string, payload: object): Promise<string> {
  return w.registries.runner.forModule(SOURCE)(asCeo(s), (uow) =>
    uow.events.record({ eventType: type, sourceObjectType: 'record', sourceObjectId: randomUUID(), payload: { ...payload } as Record<string, string | number> }),
  );
}

/** Runs the workers until none of the events waits; their outbox states. */
export async function deliverAll(h: Harness, workers: readonly TestWorker[], eventIds: readonly string[]): Promise<string[]> {
  await runUntilIdle(workers, h, eventIds, 60);
  const states: string[] = [];
  for (const id of eventIds) states.push((await outboxRow(h, id))!.status);
  return states;
}

/**
 * One event recorded and handled. The outbox is not emptied first: what Inventory told is read from it, and
 * `deliverAll` puts its own events at the front.
 */
export async function run(h: Harness, w: TestWorker, s: Scene, type: string, payload: object): Promise<string> {
  const [state] = await deliverAll(h, [w], [await record(w, s, type, payload)]);
  return state!;
}

export const mutation = (s: Scene, st: { itemId: string; depot: string }, quantity: string, more: Record<string, unknown> = {}) => ({
  mutationId: randomUUID(), jobId: s.j1, workerId: s.worker1.userId, submissionId: randomUUID(), stockItemId: st.itemId, locationId: st.depot,
  quantity, ...more,
});

export const equipmentUsed = (s: Scene, assetId: string, more: Record<string, unknown> = {}) => ({
  equipmentRecordId: randomUUID(), jobId: s.j1, workerId: s.worker1.userId, submissionId: randomUUID(), assetId, durationMinutes: 45, ...more,
});
