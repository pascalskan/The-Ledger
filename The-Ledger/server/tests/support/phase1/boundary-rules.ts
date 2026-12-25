/**
 * The Phase 1 boundary rules (spec G1-24), added on top of the Phase 0 scanner: `analysePhase1` reports the Phase 0
 * violations and then the Phase 1 ones. A line the Phase 0 scanner already reports is not reported twice.
 *
 * One allowance wider than the spec's sentence: any `server/platform/**` file may refer to `buildRegistries` (the
 * API, the worker and the testing surface do; SC-18 is about non-platform files). `openScriptRuntime` and the
 * `'script'` process kind are limited, as written, to `platform/system/`, `platform/registry/` and the CLI.
 * Test files may import a module's `index.ts`, and the tenant module's `admin.ts` (G1-23); nothing else of it.
 */
import { posix } from 'node:path';
import ts from 'typescript';
import { analyseSources, isTestFile, type SourceInput } from '../boundary-scanner.ts';

export type Phase1Rule =
  | 'P1-cli-literal'
  | 'P1-script-context'
  | 'P1-admin-import'
  | 'P1-script-import'
  | 'P1-script-sql'
  | 'P1-cli-environment'
  | 'P1-runner-reset'
  | 'P1-runtime-reference';

export interface Phase1Violation {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
}

const CLI = 'server/scripts/tenant.ts';
const ADMIN = 'server/modules/tenant/admin';
const DRIVER_OR_ORM = /^(pg|pg-.+|postgres|drizzle-orm)(\/.*)?$/;
// SQL by statement SHAPE, in any case, so that English ("select a plan from the list") is not SQL.
const COLUMN = String.raw`(?:\*|[\w."?]+(?:\([^)]*\))?(?:\s+as\s+\w+)?)`;
const SQL_SHAPES: readonly RegExp[] = [
  new RegExp(String.raw`\bselect\s+(?:distinct\s+)?${COLUMN}(?:\s*,\s*${COLUMN})*\s+from\s+["a-z_?]`, 'i'),
  /\binsert\s+into\s+[\w."?]+\s*(?:\(|values\b|select\b)/i,
  /\bupdate\s+(?:only\s+)?[\w."?]+(?:\s+(?:as\s+)?\w+)?\s+set\s+[\w"?]+\s*=/i,
  /\bdelete\s+from\s+[\w."?]+\s*(?:$|;|where\b|returning\b)/i,
  /^\s*truncate\s+(?:table\s+)?(?:only\s+)?[\w."?]+(?:\s+restart\s+identity)?(?:\s+cascade)?\s*;?\s*$/i,
];
// The upper-case keywords of SQL as this code base writes it, whatever the shape around them.
const SQL_UPPER = /\b(SELECT\s|INSERT\s+INTO\s|UPDATE\s+\S+\s+SET\s|DELETE\s+FROM\s|TRUNCATE\s)/;
const isSql = (text: string): boolean => SQL_UPPER.test(text) || SQL_SHAPES.some((shape) => shape.test(text));

function target(importer: string, spec: string): string | undefined {
  if (!spec.startsWith('.') && !spec.startsWith('server/')) return undefined;
  const path = spec.startsWith('.') ? posix.normalize(posix.join(posix.dirname(importer), spec)) : spec;
  const bare = path.replace(/\.(?:[cm]?[tj]sx?)$/, '').replace(/\/$/, '');
  return bare === 'server/platform' || bare === 'server/platform/system' || /^server\/modules\/[^/]+$/.test(bare) ? `${bare}/index` : bare;
}

function phase1Violations(source: SourceInput): Phase1Violation[] {
  const { path, text } = source;
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const out: Phase1Violation[] = [];
  const add = (rule: string, node: ts.Node): void => {
    out.push({ rule, file: path, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 });
  };
  const test = isTestFile(path);
  const inScripts = path.startsWith('server/scripts/');
  const module = /^server\/modules\/([^/]+)\//.exec(path)?.[1];
  const platform = path.startsWith('server/platform/');
  const scriptRuntimeHome = path.startsWith('server/platform/system/') || path.startsWith('server/platform/registry/');
  let loadsCliEnvironment = false;

  const checkImport = (node: ts.Node, spec: string, reexport: boolean): void => {
    const local = target(path, spec);
    if (test) {
      // No test-file exemption for rules 2 and 8 (rule 12 is the Phase 0 scanner's, which exempts nobody).
      const inner = local === undefined ? null : /^server\/modules\/([^/]+)\/(.+)$/.exec(local);
      if (inner && inner[1] !== module && inner[2] !== 'index' && local !== ADMIN) add('2', node);
      if (local === 'server/modules/registry') add('8', node);
      return;
    }
    if (local === ADMIN) {
      if (reexport && path === 'server/modules/tenant/index.ts') add('12', node);
      else if (path !== CLI) add('P1-admin-import', node);
    }
    if (!inScripts) return;
    if (local === undefined) {
      if (spec.startsWith('node:')) return;
      add(DRIVER_OR_ORM.test(spec) ? '10' : 'P1-script-import', node);
    } else if (!(local === 'server/platform/index' || local === 'server/platform/system/index' || /^server\/modules\/[^/]+\/index$/.test(local) || local === ADMIN)) {
      add('P1-script-import', node);
    }
  };

  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      checkImport(node, node.moduleSpecifier.text, ts.isExportDeclaration(node));
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      checkImport(node, node.arguments[0].text, false);
    }
    if (!test) {
      const word = ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : undefined;
      if (word === 'tenant-cli' && !(path === CLI || module === 'tenant')) add('P1-cli-literal', node);
      if ((word === 'installRunner' || word === 'resetDefaultRunnerForTests') && (inScripts || module)) add('P1-runner-reset', node);
      // Import specifiers count too, or `{ openScriptRuntime as open }` would pass.
      if (ts.isIdentifier(node)) {
        if (node.text === 'createSystemContext' && inScripts) add('P1-script-context', node);
        if (node.text === 'openScriptRuntime' && !scriptRuntimeHome && path !== CLI) add('P1-runtime-reference', node);
        if (node.text === 'buildRegistries' && !platform && path !== CLI) add('P1-runtime-reference', node);
      }
      if (ts.isPropertyAssignment(node) && node.name.getText(sf) === 'process' && ts.isStringLiteralLike(node.initializer) && node.initializer.text === 'script') {
        if (!scriptRuntimeHome) add('P1-runtime-reference', node);
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'loadCliEnvironment') loadsCliEnvironment = true;
      if (inScripts) {
        // A template with substitutions is read whole, each substitution standing as `?`.
        const sql = ts.isStringLiteralLike(node)
          ? node.text
          : ts.isTemplateExpression(node)
            ? [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('?')
            : undefined;
        if (sql !== undefined && isSql(sql)) add('P1-script-sql', node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (path === CLI && !loadsCliEnvironment) out.push({ rule: 'P1-cli-environment', file: path, line: 1 });
  return out;
}

export function analysePhase1(sources: readonly SourceInput[]): Phase1Violation[] {
  const found: Phase1Violation[] = analyseSources(sources).violations.map(({ rule, file, line }) => ({ rule, file, line }));
  const taken = new Set(found.map((v) => `${v.file}:${v.line}`));
  for (const source of sources) {
    for (const violation of phase1Violations(source)) {
      const key = `${violation.file}:${violation.line}`;
      if (!taken.has(key)) found.push(violation);
      taken.add(key);
    }
  }
  return found;
}
