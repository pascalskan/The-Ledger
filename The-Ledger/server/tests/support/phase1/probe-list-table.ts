/** `gate_test.probe_list`: rows with a `created_at`, for the test-only list route (G1-67, G1-68). */
import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { OwnerQueryable } from '../gate-fixtures.ts';

export const probeList = pgSchema('gate_test').table('probe_list', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  // A string, so the microseconds survive the round trip through a cursor.
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  value: text('value'),
});

/** Idempotent. Needs `ensureGateFixtures` (the schema) first. */
export async function ensureProbeListTable(owner: OwnerQueryable): Promise<void> {
  await owner.query(
    [
      'CREATE TABLE IF NOT EXISTS gate_test.probe_list (id uuid PRIMARY KEY, company_id uuid NOT NULL, created_at timestamptz NOT NULL, value text)',
      'REVOKE ALL ON gate_test.probe_list FROM PUBLIC',
      'GRANT SELECT, INSERT, UPDATE, DELETE ON gate_test.probe_list TO ledger_runtime',
    ].join(';\n'),
  );
}
