/**
 * G5-88: who may do what is declared in `domain/access-policy.ts` alone (D-43; spec docs/backend/phases/
 * PHASE-5-financial-normalization.md 4.3, 9.4). A scan of the module's source, its migrations and the database's own
 * rules. It grows with each part's files.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h?.close();
});

const ROOT = resolve(fileURLToPath(import.meta.url), '../../../../..');
const MODULE = join(ROOT, 'server/modules/financial_normalization');
const ROLES = new Set(['ceo', 'pm']);

const isRole = (n: ts.Node): boolean =>
  (ts.isPropertyAccessExpression(n) && n.name.text === 'role') ||
  (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && n.argumentExpression.text === 'role');
const COMPARES = new Set([
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** A role literal (a constant list of roles is made of these), and a comparison or membership test on `.role`. */
function named(source: string): string[] {
  const found: string[] = [];
  const see = (n: ts.Node): void => {
    const bad =
      (ts.isStringLiteralLike(n) && ROLES.has(n.text)) ||
      (ts.isBinaryExpression(n) && COMPARES.has(n.operatorToken.kind) && (isRole(n.left) || isRole(n.right))) ||
      (ts.isSwitchStatement(n) && isRole(n.expression)) ||
      (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['includes', 'has'].includes(n.expression.name.text) &&
        n.arguments.some(isRole));
    if (bad) found.push(n.getText());
    ts.forEachChild(n, see);
  };
  see(ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, true));
  return found;
}
const sqlNames = (sql: string) => sql.replace(/--.*$/gm, '').match(/'(ceo|pm)'/gi) ?? [];

describe('G5-88 D-43, one place', () => {
  it('G5-88: the scan finds a role named in any of these ways, and not `pm_closed`', () => {
    for (const source of ["const a = ['ceo'];", 'if (actor.role !== other) {}', 'switch (actor["role"]) {}', 'list.includes(actor.role);']) {
      expect([source, named(source).length > 0]).toEqual([source, true]);
    }
    expect(named("const a = { pm_closed: 'pm_closed', role: actor.role };")).toEqual([]);
    expect(sqlNames("CHECK (x IN ('ceo'))")).toHaveLength(1);
  });

  it('G5-88: outside `domain/access-policy.ts` and the tests the module names no role', () => {
    expect(existsSync(MODULE), 'no module financial_normalization').toBe(true);
    const files = (readdirSync(MODULE, { recursive: true }) as string[])
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'domain/access-policy.ts' && !f.includes('node_modules'));
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((f) => named(readFileSync(join(MODULE, f), 'utf8')).map((n) => `${f}: ${n}`))).toEqual([]);
  });

  it('G5-88: the migrations of `financial` name no role', () => {
    const dir = join(ROOT, 'migrations');
    const mine = readdirSync(dir).filter((f) => f.endsWith('.sql'))
      .filter((f) => /financial/.test(f) || /\bfinancial\./.test(readFileSync(join(dir, f), 'utf8')) || /"financial"\./.test(readFileSync(join(dir, f), 'utf8')));
    expect(mine.length, 'no migration of financial').toBeGreaterThan(0);
    expect(mine.flatMap((f) => sqlNames(readFileSync(join(dir, f), 'utf8')).map((n) => `${f}: ${n}`))).toEqual([]);
  });

  it('G5-88: no constraint or trigger function of `financial` names a role', async () => {
    const found = await h.ownerQuery<{ name: string; text: string }>(
      `SELECT c.conname AS name, pg_get_constraintdef(c.oid) AS text FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'financial'
       UNION ALL SELECT p.proname, p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'financial'`,
    );
    expect(found.rows.length).toBeGreaterThan(0);
    expect(found.rows.filter((r) => sqlNames(r.text).length > 0).map((r) => r.name)).toEqual([]);
  });
});
