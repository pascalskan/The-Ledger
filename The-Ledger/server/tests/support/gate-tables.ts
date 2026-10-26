/**
 * Drizzle objects for the gate_test tables (see gate-fixtures.ts), for the tests that pass a table to
 * `tenantWhere` / `tenantValues` (G0-08, G0-49). Test-only; the platform's own tables are never imported.
 */
import { pgSchema, text, uuid } from 'drizzle-orm/pg-core';

export const gateTestSchema = pgSchema('gate_test');

/** `probe_state (id uuid primary key, company_id uuid not null, value text)`. */
export const probeState = gateTestSchema.table('probe_state', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  value: text('value'),
});

/** `api_only (id uuid primary key)`: no company column, so it cannot be tenant-scoped. */
export const apiOnly = gateTestSchema.table('api_only', { id: uuid('id').primaryKey() });

/** `unique_probe (value text primary key)`: a duplicate insert gives a 23505 whose detail quotes the value (G0-27(k)). */
export const uniqueProbe = gateTestSchema.table('unique_probe', { value: text('value').primaryKey() });
