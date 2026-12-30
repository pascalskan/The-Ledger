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

// ---------------------------------------------------------------------------
// The 3.5 grants, asserted before every gate file (so a test that died between a revoke and its restore is
// loud, not a cascade of unrelated failures in later files).
// ---------------------------------------------------------------------------

const OUTBOX_INSERT_COLUMNS = [
  'event_id', 'event_type', 'event_version', 'source_module', 'company_id', 'actor_id', 'source_object_type',
  'source_object_id', 'job_id', 'payload', 'causation_event_id', 'causation_actor_id',
];
const OUTBOX_DELIVERY_COLUMNS = [
  'status', 'retry_count', 'next_attempt_at', 'locked_at', 'locked_by', 'delivered_subscribers', 'last_error',
  'delivered_at', 'dead_lettered_at',
];
const EVENT_LOG_INSERT_COLUMNS = [...OUTBOX_INSERT_COLUMNS, 'occurred_at'];

interface Expectation {
  readonly role: 'ledger_app' | 'ledger_worker';
  readonly table: string;
  readonly privilege: 'INSERT' | 'UPDATE';
  readonly columns: readonly string[];
}

const EXPECTED: readonly Expectation[] = [
  ...(['ledger_app', 'ledger_worker'] as const).flatMap((role): Expectation[] => [
    { role, table: 'audit.audit_entries', privilege: 'INSERT', columns: AUDIT_INSERT_COLUMNS },
    { role, table: 'audit.audit_entries', privilege: 'UPDATE', columns: [] },
    { role, table: 'intelligence.event_outbox', privilege: 'INSERT', columns: OUTBOX_INSERT_COLUMNS },
    { role, table: 'intelligence.event_log', privilege: 'UPDATE', columns: [] },
  ]),
  { role: 'ledger_app', table: 'intelligence.event_outbox', privilege: 'UPDATE', columns: [] },
  { role: 'ledger_app', table: 'intelligence.event_log', privilege: 'INSERT', columns: [] },
  { role: 'ledger_worker', table: 'intelligence.event_outbox', privilege: 'UPDATE', columns: OUTBOX_DELIVERY_COLUMNS },
  { role: 'ledger_worker', table: 'intelligence.event_log', privilege: 'INSERT', columns: EVENT_LOG_INSERT_COLUMNS },
];

/**
 * Throws, naming the role, table and columns, unless the column-level INSERT/UPDATE grants of the two runtime
 * roles are exactly those of spec 3.5, SELECT is held on the three tables, and neither role has table-level
 * DELETE or TRUNCATE on them. Run in `beforeAll` of every gate file through `Harness.fixtures()`.
 */
export async function assertGrantsIntact(h: Harness): Promise<void> {
  const problems: string[] = [];
  const tables = ['audit.audit_entries', 'intelligence.event_outbox', 'intelligence.event_log'];
  const roles = ['ledger_app', 'ledger_worker'];
  // ONE round trip: the effective column sets for every (role, table, privilege), and the table-level privileges.
  const values = EXPECTED.map((_, i) => `($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`).join(', ');
  const params = EXPECTED.flatMap((e) => [e.role, e.table, e.privilege]);
  const result = await h.ownerQuery<{ columns: Array<{ role: string; tbl: string; priv: string; cols: string[] }>; tables: Array<{ role: string; tbl: string; sel: boolean; del: boolean; trunc: boolean }> }>(
    `SELECT
       (SELECT json_agg(x) FROM (
          SELECT e.role, e.tbl, e.priv,
                 COALESCE(array_agg(a.attname::text ORDER BY a.attname) FILTER (WHERE a.attname IS NOT NULL), '{}') AS cols
            FROM (VALUES ${values}) AS e(role, tbl, priv)
            LEFT JOIN pg_attribute a ON a.attrelid = e.tbl::regclass AND a.attnum > 0 AND NOT a.attisdropped
                 AND has_column_privilege(e.role, e.tbl::regclass, a.attname, e.priv)
           GROUP BY e.role, e.tbl, e.priv) x) AS columns,
       (SELECT json_agg(y) FROM (
          SELECT r.role, t.tbl,
                 -- The worker may read the audit log only by audit_id, for an append's RETURNING (Phase 5 11.3): a
                 -- column grant, which has_table_privilege does not see.
                 CASE WHEN r.role = 'ledger_worker' AND t.tbl = 'audit.audit_entries'
                      THEN has_column_privilege(r.role, t.tbl, 'audit_id', 'SELECT')
                      ELSE has_table_privilege(r.role, t.tbl, 'SELECT') END AS sel,
                 has_table_privilege(r.role, t.tbl, 'DELETE') AS del, has_table_privilege(r.role, t.tbl, 'TRUNCATE') AS trunc
            FROM unnest($${params.length + 1}::text[]) AS r(role) CROSS JOIN unnest($${params.length + 2}::text[]) AS t(tbl)) y) AS tables`,
    [...params, roles, tables],
  );
  const row = result.rows[0]!;
  for (const e of EXPECTED) {
    const found = row.columns.find((c) => c.role === e.role && c.tbl === e.table && c.priv === e.privilege);
    const got = [...(found?.cols ?? [])].sort();
    const want = [...e.columns].sort();
    // Column-level or table-level, the effective set of columns must be exactly the expected one.
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      problems.push(`${e.role} ${e.privilege} on ${e.table}: expected [${want.join(', ')}], found [${got.join(', ')}]`);
    }
  }
  for (const t of row.tables) {
    if (!t.sel || t.del || t.trunc) problems.push(`${t.role} on ${t.tbl}: SELECT=${t.sel} DELETE=${t.del} TRUNCATE=${t.trunc}`);
  }
  if (problems.length > 0) {
    throw new Error(`gate: the 3.5 grants are not intact (an earlier test may have died before restoring them):\n${problems.join('\n')}`);
  }
}
