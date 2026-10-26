/**
 * Small helpers for the Unit of Work and outbox gate tests: writing a probe row, valid audit and event inputs,
 * counting what a unit left behind (as the owner), and temporarily revoking a grant (restored in `finally`).
 */
import { sql } from 'drizzle-orm';
import type { UnitOfWork } from '../../platform/testing/index.ts';
import type { Harness } from './harness.ts';
import { PROBE_AUDIT_TYPES, PROBE_EVENT_TYPES } from './probe-modules.ts';

/** Inserts a `gate_test.probe_state` row for the unit's company, through the unit's own transaction. */
export async function insertProbeState(uow: UnitOfWork, id: string, value = 'probe'): Promise<void> {
  await uow.tx.execute(sql`INSERT INTO gate_test.probe_state (id, company_id, value) VALUES (${id}, ${uow.context.companyId}, ${value})`);
}

/** A valid audit entry for `gate_test_probe`, about the object `id`. */
export const validAudit = (id: string) => ({ entryType: PROBE_AUDIT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: id });

/** A valid event for `GateProbeRecorded`, about the object `id`. */
export const validEvent = (id: string) => ({
  eventType: PROBE_EVENT_TYPES.plain,
  sourceObjectType: 'probe',
  sourceObjectId: id,
  payload: { n: 1 },
});

export interface RowCounts {
  readonly probeState: number;
  readonly outbox: number;
  readonly audit: number;
}

/** What exists for the object `id`, read as the owner: its probe row, its outbox rows and its audit rows. */
export async function rowCounts(h: Harness, id: string): Promise<RowCounts> {
  const [probe, outbox, audit] = await Promise.all([
    h.ownerQuery('SELECT 1 FROM gate_test.probe_state WHERE id = $1', [id]),
    h.ownerQuery('SELECT 1 FROM intelligence.event_outbox WHERE source_object_id = $1', [id]),
    h.ownerQuery('SELECT 1 FROM audit.audit_entries WHERE source_object_id = $1', [id]),
  ]);
  return { probeState: probe.rowCount ?? 0, outbox: outbox.rowCount ?? 0, audit: audit.rowCount ?? 0 };
}

/** The columns `ledger_runtime` may insert into `audit.audit_entries` (spec 3.5, the grant migration). */
export const AUDIT_INSERT_COLUMNS = Object.freeze([
  'company_id', 'entry_type', 'actor_id', 'actor_role', 'source_object_type', 'source_object_id',
  'destination_object_type', 'destination_object_id', 'job_id', 'site_id', 'client_id',
  'previous_value', 'new_value', 'external_reference', 'metadata', 'causation_event_id', 'causation_actor_id',
]);

/**
 * Runs `fn` with INSERT on `audit.audit_entries` revoked from `ledger_runtime` (G0-03: "a real database-level
 * failure"), then restores the exact column-level grant in `finally` and checks it is back. Only a per-database
 * object grant is changed; no role attribute or membership is touched (spec 9.1, Rules).
 */
export async function withAuditInsertRevoked<T>(h: Harness, fn: () => Promise<T>): Promise<T> {
  await h.ownerQuery('REVOKE INSERT ON audit.audit_entries FROM ledger_runtime');
  try {
    return await fn();
  } finally {
    await h.ownerQuery(`GRANT INSERT (${AUDIT_INSERT_COLUMNS.join(', ')}) ON audit.audit_entries TO ledger_runtime`);
    const restored = await h.ownerQuery<{ entry_type: boolean; occurred_at: boolean }>(
      `SELECT has_column_privilege('ledger_app', 'audit.audit_entries', 'entry_type', 'INSERT') AS entry_type,
              has_column_privilege('ledger_app', 'audit.audit_entries', 'occurred_at', 'INSERT') AS occurred_at`,
    );
    if (restored.rows[0]!.entry_type !== true || restored.rows[0]!.occurred_at !== false) {
      throw new Error('gate: the audit INSERT grant was not restored exactly');
    }
  }
}
