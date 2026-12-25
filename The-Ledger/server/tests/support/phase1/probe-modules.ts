/**
 * The Phase 1 probe modules, added next to the Phase 0 three (spec 9.1, "The test app").
 *
 *   gate_list          GET /__list: the test-only list route over `gate_test.probe_list` (PA-01; G1-68).
 *   gate_tenant_watch  subscribers to the six tenant events, one `active_only` and one `any`; they need the module
 *                      that registers those event types (the tenant module), so they are not in the Phase 0 kit.
 *   gate_policy_watch  one `active_only` and one `any` subscriber on the Phase 0 probe event (G1-37, G1-77).
 *
 * The `assertTenantActive` probe takes the module's function as an argument: the tenant module does not exist yet.
 */
import { and, asc, eq, gt, or } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { buildPage, decodeCursor, parsePageQuery, tenantWhere } from '../../../platform/index.ts';
import type { EventEnvelope, ModuleRegistration, UnitOfWork } from '../../../platform/testing/index.ts';
import { probeState } from '../gate-tables.ts';
import { PROBE_EVENT_TYPES } from '../probe-modules.ts';
import { probeList } from './probe-list-table.ts';

// --- the list route ----------------------------------------------------------

const listCursor = z
  .object({ createdAt: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?\+\d\d(:\d\d)?$/), id: z.string().uuid() })
  .strict();

export function createListModule(): { module: ModuleRegistration; runs(): number } {
  let runs = 0;
  const module: ModuleRegistration = {
    name: 'gate_list',
    apiRouters: {
      '/__list': (deps) => {
        const router = Router();
        router.get('/', async (req, res) => {
          runs += 1;
          const ctx = deps.contextOf(req);
          const { limit, cursor } = parsePageQuery(req.query);
          const after = cursor === undefined ? undefined : decodeCursor(cursor, listCursor);
          const rows = await deps.runInTransaction(ctx, (uow) =>
            uow.tx
              .select()
              .from(probeList)
              .where(
                tenantWhere(
                  probeList,
                  ctx,
                  after && or(gt(probeList.createdAt, after.createdAt), and(eq(probeList.createdAt, after.createdAt), gt(probeList.id, after.id))),
                ),
              )
              .orderBy(asc(probeList.createdAt), asc(probeList.id))
              .limit(limit + 1),
          );
          res.json(buildPage(rows, limit, (row) => ({ createdAt: row.createdAt, id: row.id })));
        });
        return router;
      },
    },
  };
  return { module, runs: () => runs };
}

// --- the tenant events -------------------------------------------------------

export const TENANT_EVENT_TYPES = Object.freeze([
  'TenantProvisioned',
  'TenantSuspended',
  'TenantReactivated',
  'TenantTerminated',
  'TenantPlanChanged',
  'TenantConfigurationUpdated',
] as const);

const LIFECYCLE_STATUS: Readonly<Record<string, 'active' | 'suspended' | 'terminated'>> = Object.freeze({
  TenantProvisioned: 'active',
  TenantSuspended: 'suspended',
  TenantReactivated: 'active',
  TenantTerminated: 'terminated',
});

export interface SeenEvent {
  readonly eventId: string;
  readonly eventType: string;
  readonly companyId: string;
  /** Absent for TenantPlanChanged and TenantConfigurationUpdated (spec 7.1). */
  readonly lifecycleVersion?: number;
}

/**
 * A consumer as spec 7.3 asks for it: idempotent on `eventId`, and a lifecycle event at or below the applied
 * `lifecycleVersion` is ignored.
 */
export class LifecycleProjection {
  readonly seen: SeenEvent[] = [];
  private readonly handled = new Set<string>();
  private readonly states = new Map<string, { status: string; version: number }>();

  apply(event: { eventId: string; eventType: string; companyId: string; payload: unknown }): void {
    if (this.handled.has(event.eventId)) return;
    this.handled.add(event.eventId);
    const version = (event.payload as { lifecycleVersion?: unknown } | undefined)?.lifecycleVersion;
    this.seen.push({
      eventId: event.eventId,
      eventType: event.eventType,
      companyId: event.companyId,
      ...(typeof version === 'number' ? { lifecycleVersion: version } : {}),
    });
    const status = LIFECYCLE_STATUS[event.eventType];
    if (status === undefined || typeof version !== 'number') return;
    if (version > (this.states.get(event.companyId)?.version ?? 0)) this.states.set(event.companyId, { status, version });
  }

  state(companyId: string): { status: string; version: number } | undefined {
    return this.states.get(companyId);
  }
}

export function createTenantWatch(): { module: ModuleRegistration; activeOnly: LifecycleProjection; any: LifecycleProjection } {
  const activeOnly = new LifecycleProjection();
  const any = new LifecycleProjection();
  const module: ModuleRegistration = {
    name: 'gate_tenant_watch',
    subscribers: () => [
      { name: 'gate_tenant_watch.active', eventTypes: [...TENANT_EVENT_TYPES], tenantStatusPolicy: 'active_only', handle: async (e) => activeOnly.apply(e) },
      { name: 'gate_tenant_watch.any', eventTypes: [...TENANT_EVENT_TYPES], tenantStatusPolicy: 'any', handle: async (e) => any.apply(e) },
    ],
  };
  return { module, activeOnly, any };
}

// --- the policy probes -------------------------------------------------------

export const POLICY_SUBSCRIBERS = Object.freeze({ activeOnly: 'gate_policy_watch.active', any: 'gate_policy_watch.any' });

export interface PolicyWatch {
  readonly module: ModuleRegistration;
  /** Calls received, by subscriber name. */
  readonly calls: Array<{ subscriber: string; eventId: string; companyId: string }>;
  /** Sets what a subscriber does after its call is recorded (G1-77(g): throw). */
  on(subscriber: string, handler: (event: EventEnvelope, uow: UnitOfWork) => Promise<void>): void;
}

export function createPolicyWatch(): PolicyWatch {
  const calls: PolicyWatch['calls'] = [];
  const handlers = new Map<string, (event: EventEnvelope, uow: UnitOfWork) => Promise<void>>();
  const subscriber = (name: string, tenantStatusPolicy: 'active_only' | 'any') => ({
    name,
    eventTypes: [PROBE_EVENT_TYPES.plain] as readonly string[],
    tenantStatusPolicy,
    async handle(event: EventEnvelope, uow: UnitOfWork): Promise<void> {
      calls.push({ subscriber: name, eventId: event.eventId, companyId: event.companyId });
      await handlers.get(name)?.(event, uow);
    },
  });
  return {
    module: {
      name: 'gate_policy_watch',
      subscribers: () => [subscriber(POLICY_SUBSCRIBERS.activeOnly, 'active_only'), subscriber(POLICY_SUBSCRIBERS.any, 'any')],
    },
    calls,
    on: (name, handler) => {
      handlers.set(name, handler);
    },
  };
}

// --- the assertTenantActive probe (G1-38) ------------------------------------

/**
 * The probe use case: `assertActive(uow)`, then one `probe_state` row. `assertActive` is the tenant module's
 * `assertTenantActive` (spec 4.5: `(uow) => Promise<void>`).
 */
export async function writeIfActive(uow: UnitOfWork, id: string, assertActive: (uow: UnitOfWork) => Promise<void>): Promise<void> {
  await assertActive(uow);
  await uow.tx.insert(probeState).values({ id, companyId: uow.context.companyId, value: 'active-probe' });
}
