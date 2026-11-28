/**
 * G0-40 - Import rules 1-6, 1a and 8-13 (spec 4.8; R2-03, R2-07, R2-18, R3-11, RP-02),
 * the rule-13 allowlist (RB2-01) and the migration lint (RB2-05).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.11 (G0-40), 9.12.
 *
 * Two halves, both unconditional:
 * - The FIXTURE tree (`support/fixtures/boundaries/`): exactly one violation per
 *   planted file, with the rule number, and none for any control.
 * - The REAL tree (`server/`, `migrations/`): no violations, and the scan
 *   demonstrably reached the platform's files and its three migrations.
 *
 * No database is used. All data is synthetic.
 */
import { describe, expect, it } from 'vitest';
import {
  FIXTURES_RELATIVE_ROOT,
  PROCESS_MEMBER_ALLOWLIST,
  RULE_PRECEDENCE,
  analyseSources,
  defaultAppRoot,
  fixturesRoot,
  isTestFile,
  lintMigrationSql,
  scanBoundaries,
  type ScanResult,
} from '../../support/boundary-scanner.ts';
import {
  EXPECTED_CLEAN,
  EXPECTED_RULE_PRECEDENCE,
  EXPECTED_VIOLATIONS,
} from '../../support/fixtures/boundaries/expected.ts';

const keyOf = (v: { file: string; rule: string }): string => `${v.file} :: rule ${v.rule}`;

/** Scans one in-memory file (plus optional others) and returns the rules reported against it. */
const rulesFor = (path: string, text: string, others: Array<{ path: string; text: string }> = []): string[] =>
  analyseSources([{ path, text }, ...others])
    .violations.filter((v) => v.file === path)
    .map((v) => v.rule);

