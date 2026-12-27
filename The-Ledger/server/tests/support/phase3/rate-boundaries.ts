/**
 * The rate boundary rules (spec docs/backend/phases/PHASE-3-operational.md 4.4 item 2, gate row G3-14), on top of the
 * Phase 0 scanner. Money exists in three tables; these rules say who may reach the code that reads them.
 *
 *  R14a  `domain/rate-repository.ts` is imported, `import type` included, only by `RATE_REPOSITORY_IMPORTERS`,
 *        by `infrastructure/rate-repository.ts` and by `dependencies.ts`; no other file declares `RateRepository`.
 *  R14b  `infrastructure/rate-repository.ts` is imported only by `dependencies.ts`.
 *  R14c  `createSharedDependencies` does not refer to the rate repository, by any name it is imported or held under.
 *  R14d  only `infrastructure/rate-repository.ts` and `infrastructure/schema.ts` refer to the three money table objects,
 *        or name `operational.worker_rates`, `operational.job_worker_rates` or `operational.rate_requests` in SQL.
 *
 * R14a and R14b also refuse a re-export by any file: it would let an unlisted file import what the list withholds.
 * Test files (`*.test.ts` and everything under `server/tests/`) are exempt.
 *
 * Not followed (4.4: checked at review): the hand-off of the repository inside `dependencies.ts`.
 */
import ts from 'typescript';
import { collectImports, isTestFile, resolveLocal, type SourceInput } from '../boundary-scanner.ts';
import { MONEY_TABLES } from './schema.ts';

const MODULE = 'server/modules/operational';

/** 4.4, the table of application files (plan v1.0, f8b9084). */
export const RATE_REPOSITORY_IMPORTERS: readonly string[] = [
  'application/worker-view.ts',
  'application/assignment-view.ts',
  'application/worker-rate-service.ts',
  'application/assignment-rate-service.ts',
  'application/request-service.ts',
  'application/held-hours-view.ts',
  'application/shift-end.ts',
  'application/shift-record.ts',
  'application/reactivation-view.ts',
].map((file) => `${MODULE}/${file}`);

export const RATE_FILES = {
  domain: `${MODULE}/domain/rate-repository.ts`,
  infrastructure: `${MODULE}/infrastructure/rate-repository.ts`,
  schema: `${MODULE}/infrastructure/schema.ts`,
  dependencies: `${MODULE}/dependencies.ts`,
} as const;

const SHARED_BUILDER = 'createSharedDependencies';
const SQL_NAME = new RegExp(String.raw`(?<![\w])"?operational"?\s*\.\s*"?(?:${MONEY_TABLES.join('|')})(?![\w])`, 'i');
const REPOSITORY_NAME = /rate_?repositor/i;

export type RateRule = 'R14a' | 'R14b' | 'R14c' | 'R14d';

export interface RateViolation {
  readonly rule: RateRule;
  readonly file: string;
  readonly line: number;
}

const bare = (path: string): string => path.replace(/\.ts$/, '');
const parse = (source: SourceInput): ts.SourceFile => ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true);

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** The names under which `schema.ts` declares the money tables, read from the declarations: the spec names no object. */
export function rateTableObjects(sources: readonly SourceInput[]): string[] {
  const schema = sources.find((s) => s.path === RATE_FILES.schema);
  if (schema === undefined) return [];
  const names: string[] = [];
  walk(parse(schema), (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.initializer === undefined) return;
    let declares = false;
    walk(node.initializer, (inner) => {
      if (ts.isCallExpression(inner) && inner.arguments[0] && ts.isStringLiteralLike(inner.arguments[0])) {
        declares ||= MONEY_TABLES.includes(inner.arguments[0].text);
      }
    });
    if (declares) names.push(node.name.text);
  });
  return names;
}

interface Bindings {
  /** Local name to the name exported by the target. */
  readonly named: Map<string, string>;
  readonly namespaces: Set<string>;
}

/** What a file binds from one target, by static import. */
function bindingsFrom(path: string, sf: ts.SourceFile, target: string): Bindings {
  const out: Bindings = { named: new Map(), namespaces: new Set() };
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
    if (resolveLocal(path, statement.moduleSpecifier.text) !== target) continue;
    const clause = statement.importClause;
    if (clause?.name) out.named.set(clause.name.text, 'default');
    if (clause?.namedBindings) {
      if (ts.isNamespaceImport(clause.namedBindings)) out.namespaces.add(clause.namedBindings.name.text);
      else for (const el of clause.namedBindings.elements) out.named.set(el.name.text, (el.propertyName ?? el.name).text);
    }
  }
  return out;
}

