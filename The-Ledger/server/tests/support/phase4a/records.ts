/**
 * What a command leaves in the audit log and the outbox, judged for G4a-62 (stock) and G4a-63 (equipment and requests):
 * the entries and events that are new, their actor, source and values, and no cost or free text in an event.
 */
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import { auditEntries, recordedEvents, type AuditRow } from '../phase3/part-1.ts';
import type { Scene } from './app.ts';

/** Every value in the entry's two value objects, numbers normalised so that 2.5000 and "2.5" are one. */
function values(entry: AuditRow): unknown[] {
  const out: unknown[] = [];
  const walk = (v: unknown): void => {
    if (v !== null && typeof v === 'object') Object.values(v).forEach(walk);
    else out.push(norm(v));
  };
  walk(entry.previous_value);
  walk(entry.new_value);
  return out;
}
const norm = (v: unknown) => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);

export interface StockExpected {
  /** Audit entries, by type; source type; source id (null: any); values that must be among them. */
  readonly audit: Array<[string, string, string | null, unknown[]]>;
  readonly events: string[];
}

export const stockRecords = (h: () => Harness) => async function records(s: Scene, label: string, actor: { userId: string; role: string }, want: StockExpected, command: () => Promise<unknown>) {
  const audited = (await auditEntries(h(), s.companyId)).length;
  const recorded = (await recordedEvents(h(), s.companyId)).length;
  await command();
  const entries = (await auditEntries(h(), s.companyId)).slice(audited);
  const events = (await recordedEvents(h(), s.companyId)).slice(recorded);
  expect([label, entries.map((e) => e.entry_type).sort()]).toEqual([label, want.audit.map((a) => a[0]).sort()]);
  for (const [type, sourceType, sourceId, holds] of want.audit) {
    const matching = entries.filter((e) => e.entry_type === type && (sourceId === null || e.source_object_id === sourceId));
    expect(matching.length, `${label}: ${type} with its source`).toBeGreaterThan(0);
    const entry = matching[0]!;
    expect([label, entry.source_object_type, entry.actor_id, entry.actor_role, entry.job_id]).toEqual([label, sourceType, actor.userId, actor.role, null]);
    const have = matching.flatMap(values);
    expect(holds.map(norm).filter((v) => !have.includes(v)), `${label}: ${type} values ${JSON.stringify(matching.map((e) => [e.previous_value, e.new_value]))}`).toEqual([]);
  }
  expect([label, events.map((e) => e.event_type).sort()]).toEqual([label, [...want.events].sort()]);
  for (const event of events) {
    expect([label, event.source_module, event.actor_id, event.job_id]).toEqual([label, 'inventory', actor.userId, null]);
    // The alert's `reason` is which threshold it crossed (§7), not anyone's words.
    const free = event.event_type === 'StockLowAlertTriggered' ? /cost|rate|price|name|note/i : /cost|rate|price|name|note|reason/i;
    expect(Object.keys(event.payload).filter((k) => free.test(k)), label).toEqual([]);
  }
};

/** An audit entry: type, values among its old and new, and its job (`undefined`: not judged). */
export type Entry = [string, unknown[]?, (string | null)?];
export interface EquipmentExpected {
  readonly sourceType: 'asset' | 'asset_request';
  readonly sourceId: string;
  readonly audit: Entry[];
  readonly events: string[];
  /** The job on every event. */
  readonly job?: string;
}

export const equipmentRecords = (h: () => Harness) => async function records(s: Scene, label: string, actor: { userId: string; role: string }, want: EquipmentExpected, command: () => Promise<unknown>) {
  const audited = (await auditEntries(h(), s.companyId)).length;
  const recorded = (await recordedEvents(h(), s.companyId)).length;
  await command();
  const entries = (await auditEntries(h(), s.companyId)).slice(audited);
  const events = (await recordedEvents(h(), s.companyId)).slice(recorded);
  expect([label, entries.map((e) => e.entry_type).sort()]).toEqual([label, want.audit.map((a) => a[0]).sort()]);
  for (const [type, holds, job] of want.audit) {
    const entry = entries.find((e) => e.entry_type === type)!;
    // An approval's command entries are the asset's; the request's own entry is the request's.
    const own = type.startsWith('asset_request');
    expect([label, type, own ? 'asset_request' : 'asset', entry.actor_id, entry.actor_role]).toEqual([label, type, entry.source_object_type, actor.userId, actor.role]);
    if (own === (want.sourceType === 'asset_request')) expect([label, type, entry.source_object_id]).toEqual([label, type, want.sourceId]);
    if (job !== undefined) expect([label, type, entry.job_id]).toEqual([label, type, job]);
    const have = values(entry);
    expect((holds ?? []).map(norm).filter((v) => !have.includes(v)), `${label}: ${type} ${JSON.stringify([entry.previous_value, entry.new_value])}`).toEqual([]);
  }
  expect([label, events.map((e) => e.event_type).sort()]).toEqual([label, [...want.events].sort()]);
  for (const event of events) {
    expect([label, event.source_module, event.actor_id]).toEqual([label, 'inventory', actor.userId]);
    if (want.job !== undefined) expect([label, event.event_type, event.job_id]).toEqual([label, event.event_type, want.job]);
    // `reason` on the ended assignment is its end reason (§7), a code.
    const free = event.event_type === 'AssetAssignmentEnded' ? /cost|rate|price|name|note|serial/i : /cost|rate|price|name|note|serial|reason/i;
    expect(Object.keys(event.payload).filter((k) => free.test(k)), label).toEqual([]);
  }
};
