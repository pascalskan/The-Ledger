/**
 * Gate fixtures: the test-only schema `gate_test` (spec §9.1, "Who builds the
 * harness"; owned by the test engineer).
 *
 * `ensureGateFixtures(owner)` is idempotent and is called in each gate file's
 * `beforeAll` through the OWNER client from `server/platform/testing/`. The
 * test-database rebuild drops `gate_test` at the start of every run (§4.6), so
 * the schema never outlives a run and is never part of a migration.
 *
 * Tables (names, columns and grants are the spec's, exactly):
 *
 *   probe_state        (id uuid pk, company_id uuid not null, value text)   -> ledger_runtime
 *   subscriber_effects (subscriber text, effect_key uuid, pk both)          -> ledger_runtime
 *   api_only           (id uuid pk)                                         -> ledger_app ONLY (G0-25)
 *   unique_probe       (value text pk)                                      -> ledger_runtime (G0-27(k))
 *
 * Grant notes:
 * - `ledger_runtime` gets schema USAGE, so `ledger_worker` can reach the schema
 *   through its membership. G0-25's refused insert into `api_only` is therefore
 *   a TABLE-level refusal, not a schema-level one; G0-25 asserts both facts
 *   (`has_schema_privilege` true, `has_table_privilege` false) so the refusal
 *   cannot be produced by the wrong cause.
 * - `api_only` is granted to `ledger_app` and nobody else, and PUBLIC holds
 *   nothing on any of the four tables or on the schema.
 * - Every grant is idempotent, so a later file's `beforeAll` restores any
 *   grant an earlier file changed and failed to put back.
 *
 * The only thing taken from the platform is the shape of the owner client: any
 * object with a node-postgres style `query(text, values?)` works (a `pg.Client`,
 * a pooled client or the platform's owner wrapper).
 */

export interface OwnerQueryable {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

export const GATE_SCHEMA = 'gate_test';

export const GATE_TABLES = ['probe_state', 'subscriber_effects', 'api_only', 'unique_probe'] as const;
export type GateTable = (typeof GATE_TABLES)[number];

/** `gate_test.<table>`, for use inside SQL text (names are constants, never input). */
export const gateTable = (table: GateTable): string => `${GATE_SCHEMA}.${table}`;

/** The statements `ensureGateFixtures` runs, in order. Exported so a test can read them. */
export const GATE_FIXTURE_STATEMENTS: readonly string[] = Object.freeze([
  `CREATE SCHEMA IF NOT EXISTS ${GATE_SCHEMA}`,
  `REVOKE ALL ON SCHEMA ${GATE_SCHEMA} FROM PUBLIC`,
  `GRANT USAGE ON SCHEMA ${GATE_SCHEMA} TO ledger_runtime`,

  `CREATE TABLE IF NOT EXISTS ${GATE_SCHEMA}.probe_state (
     id         uuid PRIMARY KEY,
     company_id uuid NOT NULL,
     value      text
   )`,
  `CREATE TABLE IF NOT EXISTS ${GATE_SCHEMA}.subscriber_effects (
     subscriber text NOT NULL,
     effect_key uuid NOT NULL,
     PRIMARY KEY (subscriber, effect_key)
   )`,
  `CREATE TABLE IF NOT EXISTS ${GATE_SCHEMA}.api_only (
     id uuid PRIMARY KEY
   )`,
  `CREATE TABLE IF NOT EXISTS ${GATE_SCHEMA}.unique_probe (
     value text PRIMARY KEY
   )`,

  `REVOKE ALL ON ${GATE_SCHEMA}.probe_state, ${GATE_SCHEMA}.subscriber_effects,
                 ${GATE_SCHEMA}.api_only, ${GATE_SCHEMA}.unique_probe FROM PUBLIC`,
  `GRANT SELECT, INSERT, UPDATE, DELETE ON ${GATE_SCHEMA}.probe_state TO ledger_runtime`,
  `GRANT SELECT, INSERT, UPDATE, DELETE ON ${GATE_SCHEMA}.subscriber_effects TO ledger_runtime`,
  `GRANT SELECT, INSERT, UPDATE, DELETE ON ${GATE_SCHEMA}.unique_probe TO ledger_runtime`,
  // API-only: ledger_app and nobody else. Neither ledger_runtime nor ledger_worker may ever hold it.
  `GRANT SELECT, INSERT ON ${GATE_SCHEMA}.api_only TO ledger_app`,
]);

/** Creates `gate_test` and its four tables with their grants. Idempotent. Call with the owner client. */
export async function ensureGateFixtures(owner: OwnerQueryable): Promise<void> {
  for (const statement of GATE_FIXTURE_STATEMENTS) {
    await owner.query(statement);
  }
}

/** Removes every row from the four tables (owner client), for tests that want a clean slate within a file. */
export async function clearGateTables(owner: OwnerQueryable): Promise<void> {
  await owner.query(
    `TRUNCATE ${GATE_SCHEMA}.probe_state, ${GATE_SCHEMA}.subscriber_effects, ${GATE_SCHEMA}.api_only, ${GATE_SCHEMA}.unique_probe`,
  );
}