describe('G0-40 boundary scanner - fixture tree', () => {
  const result: ScanResult = scanBoundaries(fixturesRoot());

  it('G0-40(a): reports exactly one violation per planted file, with the right rule, and nothing else', () => {
    const got = result.violations.map(keyOf).sort();
    const expected = EXPECTED_VIOLATIONS.map(keyOf).sort();
    expect(got).toEqual(expected);
    // "exactly one violation per planted file": no file appears twice.
    const files = result.violations.map((v) => v.file);
    expect(new Set(files).size).toBe(files.length);
  });

  it('G0-40(b): every planted file and every control was actually scanned (not vacuous)', () => {
    const scanned = new Set(result.scannedFiles);
    for (const e of EXPECTED_VIOLATIONS) expect(scanned.has(e.file), `planted file not scanned: ${e.file}`).toBe(true);
    for (const c of EXPECTED_CLEAN) expect(scanned.has(c), `control not scanned: ${c}`).toBe(true);
    // The tree is large enough that a scanner which found no files would fail here.
    const plantedSources = EXPECTED_VIOLATIONS.filter((e) => e.rule !== 'migration-lint').length;
    const plantedLint = EXPECTED_VIOLATIONS.filter((e) => e.rule === 'migration-lint').length;
    expect(result.stats.sourceFiles).toBeGreaterThanOrEqual(plantedSources + EXPECTED_CLEAN.filter((c) => c.endsWith('.ts')).length);
    expect(result.stats.migrationFiles).toBe(plantedLint + 1); // one file per refused pattern, plus the passing file
    expect(result.stats.importEdges).toBeGreaterThan(40);
  });

  it('G0-40(c): the controls (exemptions, allowed imports, the passing migration) report nothing', () => {
    const flagged = new Set(result.violations.map((v) => v.file));
    for (const c of EXPECTED_CLEAN) expect(flagged.has(c), `control wrongly reported: ${c}`).toBe(false);
  });

  it('G0-40(d): migration lint reports the pattern each refused fixture plants', () => {
    const lint = result.violations.filter((v) => v.rule === 'migration-lint');
    expect(lint).toHaveLength(EXPECTED_VIOLATIONS.filter((e) => e.rule === 'migration-lint').length);
    for (const v of lint) {
      const expected = EXPECTED_VIOLATIONS.find((e) => e.file === v.file);
      expect(v.pattern, v.file).toBe(expected?.pattern);
    }
  });

  it('G0-40(e): the rule-13 bypasses (RB2-01) are each reported; a text search for process.env would miss most', () => {
    const bypasses = [
      'bypass-node-process.ts', // import { env } from 'node:process'
      'bypass-require.ts', // require('process').env
      'bypass-computed.ts', // process['env']
      'bypass-globalthis.ts', // globalThis.process.env
      'bypass-destructure.ts', // const { env } = process
      'bypass-alias.ts', // const p = process
    ];
    for (const name of bypasses) {
      const hit = result.violations.find((v) => v.file === `server/platform/http/${name}`);
      expect(hit?.rule, name).toBe('13');
    }
  });

  it('G0-40(f): rule-13 test-file boundary - only *.test.ts and server/tests/ are exempt (PM ruling)', () => {
    const rule13 = new Set(result.violations.filter((v) => v.rule === '13').map((v) => v.file));
    // Exempt: a *.test.ts file, and everything under server/tests/.
    expect(rule13.has('server/platform/http/env-in-unit-test.test.ts')).toBe(false);
    expect(rule13.has('server/tests/support/reads-env.ts')).toBe(false);
    // Not exempt: a name that only looks like a test, platform/testing/, and a plain entry point.
    expect(rule13.has('server/platform/foo.test-helpers.ts')).toBe(true);
    expect(rule13.has('server/platform/testing/reads-env.ts')).toBe(true);
    expect(rule13.has('server/index.ts')).toBe(true);
    // The config folder is the one allowed reader, and an entry point using only exit/on is clean.
    expect(rule13.has('server/platform/config/env.ts')).toBe(false);
    expect(rule13.has('server/worker.ts')).toBe(false);
    expect(isTestFile('server/platform/foo.test-helpers.ts')).toBe(false);
    expect(isTestFile('server/platform/testing/index.ts')).toBe(false);
    expect(isTestFile('server/platform/http/a.test.ts')).toBe(true);
    expect(isTestFile('server/tests/support/x.ts')).toBe(true);
  });

  it('G0-40(g): a module file importing the registry is rule 8; no other rule catches it', () => {
    const file = 'server/modules/alpha/application/imports-registry.ts';
    expect(result.violations.filter((v) => v.file === file).map((v) => v.rule)).toEqual(['8']);
  });

  it('G0-40(h): where one construct breaks two rules, only the most specific is reported', () => {
    expect(EXPECTED_RULE_PRECEDENCE).toEqual(['12', '11', '1a', '10', '8', '6', '5', '4', '3', '2', '9', '1', '13']);
    expect([...RULE_PRECEDENCE]).toEqual([...EXPECTED_RULE_PRECEDENCE]);
    // rule 11, not also rule 1
    expect(rulesFor('server/modules/m/api/a.ts', "import { c } from '../../../platform/system/index';\n")).toEqual(['11']);
    // rule 1a, not also rule 1
    expect(rulesFor('server/modules/m/api/a.ts', "import { t } from '../../../platform/testing/index';\n")).toEqual(['1a']);
    // rule 10, not also rule 13
    expect(rulesFor('server/modules/m/api/a.ts', 'export const v = process.env.X;\n')).toEqual(['10']);
    // rule 10 (a driver), not also rule 3 (domain imports a package)
    expect(rulesFor('server/modules/m/domain/a.ts', "import pg from 'pg';\n")).toEqual(['10']);
    // rule 12, not also rule 6 or rule 2
    expect(rulesFor('server/modules/m/api/a.ts', "import { i } from '../application/ports/p.impl';\n")).toEqual(['12']);
    // rule 12 over rule 2: another module's port implementation
    expect(rulesFor('server/modules/m/application/a.ts', "import { i } from '../../other/application/ports/p.impl';\n")).toEqual(['12']);
    // rule 10 over rule 4: application importing a driver
    expect(rulesFor('server/modules/m/application/a.ts', "import pg from 'pg';\n")).toEqual(['10']);
    // rule 8 over rule 2: a platform file importing a module's internals
    expect(rulesFor('server/platform/http/a.ts', "import { x } from '../../modules/m/application/x';\n")).toEqual(['8']);
    // rule 3 over rule 2: domain importing another module's domain
    expect(rulesFor('server/modules/m/domain/a.ts', "import { x } from '../../other/domain/x';\n")).toEqual(['3']);
    // rule 3 over rule 1: domain importing platform internals
    expect(rulesFor('server/modules/m/domain/a.ts', "import { c } from '../../../platform/db/client';\n")).toEqual(['3']);
    // rule 4 over rule 1: application importing express (the layer rule is the specific one)
    expect(rulesFor('server/modules/m/application/a.ts', "import express from 'express';\n")).toEqual(['4']);
    // rule 2 over rule 9: importing another module's internals, in a cycle
    const cycle = [{ path: 'server/modules/other/index.ts', text: "import { m } from '../m/index';\nexport const o = m;\n" }];
    expect(rulesFor('server/modules/m/application/a.ts', "import { x } from '../../other/application/x';\n", cycle)).toEqual(['2']);
    // rule 5 and rule 6 stand alone where nothing outranks them
    expect(rulesFor('server/modules/m/infrastructure/a.ts', "import { x } from '../api/x';\n")).toEqual(['5']);
    expect(rulesFor('server/modules/m/api/a.ts', "import { x } from '../infrastructure/x';\n")).toEqual(['6']);
  });

  it('G0-40(i): the rule-13 member allowlist is the spec one, and a member outside it is reported', () => {
    expect([...PROCESS_MEMBER_ALLOWLIST].sort()).toEqual(
      [
        'exit', 'exitCode', 'on', 'once', 'off', 'pid', 'platform', 'argv', 'hrtime',
        'uptime', 'memoryUsage', 'nextTick', 'stdout', 'stderr', 'version', 'versions', 'cwd', 'kill',
      ].sort(),
    );
    for (const member of PROCESS_MEMBER_ALLOWLIST) {
      expect(rulesFor('server/platform/http/a.ts', `export const v = process.${member};\n`), member).toEqual([]);
    }
    for (const member of ['env', 'binding', 'mainModule', 'getuid', 'config']) {
      expect(rulesFor('server/platform/http/a.ts', `export const v = process.${member};\n`), member).toEqual(['13']);
    }
    // A path that merely contains the word (server/platform/process/) is not the identifier `process`.
    expect(rulesFor('server/platform/http/a.ts', "import { onSignal } from '../process/signals';" + String.fromCharCode(10) + 'export const v = onSignal;' + String.fromCharCode(10))).toEqual([]);
    // sql.raw in module code is refused (rule 10), as one violation.
    expect(rulesFor('server/modules/m/infrastructure/a.ts', "import { sql } from 'drizzle-orm';" + String.fromCharCode(10) + "export const q = sql.raw('select 1');" + String.fromCharCode(10))).toEqual(['10']);
    // Comments, strings and unrelated properties named `process` are not uses of the global.
    expect(
      rulesFor(
        'server/platform/http/a.ts',
        "// process.env\nconst s = 'process.env';\nconst o = { process: 1 };\nexport const v = [s, o.process];\n",
      ),
    ).toEqual([]);
  });
});

