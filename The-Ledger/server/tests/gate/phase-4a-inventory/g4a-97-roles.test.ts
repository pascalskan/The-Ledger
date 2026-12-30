/** Phase 4a gate, G4a-97 (spec 9.2; D-43): who may do what is declared in `domain/access-policy.ts` and nowhere else. */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const moduleDir = join(root, 'server/modules/inventory');

const RULES: Array<[string, RegExp]> = [
  ['a role as a string literal', /(['"`])(ceo|pm)\1/i],
  ['a comparison on .role', /\.role\b\s*[!=]==?|[!=]==?\s*[\w.?]*\.role\b|switch\s*\([^)]*\.role\b|\.(includes|has)\(\s*[\w.?]*\.role\b/],
  ['a list of roles', /\[\s*(['"`])(ceo|pm|worker|client)\1/i],
];
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').replace(/^\s*--.*$/gm, '');
const found = (text: string) => RULES.filter(([, rule]) => rule.test(withoutComments(text))).map(([name]) => name);

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

describe('G4a-97 roles in one place', () => {
  it('G4a-97: the scan itself finds what it looks for', () => {
    for (const bad of [
      "if (actor.role === 'ceo') {}", 'const x = "pm";', 'if (user.role !== wanted) {}', 'if (WHO === ctx.actor.role) {}',
      "const ROLES = ['worker'];", 'switch (actor.role) {}', 'if (ALLOWED.includes(actor.role)) {}', "CHECK (role IN ('ceo'))",
    ]) expect(found(bad), bad).not.toEqual([]);
    for (const good of ['const a = mayWriteOff(ctx.actor);', "// only the 'ceo' may", 'const b = { role: actor.role };']) expect(found(good), good).toEqual([]);
  });

  it('G4a-97: no source file of the module outside the policy, and no migration of its, names a role', () => {
    const sources = (readdirSync(moduleDir, { recursive: true }) as string[])
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'domain/access-policy.ts')
      .map((f) => join(moduleDir, f));
    const migrations = readdirSync(join(root, 'migrations')).filter((f) => /_inventory_.*\.sql$/.test(f)).map((f) => join(root, 'migrations', f));
    expect(sources.length).toBeGreaterThan(10);
    expect(migrations.length).toBeGreaterThanOrEqual(4);
    const bad = [...sources, ...migrations].flatMap((file) => found(readFileSync(file, 'utf8')).map((rule) => `${relative(root, file)}: ${rule}`));
    expect(bad).toEqual([]);
    expect(found(readFileSync(join(moduleDir, 'domain/access-policy.ts'), 'utf8')), 'the policy does name them').not.toEqual([]);
  });

  it('G4a-97: no constraint and no trigger function of `inventory` asks a role', async () => {
    const rows = await h.ownerQuery<{ name: string; text: string }>(
      `SELECT p.proname AS name, p.prosrc AS text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'inventory'
       UNION ALL SELECT c.conname, pg_get_constraintdef(c.oid) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'inventory'
       UNION ALL SELECT t.tgname, pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname = 'inventory' AND NOT t.tgisinternal`,
    );
    expect(rows.rows.length).toBeGreaterThan(20);
    expect(rows.rows.filter((r) => /'(ceo|pm)'|\brole\b|user_roles/i.test(r.text)).map((r) => r.name)).toEqual([]);
  });
});
