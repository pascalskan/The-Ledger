/**
 * What a successful use case must leave behind (spec 7.1, 8.1, 8.2): one audit entry and one outbox event, written
 * together. For G1-61 and G1-63. Problems are returned as words, never values, so a failure prints no marker.
 */
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import type { CompanyState } from './tenant-db.ts';

export const CASES = {
  TenantProvisioned: { audit: 'tenant_provisioned', object: 'Company', keys: ['companyId', 'isDemo', 'lifecycleVersion', 'planCode'] },
  TenantSuspended: { audit: 'tenant_suspended', object: 'Company', keys: ['companyId', 'lifecycleVersion', 'previousStatus', 'statusChangedAt'] },
  TenantReactivated: { audit: 'tenant_reactivated', object: 'Company', keys: ['companyId', 'lifecycleVersion', 'previousStatus', 'statusChangedAt'] },
  TenantTerminated: { audit: 'tenant_terminated', object: 'Company', keys: ['companyId', 'lifecycleVersion', 'previousStatus', 'statusChangedAt'] },
  TenantConfigurationUpdated: { audit: 'tenant_configuration_updated', object: 'TenantConfiguration', keys: ['changedFields', 'companyId'] },
  TenantPlanChanged: { audit: 'tenant_plan_changed', object: 'Subscription', keys: ['companyId', 'newPlanCode', 'previousPlanCode'] },
} as const;

export type TenantEvent = keyof typeof CASES;

const FIELD_NAMES = ['legalName', 'address', 'contactEmail', 'contactPhone', 'website'];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^(active|suspended|terminated|standard|gate_plan_alt)$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;

/** An identifier, a status or plan code, a boolean, field names, an integer or an ISO timestamp. */
function allowed(value: unknown): boolean {
  if (typeof value === 'boolean' || Number.isInteger(value)) return true;
  if (Array.isArray(value)) return value.length > 0 && value.every((v) => FIELD_NAMES.includes(v as string));
  return typeof value === 'string' && (UUID.test(value) || CODE.test(value) || ISO.test(value));
}

/**
 * `after` holds exactly one audit entry and one event more than `before`, of this kind, with equal transaction time
 * and the columns of §7.1 and §8. `actorId` is null for the script.
 */
export function expectPair(
  before: CompanyState,
  after: CompanyState,
  event: TenantEvent,
  companyId: string,
  actorId: string | null,
  markers: readonly string[],
): { eventId: string; audit: Record<string, unknown> } {
  const spec = CASES[event];
  const audit = after.audit.slice(before.audit.length);
  const outbox = after.outbox.filter((row) => !before.outbox.some((old) => old.event_id === row.event_id));
  expect({ audit: audit.map((a) => a.entry_type), events: outbox.map((o) => o.event_type) }).toEqual({ audit: [spec.audit], events: [event] });
  const entry = audit[0]!;
  const row = outbox[0]!;
  const sourceId = spec.object === 'Subscription' ? after.subscription!.subscription_id : companyId;
  expect({ type: entry.source_object_type, id: entry.source_object_id }).toEqual({ type: spec.object, id: sourceId });
  expect({ type: row.source_object_type, id: row.source_object_id }).toEqual({ type: spec.object, id: sourceId });
  expect(row.occurred_at).toBe(entry.occurred_at);
  expect(row.created_at).toBe(entry.occurred_at); // the database's own transaction time on both
  expect({ module: row.source_module, job: row.job_id, actor: row.actor_id }).toEqual({ module: 'tenant', job: null, actor: actorId });
  expect({ job: entry.job_id, site: entry.site_id, client: entry.client_id, actor: entry.actor_id }).toEqual({ job: null, site: null, client: null, actor: actorId });
  expectPayload(row.payload as Record<string, unknown>, event, companyId, markers);
  return { eventId: row.event_id as string, audit: entry };
}

export function expectPayload(payload: Record<string, unknown>, event: TenantEvent, companyId: string, markers: readonly string[]): void {
  expect(Object.keys(payload).sort()).toEqual([...CASES[event].keys].sort());
  expect(payload.companyId).toBe(companyId);
  expect(Object.entries(payload).filter(([, v]) => !allowed(v)).map(([k]) => k)).toEqual([]);
  const text = JSON.stringify(payload);
  expect(markers.filter((m) => text.includes(m)).length).toBe(0);
}

/** The event-log row of a delivered event carries the same payload, with no job and the same actor (G1-61). */
export async function expectLogged(h: Harness, eventId: string, event: TenantEvent, companyId: string, actorId: string | null, markers: readonly string[]): Promise<void> {
  const rows = (await h.ownerQuery<{ payload: Record<string, unknown>; job_id: string | null; actor_id: string | null }>(
    'SELECT payload, job_id, actor_id FROM intelligence.event_log WHERE event_id = $1',
    [eventId],
  )).rows;
  expect(rows.map((r) => ({ job: r.job_id, actor: r.actor_id }))).toEqual([{ job: null, actor: actorId }]);
  expectPayload(rows[0]!.payload, event, companyId, markers);
}
