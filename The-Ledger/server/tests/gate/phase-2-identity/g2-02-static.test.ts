/**
 * G2-02, G2-11 (source half) and G2-114: what can be read from the files.
 * Spec: docs/backend/phases/PHASE-2-identity.md 9.2, PA2-07.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultAppRoot, readBoundaryInputs } from '../../support/boundary-scanner.ts';
import { analysePhase1 } from '../../support/phase1/boundary-rules.ts';
import { SCANNER_FIXTURES } from '../../support/phase1/scanner-fixtures.ts';

const root = defaultAppRoot();
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

/** PA2-07: the five packages, whose types (where they have any) went with them. */
const REMOVED = ['passport', 'passport-local', 'express-session', 'memorystore', 'connect-pg-simple'];
const names = [...REMOVED, ...REMOVED.map((name) => `@types/${name}`)];
const importsRemoved = new RegExp(`(?:from\\s*|import\\s*\\(\\s*|require\\s*\\(\\s*|import\\s+)['"](?:${REMOVED.join('|')})(?:/[^'"]*)?['"]`);

interface Manifest {
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

function sources(folder: string): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.(ts|tsx|mts|js|cjs|mjs)$/.test(entry.name) ? [path] : [];
  });
}

describe('G2-02 packages', () => {
  const manifest = JSON.parse(read('package.json')) as Manifest;
  const all = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies };
  const locked = Object.keys((JSON.parse(read('package-lock.json')) as { packages: Record<string, unknown> }).packages);

  it('G2-02: the five packages and their types are absent from package.json and the lock file', () => {
    expect(names.filter((name) => name in all)).toEqual([]);
    expect(names.filter((name) => locked.some((path) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`)))).toEqual([]);
    // the lock file was read: it holds what is installed
    expect(locked).toContain('node_modules/bcryptjs');
  });

  it('G2-02: bcryptjs is at exactly 3.0.3, with no range and no @types package', () => {
    expect(manifest.dependencies?.bcryptjs).toBe('3.0.3');
    expect(Object.keys(all)).not.toContain('@types/bcryptjs');
    expect(locked.filter((path) => path.endsWith('@types/bcryptjs'))).toEqual([]);
  });

  it('G2-02: nothing under server/ imports a removed package', () => {
    // control: the pattern finds each form of import
    expect([`import x from 'passport';`, `require("express-session")`, `await import('memorystore')`, `import 'passport-local';`].filter((s) => !importsRemoved.test(s))).toEqual([]);
    const files = sources('server').filter((path) => !path.endsWith('phase-2-identity/g2-02-static.test.ts'));
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((path) => importsRemoved.test(read(path)))).toEqual([]);
  });
});

describe('G2-11 no function of the phase is SECURITY DEFINER or changes a setting (the source; G2-04 file has the catalogue)', () => {
  const migrations = (): string[] => readdirSync(join(root, 'migrations')).filter((name) => /^\d{4}_identity_.*\.sql$/.test(name));
  const code = (text: string): string => text.replace(/--(?!>).*$/gm, '');

  it('G2-11: the identity migrations hold no SECURITY DEFINER, set_config or SET statement', () => {
    expect(migrations().length).toBeGreaterThanOrEqual(4);
    for (const name of migrations()) {
      const text = code(read(`migrations/${name}`));
      expect([name, /SECURITY\s+DEFINER/i.test(text), /\bset_config\s*\(/i.test(text), /(?:^|;|\bBEGIN\b|\bTHEN\b|\bELSE\b)\s*SET\s+(?!search_path\b)\w+/im.test(text)]).toEqual([name, false, false, false]);
    }
  });

  it('G2-11: no file of the identity module calls set_config', () => {
    const files = sources('server/modules/identity').filter((path) => !/\.test\.ts$/.test(path));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((path) => /\bset_config\s*\(/i.test(read(path)))).toEqual([]);
  });
});

describe('G2-114 identity/admin.ts is imported by the two scripts only', () => {
  it('G2-114: the real tree, admin.ts in it, has no import of an admin.ts from anywhere else', () => {
    const { sources } = readBoundaryInputs();
    expect(sources.map((s) => s.path)).toEqual(expect.arrayContaining(['server/modules/identity/admin.ts', 'server/scripts/tenant.ts']));
    expect(analysePhase1(sources).filter((v) => ['2', '12', 'P1-admin-import'].includes(v.rule))).toEqual([]);
  });

  const planted = SCANNER_FIXTURES.filter((fixture) => fixture.id.startsWith('SC-19') || /^control-(identity|cli-identity)/.test(fixture.id));

  it('G2-114: both kinds of planted file are in the table', () => {
    expect(planted.filter((fixture) => fixture.rule !== undefined).length).toBeGreaterThanOrEqual(5);
    expect(planted.filter((fixture) => fixture.rule === undefined).length).toBeGreaterThanOrEqual(3);
  });

  it.each(planted.map((fixture) => [fixture.id, fixture] as const))('G2-114: planted %s is judged as the rule says', (_id, fixture) => {
    const rules = analysePhase1([{ path: fixture.path, text: fixture.text }]).map((v) => v.rule);
    expect([...new Set(rules)]).toEqual(fixture.rule === undefined ? [] : [fixture.rule]);
  });

  it('G2-114: the real server/scripts/identity.ts imports admin.ts and passes', () => {
    const script = readBoundaryInputs().sources.filter((s) => s.path === 'server/scripts/identity.ts');
    expect(script).toHaveLength(1);
    expect(script[0]!.text).toMatch(/modules\/identity\/admin/);
    expect(analysePhase1(script).filter((v) => ['2', '12', 'P1-admin-import'].includes(v.rule))).toEqual([]);
  });
});