describe('G0-40 migration lint - pattern by pattern (RB2-05)', () => {
  const refused: Array<[string, string]> = [
    ['SET session_replication_role = replica;', 'session_replication_role'],
    ['alter table audit.audit_entries disable trigger all;', 'DISABLE TRIGGER on an append-only table'],
    ['ALTER TABLE "audit"."audit_entries" DISABLE TRIGGER x;', 'DISABLE TRIGGER on an append-only table'],
    ['DROP TRIGGER IF EXISTS t ON intelligence.event_log;', 'DROP TRIGGER on an append-only table'],
    ['ALTER ROLE ledger_worker CONNECTION LIMIT 5;', 'ALTER ROLE ledger_*'],
    ["ALTER USER ledger_app PASSWORD 'x';", 'ALTER ROLE ledger_*'],
    ['GRANT pg_read_all_data TO ledger_app;', 'GRANT pg_* (predefined role)'],
    ['CREATE ROLE x SUPERUSER;', 'SUPERUSER'],
    ['CREATE ROLE x BYPASSRLS;', 'BYPASSRLS'],
    ['DELETE FROM intelligence.event_log WHERE true;', 'DML on an append-only table'],
    ['TRUNCATE TABLE ONLY audit.audit_entries;', 'DML on an append-only table'],
    ['update audit.audit_entries set metadata = null;', 'DML on an append-only table'],
  ];
  for (const [sql, pattern] of refused) {
    it(`G0-40(j): refuses ${pattern}: ${sql.slice(0, 48)}`, () => {
      expect(lintMigrationSql(sql)).toContain(pattern);
    });
  }

  it('G0-40(k): passes the statements of 3.5 and migration 0002, and ignores comments', () => {
    const ok = `
      -- SUPERUSER and session_replication_role in a comment never run
      /* ALTER ROLE ledger_app */
      CREATE ROLE r NOSUPERUSER NOBYPASSRLS;
      CREATE TRIGGER audit_entries_no_update_delete BEFORE UPDATE OR DELETE ON audit.audit_entries
        FOR EACH ROW EXECUTE FUNCTION audit.refuse_change();
      CREATE TRIGGER event_log_no_truncate BEFORE TRUNCATE ON intelligence.event_log
        FOR EACH STATEMENT EXECUTE FUNCTION audit.refuse_change();
      GRANT SELECT ON audit.audit_entries TO ledger_runtime;
      GRANT INSERT (company_id) ON audit.audit_entries TO ledger_runtime;
      GRANT UPDATE (status) ON intelligence.event_outbox TO ledger_worker;
      REVOKE UPDATE, DELETE, TRUNCATE ON intelligence.event_log FROM PUBLIC;
      UPDATE intelligence.event_outbox SET status = 'pending';`;
    expect(lintMigrationSql(ok)).toEqual([]);
  });
});

