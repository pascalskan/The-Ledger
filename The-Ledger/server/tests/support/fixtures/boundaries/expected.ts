/**
 * What the boundary scanner must report on the fixture tree (G0-40).
 *
 * Written from the specification (§4.8 rules, §3.6 lint), not from the scanner:
 * one violation per planted file, with the rule number. Every other source file
 * and migration in the tree is a control that must NOT be reported, so a scanner
 * that flags too much fails as surely as one that flags too little.
 *
 * Paths are relative to the fixture root and have no `.fixture` suffix.
 *
 * One violation is reported per construct, the most specific rule first
 * (PM ruling on d39cac8): 12, 11, 1a, 10, 8, 6, 5, 4, 3, 2, 9, 1, 13. So a
 * module importing `platform/system` is rule 11 and not also rule 1, and a
 * module reading `process.env` is rule 10 and not also rule 13. The gate file
 * asserts this order against the scanner's `RULE_PRECEDENCE`.
 */
export const EXPECTED_RULE_PRECEDENCE: readonly string[] = ['12', '11', '1a', '10', '8', '6', '5', '4', '3', '2', '9', '1', '13'];
export interface ExpectedViolation {
  readonly file: string;
  readonly rule: string;
  /** For migration lint: the pattern the file plants. */
  readonly pattern?: string;
}

const m = (file: string, rule: string): ExpectedViolation => ({ file, rule });
const lint = (name: string, pattern: string): ExpectedViolation => ({
  file: `migrations/fail-${name}.sql`,
  rule: 'migration-lint',
  pattern,
});

export const EXPECTED_VIOLATIONS: readonly ExpectedViolation[] = [
  // Rules 1–6
  m('server/modules/alpha/infrastructure/uses-db-client.ts', '1'),
  m('server/modules/alpha/application/reaches-into-beta.ts', '2'),
  m('server/modules/alpha/domain/imports-drizzle.ts', '3'),
  m('server/modules/alpha/domain/imports-platform-index.ts', '3'),
  m('server/modules/alpha/domain/imports-node-builtin.ts', '3'),
  m('server/modules/alpha/application/imports-express.ts', '4'),
  m('server/modules/alpha/infrastructure/imports-application.ts', '5'),
  m('server/modules/alpha/api/imports-domain.ts', '6'),
  // Rule 1a
  m('server/platform/http/imports-testing.ts', '1a'),
  m('server/platform/http/imports-support.ts', '1a'),
  // Rules 8 and 9
  m('server/platform/events/imports-module.ts', '8'),
  m('server/static.ts', '8'),
  // A module file importing the registry: not rule 2 (the registry is not inside a module) and not
  // rule 9 (no cycle), so rule 8 is what catches it.
  m('server/modules/alpha/application/imports-registry.ts', '8'),
  m('server/modules/cyca/index.ts', '9'),
  m('server/modules/cycb/index.ts', '9'),
  // Rule 10
  m('server/modules/alpha/infrastructure/imports-pg.ts', '10'),
  m('server/modules/alpha/infrastructure/imports-node-postgres.ts', '10'),
  m('server/modules/alpha/infrastructure/reads-env.ts', '10'),
  m('server/modules/alpha/infrastructure/names-audit-table.ts', '10'),
  m('server/modules/alpha/infrastructure/declares-audit-schema.ts', '10'),
  m('server/modules/alpha/infrastructure/savepoint-in-sql.ts', '10'),
  m('server/modules/alpha/infrastructure/uses-sql-raw.ts', '10'), // PM ruling after the platform review
  m('server/modules/alpha/infrastructure/sql-rollback.ts', '10'),
  m('server/modules/alpha/infrastructure/sql-commit.ts', '10'),
  m('server/modules/alpha/infrastructure/sql-begin.ts', '10'),
  m('server/modules/alpha/infrastructure/sql-set-role.ts', '10'),
  m('server/modules/alpha/infrastructure/sql-set-session-authorization.ts', '10'),
  m('server/modules/alpha/infrastructure/sql-set-config.ts', '10'),
  m('server/modules/alpha/infrastructure/names-event-outbox.ts', '10'),
  m('server/modules/alpha/infrastructure/names-event-log.ts', '10'),
  m('server/modules/alpha/infrastructure/declares-intelligence-schema.ts', '10'),
  m('server/modules/intelligence/infrastructure/names-event-outbox.ts', '10'),
  // Rules 11 and 12
  m('server/modules/alpha/infrastructure/imports-system.ts', '11'),
  m('server/modules/alpha/api/routes-import-impl.ts', '12'),
  m('server/modules/alpha/index.ts', '12'),
  // Rule 13: plain reads, the five bypasses and an alias (RB2-01), and the test-file boundary
  m('server/platform/http/reads-env.ts', '13'),
  m('server/index.ts', '13'),
  m('server/platform/http/bypass-node-process.ts', '13'),
  m('server/platform/http/bypass-require.ts', '13'),
  m('server/platform/http/bypass-computed.ts', '13'),
  m('server/platform/http/bypass-globalthis.ts', '13'),
  m('server/platform/http/bypass-destructure.ts', '13'),
  m('server/platform/http/bypass-alias.ts', '13'),
  m('server/platform/foo.test-helpers.ts', '13'), // named like a test, is not one
  m('server/platform/testing/reads-env.ts', '13'), // platform/testing/ is platform code
  // Migration lint (RB2-05): one file per refused pattern
  lint('session-replication-role', 'session_replication_role'),
  lint('disable-trigger-audit_entries', 'DISABLE TRIGGER on an append-only table'),
  lint('disable-trigger-event_log', 'DISABLE TRIGGER on an append-only table'),
  lint('drop-trigger-audit_entries', 'DROP TRIGGER on an append-only table'),
  lint('drop-trigger-event_log', 'DROP TRIGGER on an append-only table'),
  lint('alter-role-ledger-app', 'ALTER ROLE ledger_*'),
  lint('grant-pg-write-all-data', 'GRANT pg_* (predefined role)'),
  lint('superuser', 'SUPERUSER'),
  lint('bypassrls', 'BYPASSRLS'),
  ...['audit_entries', 'event_log'].flatMap((t) =>
    ['insert', 'update', 'delete', 'truncate'].map((verb) => lint(`${verb}-${t}`, 'DML on an append-only table')),
  ),
];

/** Controls: scanned, and required to be clean. A sample is enough to prove the scan reached them. */
export const EXPECTED_CLEAN: readonly string[] = [
  'server/platform/config/env.ts',
  'server/platform/testing/global-setup.ts',
  'server/platform/http/uses-system.ts',
  'server/platform/http/env-in-unit-test.test.ts',
  'server/tests/support/reads-env.ts',
  'server/tests/gate/uses-testing.test.ts',
  'server/scripts/provision.ts',
  'server/worker.ts',
  'server/modules/registry.ts',
  'server/modules/delta/index.ts',
  'server/modules/delta/application/ports/port.impl.ts',
  'server/modules/delta/application/service.ts',
  'server/modules/delta/infrastructure/repo.ts',
  'server/modules/intelligence/infrastructure/schema.ts',
  'migrations/pass-clean.sql',
];