function violationsOf(source: SourceInput, tables: readonly string[]): RateViolation[] {
  const { path } = source;
  const sf = parse(source);
  const out: RateViolation[] = [];
  const add = (rule: RateRule, line: number): void => void out.push({ rule, file: path, line });
  const at = (rule: RateRule, node: ts.Node): void => add(rule, sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);

  // R14a, R14b: imports of the two files.
  const targets: Array<{ rule: RateRule; file: string; may: readonly string[] }> = [
    { rule: 'R14a', file: bare(RATE_FILES.domain), may: [...RATE_REPOSITORY_IMPORTERS, RATE_FILES.infrastructure, RATE_FILES.dependencies] },
    { rule: 'R14b', file: bare(RATE_FILES.infrastructure), may: [RATE_FILES.dependencies] },
  ];
  for (const imported of collectImports(sf)) {
    const local = resolveLocal(path, imported.spec);
    for (const { rule, file, may } of targets) {
      if (local === file && (imported.kind === 'reexport' || !may.includes(path))) add(rule, imported.line);
    }
  }
  // `import { x } from <rate file>; export { x }` is a re-export too.
  for (const { rule, file } of targets) {
    const bound = bindingsFrom(path, sf, file);
    for (const statement of sf.statements) {
      if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
      for (const el of statement.exportClause.elements) {
        const name = (el.propertyName ?? el.name).text;
        if (bound.named.has(name) || bound.namespaces.has(name)) at(rule, el);
      }
    }
  }
  // R14a: the interface lives in its own file.
  if (path !== RATE_FILES.domain) {
    walk(sf, (node) => {
      if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && node.name.text === 'RateRepository') at('R14a', node);
    });
  }

  if (path === RATE_FILES.dependencies) checkSharedBuilder(sf, path, at, add);

  // R14d.
  if (path === RATE_FILES.schema || path === RATE_FILES.infrastructure) return out;
  const schema = bare(RATE_FILES.schema);
  const fromSchema = bindingsFrom(path, sf, schema);
  // `export * from './schema'`, or a rate table by name, hands the tables on; another table's re-export does not.
  for (const statement of sf.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
    if (resolveLocal(path, statement.moduleSpecifier.text) !== schema) continue;
    const clause = statement.exportClause;
    if (clause === undefined || !ts.isNamedExports(clause)) at('R14d', statement);
    else if (clause.elements.some((el) => tables.includes((el.propertyName ?? el.name).text))) at('R14d', statement);
  }
  for (const imported of collectImports(sf)) {
    if ((imported.kind === 'dynamic' || imported.kind === 'require') && resolveLocal(path, imported.spec) === schema) add('R14d', imported.line);
  }
  walk(sf, (node) => {
    if (ts.isImportSpecifier(node) && tables.includes((node.propertyName ?? node.name).text) && fromSchema.named.has(node.name.text)) at('R14d', node);
    if (ts.isIdentifier(node) && fromSchema.namespaces.has(node.text) && !ts.isNamespaceImport(node.parent)) {
      const parent = node.parent;
      // `schema.jobs` is fine; a rate table, or the namespace handed on whole, is not.
      const member = ts.isPropertyAccessExpression(parent) && parent.expression === node
        ? parent.name.text
        : ts.isQualifiedName(parent) && parent.left === node ? parent.right.text : undefined;
      if (member === undefined || tables.includes(member)) at('R14d', node);
    }
    const text = ts.isStringLiteralLike(node)
      ? node.text
      : ts.isTemplateExpression(node)
        ? [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('?')
        : undefined;
    if (text !== undefined && SQL_NAME.test(text)) at('R14d', node);
    // A second definition of the same table: `.table('worker_rates', ...)`.
    if (
      ts.isCallExpression(node) && /(^|\.)(table|pgTable)$/.test(node.expression.getText(sf)) &&
      node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) && MONEY_TABLES.includes(node.arguments[0].text)
    ) at('R14d', node);
  });
  return out;
}

function checkSharedBuilder(sf: ts.SourceFile, path: string, at: (rule: RateRule, node: ts.Node) => void, add: (rule: RateRule, line: number) => void): void {
  let builder: ts.Node | undefined;
  walk(sf, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === SHARED_BUILDER) builder = node;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === SHARED_BUILDER) builder = node;
  });
  // Without the function the rule would check nothing, so a rename is a violation.
  if (builder === undefined) return add('R14c', 1);

  const held = new Set<string>();
  for (const file of [RATE_FILES.domain, RATE_FILES.infrastructure]) {
    const bound = bindingsFrom(path, sf, bare(file));
    for (const name of [...bound.named.keys(), ...bound.namespaces]) held.add(name);
  }
  const refers = (node: ts.Node): boolean => {
    let found = false;
    walk(node, (inner) => {
      if (ts.isIdentifier(inner) && (held.has(inner.text) || REPOSITORY_NAME.test(inner.text))) found = true;
    });
    return found;
  };
  // Whatever is made from the import outside the builder is the rate repository too.
  for (let size = -1; size !== held.size; ) {
    size = held.size;
    walk(sf, (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text !== SHARED_BUILDER && node.initializer && refers(node.initializer)) {
        // A function that only receives it (the composition) holds nothing: its body is not its value.
        if (!ts.isArrowFunction(node.initializer) && !ts.isFunctionExpression(node.initializer)) held.add(node.name.text);
      }
      // A declared function that names it hands it to whoever calls it.
      if (ts.isFunctionDeclaration(node) && node.name && node.name.text !== SHARED_BUILDER && node.body && refers(node.body)) held.add(node.name.text);
    });
  }
  walk(builder, (node) => {
    if (ts.isIdentifier(node) && (held.has(node.text) || REPOSITORY_NAME.test(node.text))) at('R14c', node);
  });
}

/** The violations of R14a to R14d in the sources. Test files are exempt. */
export function analyseRateBoundaries(sources: readonly SourceInput[]): RateViolation[] {
  const tables = rateTableObjects(sources);
  return sources.filter((s) => s.path.startsWith('server/') && !isTestFile(s.path)).flatMap((s) => violationsOf(s, tables));
}