// The real `server/` tree.
describe('G0-40 boundary scanner - real server/ tree', () => {
  it('G0-40(l): the real tree reports no violations, and the scan reached real files', () => {
    const result = scanBoundaries(defaultAppRoot());
    expect(result.violations.map((v) => `${keyOf(v)} (${v.file}:${v.line}) ${v.message}`)).toEqual([]);
    // Not vacuous: the platform's files and its three migrations were read, and the fixtures were not.
    expect(result.scannedFiles).toContain('server/platform/index.ts');
    expect(result.scannedFiles.some((f) => f.startsWith('server/platform/config/'))).toBe(true);
    expect(result.stats.sourceFiles).toBeGreaterThan(20);
    expect(result.stats.migrationFiles).toBeGreaterThanOrEqual(3);
    expect(result.scannedFiles.some((f) => f.startsWith(FIXTURES_RELATIVE_ROOT))).toBe(false);
    // The platform folders that look risky to a text search were scanned and are clean: `process/` (a path, not the
    // identifier `process`) and `testing/` (platform code, so rule 13 applies to it).
    expect(result.scannedFiles.some((f) => f.startsWith('server/platform/process/'))).toBe(true);
    expect(result.scannedFiles.some((f) => f.startsWith('server/platform/testing/'))).toBe(true);
    expect(result.scannedFiles.filter((f) => f.startsWith('migrations/') && f.endsWith('.sql')).length).toBeGreaterThanOrEqual(3);
  });
});
