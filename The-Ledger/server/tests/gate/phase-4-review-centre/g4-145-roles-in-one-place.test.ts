/**
 * G4-145: who may do what with a direct cost is declared in one place (D-43). Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.5a and 9.6a. Job A1. A scan of source, not of behaviour.
 *
 * Scanned: the direct-cost use case (the files of `application/` named for it), the statement of the router that declares
 * `/direct-costs`, and the migrations of 3.11c. Older code of the module names roles and is not scanned.
 *
 * Red under: a role named in the use case, its route or a line the new migrations add.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../../../..');
const MODULE = join(ROOT, 'server/modules/review_centre');
const ROLES = new Set(['ceo', 'pm']);

const sources = (dir: string) =>
  readdirSync(dir).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts')).map((name) => join(dir, name));
const parse = (path: string) => ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
const walk = (node: ts.Node, see: (n: ts.Node) => void): void => {
  see(node);
  ts.forEachChild(node, (child) => walk(child, see));
};

/** `x.role`, `x?.role`, `x['role']`. */
const isRole = (n: ts.Node): boolean =>
  (ts.isPropertyAccessExpression(n) && n.name.text === 'role') ||
  (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && n.argumentExpression.text === 'role');
const COMPARES = new Set([
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** A role literal (a list of them is made of these), and a comparison or membership test on `.role`. */
function named(root: ts.Node): string[] {
  const found: string[] = [];
  walk(root, (n) => {
    const bad =
      (ts.isStringLiteralLike(n) && ROLES.has(n.text)) ||
      (ts.isBinaryExpression(n) && COMPARES.has(n.operatorToken.kind) && (isRole(n.left) || isRole(n.right))) ||
      (ts.isSwitchStatement(n) && isRole(n.expression)) ||
      (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['includes', 'has'].includes(n.expression.name.text) &&
        n.arguments.some(isRole));
    if (bad) found.push(n.getText());
  });
  return found;
}

/** A list of roles taken from anywhere but `access-policy.ts` is a list of roles all the same. */
function rolesImported(file: ts.SourceFile): string[] {
  return file.statements.filter(ts.isImportDeclaration).flatMap((s) => {
    const from = (s.moduleSpecifier as ts.StringLiteral).text;
    const bindings = s.importClause?.namedBindings;
    if (from.includes('access-policy') || bindings === undefined || !ts.isNamedImports(bindings)) return [];
    return bindings.elements.filter((e) => !e.isTypeOnly && !s.importClause!.isTypeOnly && /ROLES\b|Roles$/.test(e.name.text)).map((e) => e.name.text);
  });
}

/** `[local name, module]` of each named import. */
function importsOf(file: ts.SourceFile): Array<[string, string]> {
  return file.statements.filter(ts.isImportDeclaration).flatMap((s) => {
    const bindings = s.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) return [];
    return bindings.elements.map((e): [string, string] => [e.name.text, (s.moduleSpecifier as ts.StringLiteral).text]);
  });
}
function fromAccessPolicy(importer: string, from: string, name: string): boolean {
  if (from.endsWith('access-policy')) return true;
  if (!from.startsWith('.')) return false;
  return importsOf(parse(resolve(importer, '..', `${from}.ts`))).some(([n, source]) => n === name && source.endsWith('access-policy'));
}

describe('G4-145 D-43, one place', () => {
  it('G4-145: the direct-cost use case names no role and asks access-policy', () => {
    const files = sources(join(MODULE, 'application')).filter((path) => /direct/i.test(path.slice(path.lastIndexOf('application'))));
    expect(files.length, 'no use case file of direct costs found').toBeGreaterThan(0);
    const trees = files.map(parse);
    expect(trees.flatMap((t) => [...named(t), ...rolesImported(t)])).toEqual([]);
    expect(trees.some((t) => t.statements.some((s) => ts.isImportDeclaration(s) && (s.moduleSpecifier as ts.StringLiteral).text.includes('access-policy'))))
      .toBe(true);
  });

  it('G4-145: the lines that declare the route name no role', () => {
    const declarations: ts.CallExpression[] = [];
    for (const tree of sources(join(MODULE, 'api')).map(parse)) {
      walk(tree, (n) => {
        if (ts.isCallExpression(n) && n.arguments.some((a) => ts.isStringLiteralLike(a) && a.text === '/direct-costs')) declarations.push(n);
      });
    }
    expect(declarations.length, 'no declaration of /direct-costs found').toBeGreaterThan(0);
    expect(declarations.flatMap(named)).toEqual([]);
    // `router.ts` builds these three from role lists of its own: passing one is naming a list of roles by another name.
    const older = declarations.flatMap((call) =>
      call.arguments.filter((a) => ts.isIdentifier(a) && ['managers', 'anyone', 'ceoOnly'].includes(a.text)).map((a) => a.getText()));
    expect(older).toEqual([]);
    // What the route takes its roles from must come from `access-policy.ts`, directly or handed on by the use case
    // (`api/` asks the application, never the domain).
    const traced = declarations.flatMap((call) => {
      const used = new Set<string>();
      call.arguments.forEach((a) => walk(a, (n) => void (ts.isIdentifier(n) && used.add(n.text))));
      const router = call.getSourceFile();
      return importsOf(router).filter(([name, from]) => used.has(name) && fromAccessPolicy(router.fileName, from, name)).map(([name]) => name);
    });
    expect(traced.length, 'the route asks nothing of access-policy').toBeGreaterThan(0);
  });

  it('G4-145: the migrations of 3.11c add no line that names a role', () => {
    const dir = join(ROOT, 'migrations');
    const all = readdirSync(dir).filter((name) => /^\d{4}_.*\.sql$/.test(name)).sort();
    const lines = (name: string) =>
      readFileSync(join(dir, name), 'utf8').split(/\r?\n/).map((l) => l.replace(/--.*$/, '').trim()).filter((l) => /'(ceo|pm)'/i.test(l));
    const added = all.filter((name) => Number(name.slice(0, 4)) > 47 && /^\d{4}_review_/.test(name) && /is_direct|direct_reason|gross_value/.test(readFileSync(join(dir, name), 'utf8')));
    expect(added.length, 'no migration of 3.11c found').toBeGreaterThan(0);
    // A function replaced "from its latest text" (3.11c) carries the older rule of a re-entry with it, which names a
    // role (0043). That line is not added by D-47 or D-48: each such line may be carried once per replacement.
    const inherited = lines('0043_review_reentry_rules.sql');
    for (const name of added) {
      const left = [...inherited];
      const fresh = lines(name).filter((line) => {
        const at = left.indexOf(line);
        if (at >= 0) left.splice(at, 1);
        return at < 0;
      });
      expect([name, fresh]).toEqual([name, []]);
    }
  });
});
