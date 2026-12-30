/**
 * Approved usage as Financial Normalization tells it (Phase 4a spec §4.7, §9.1). `record` first makes the approved
 * financial record the event names (Phase 5 §11.2), once per record id, from the honest content that `mutation` and
 * `equipmentUsed` built. A forged field is therefore laid over their answer, never passed to them.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { ModuleRegistration } from '../../../platform/index.ts';
import { createExecutionContext, toCompanyId } from '../../../platform/testing/index.ts';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import type { Harness, TestWorker } from '../harness.ts';
import { outboxRow, runUntilIdle } from '../outbox-helpers.ts';
import { reviewModules } from '../phase4/app.ts';
import { approved, type Approved } from './approved.ts';
import type { Scene } from './app.ts';

export const USED = 'InventoryMutationCreated';
export const EQUIPMENT = 'EquipmentUsageRecorded';
const SOURCE = 'gate_finance';

const source: ModuleRegistration = {
  name: SOURCE,
  // The two corrections are Phase 5 part 5.4's: a subscriber of an unregistered type stops start-up.
  producesEvents: ['InventoryMutationCreated', 'EquipmentUsageRecorded', 'VoidRecordCreated', 'AdjustmentRecordCreated']
    .map((type) => ({ type, jobRequired: false })),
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

const harnesses = new WeakMap<TestWorker, Harness>();

export async function usageWorker(h: Harness, settings: Record<string, number> = {}): Promise<TestWorker> {
  const worker = await h.createTestWorker({ modules: await usageModules(), settings: { maxAttempts: 1, ...settings } });
  harnesses.set(worker, h);
  return worker;
}

/** What `mutation` and `equipmentUsed` built, by the id of the record to be. */
const built = new Map<string, Approved>();

/** Makes the record behind a payload now: for a row that changes what may be approved before the event is recorded. */
export async function approvedBefore(h: Harness, payload: object): Promise<void> {
  const p = payload as { mutationId?: string; equipmentRecordId?: string };
  const found = built.get(p.mutationId ?? p.equipmentRecordId ?? '');
  if (found !== undefined) await approved(h, found);
}

export const asCeo = (s: { companyId: string; ceo: { userId: string } }) =>
  createExecutionContext({ companyId: toCompanyId(s.companyId), actor: { kind: 'user', userId: s.ceo.userId, role: 'ceo' } });

/** Records one event in a unit of the company's CEO, as the approval will, and answers its id. */
export async function record(w: TestWorker, s: Scene, type: string, payload: object): Promise<string> {
  await approvedBefore(harnesses.get(w)!, payload);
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

export function mutation(s: Scene, st: { itemId: string; depot: string }, quantity: string, more: Record<string, unknown> = {}) {
  const payload = {
    mutationId: randomUUID(), jobId: s.j1, workerId: s.worker1.userId, submissionId: randomUUID(), stockItemId: st.itemId, locationId: st.depot,
    quantity, ...more,
  };
  built.set(payload.mutationId, {
    companyId: s.companyId, jobId: payload.jobId, recordId: payload.mutationId, submissionId: payload.submissionId,
    itemId: payload.stockItemId, locationId: payload.locationId, quantity: payload.quantity,
  });
  return payload;
}

export function equipmentUsed(s: Scene, assetId: string, more: Record<string, unknown> = {}) {
  const payload = {
    equipmentRecordId: randomUUID(), jobId: s.j1, workerId: s.worker1.userId, submissionId: randomUUID(), assetId, durationMinutes: 45, ...more,
  };
  built.set(payload.equipmentRecordId, {
    companyId: s.companyId, jobId: payload.jobId, recordId: payload.equipmentRecordId, submissionId: payload.submissionId,
    assetId: payload.assetId, minutes: payload.durationMinutes,
  });
  return payload;
}
