/**
 * The boundary scanner and migration lint (spec §4.8 import rules 1–13, §3.6
 * "Migration lint", gate item G0-40). Test support, owned by the test engineer.
 *
 * It reads source with the TypeScript parser, so comments and strings cannot
 * hide or fake an import, and the rule-13 check is an ALLOWLIST on the
 * identifier `process`, not a search for the text `process.env` (RB2-01).
 *
 * Scope decisions (PM ruling on rule 13, recorded in the merge log):
 * - "Test files" are exactly what rule 1a defines: any `*.test.ts` file, and
 *   everything under `server/tests/`. Rule 13 does not apply to them (G0-36(o)
 *   and G0-51 must set `process.env`). Everything else is checked, including
 *   `server/platform/testing/**` (platform code, not a test file) and a file
 *   merely named like a test (`foo.test-helpers.ts`).
 * - Rule 7 (index exports DTOs only) is a review item; it is not checked here.
 *
 * One violation is reported per construct (one import statement, one use of
 * `process`, one string): where a construct breaks two rules, the most specific
 * one is reported. Order: 12, 11, 1a, 10, 8, 6, 5, 4, 3, 2, 9, 1, 13. So a module
 * importing `server/platform/system/index.ts` is a rule-11 violation, not also
 * rule 1; a module reading `process.env` is rule 10, not also rule 13.
 *
 * Source files named `*.ts.fixture` are read as `*.ts` (their logical path drops
 * the suffix). Fixture trees use that suffix so that `tsc` never compiles them.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { posix, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export type RuleId = '1' | '1a' | '2' | '3' | '4' | '5' | '6' | '8' | '9' | '10' | '11' | '12' | '13' | 'migration-lint';

export interface Violation {
  readonly rule: RuleId;
  /** Path relative to the app root, forward slashes, without a `.fixture` suffix. */
  readonly file: string;
  readonly line: number;
  readonly message: string;
  /** For `migration-lint`: the pattern that matched. */
  readonly pattern?: string;
}

export interface ScanStats {
  readonly sourceFiles: number;
  readonly migrationFiles: number;
  readonly importEdges: number;
}

export interface ScanResult {
  readonly violations: readonly Violation[];
  readonly stats: ScanStats;
  /** Logical paths of every source and migration file that was read (so a test can prove a file was reached). */
  readonly scannedFiles: readonly string[];
}

/**
 * When one construct breaks more than one rule, only the first rule in this
 * list is reported (PM ruling on d39cac8). Specific rules come before the
 * general ones they overlap: 11 before 1, 10 before 13, 1a before 1.
 */
export const RULE_PRECEDENCE: readonly RuleId[] = ['12', '11', '1a', '10', '8', '6', '5', '4', '3', '2', '9', '1', '13'];

export interface SourceInput {
  /** Logical path relative to the app root, e.g. `server/modules/alpha/index.ts`. */
  readonly path: string;
  readonly text: string;
}

export interface ScanOptions {
  /** Packages a phase specification has allowlisted as pure for `domain/` (rule 3). Default: none. */
  readonly domainPackageAllowlist?: readonly string[];
}

/** Members of `process` that code outside `server/platform/config/` may use (rule 13). */
export const PROCESS_MEMBER_ALLOWLIST: ReadonlySet<string> = new Set([
  'exit', 'exitCode', 'on', 'once', 'off', 'pid', 'platform', 'argv', 'hrtime', 'uptime',
  'memoryUsage', 'nextTick', 'stdout', 'stderr', 'version', 'versions', 'cwd', 'kill',
]);

const ENTRY_POINTS: ReadonlySet<string> = new Set(['server/index.ts', 'server/worker.ts']);

/** Driver imports a module may never use (rule 10). `drizzle-orm/pg-core` is NOT a driver. */
const DRIVER_SPECIFIER =
  /^(pg|pg-.+|postgres|postgres\..+|mysql2?|better-sqlite3|sqlite3?|@neondatabase\/.+|@vercel\/postgres|@libsql\/.+|@electric-sql\/pglite|@planetscale\/.+)(\/.*)?$|^drizzle-orm\/(node-postgres|postgres-js|neon-.+|vercel-postgres|pglite|aws-data-api.*|xata-http|mysql2|planetscale-serverless|better-sqlite3|libsql.*|bun-.+|d1|op-sqlite|expo-sqlite|tidb-serverless|sql-js|durable-sqlite|singlestore.*|gel|pg-proxy|mysql-proxy|sqlite-proxy)(\/.*)?$/;

const PLATFORM_TABLE_STRINGS = ['audit_entries', 'event_outbox', 'event_log'] as const;

/** SQL keywords a module may not write itself (rule 10). Matched as whole words in SQL text. */
const SQL_KEYWORDS = /\b(SAVEPOINT|ROLLBACK|COMMIT|BEGIN|SET\s+ROLE|SET\s+SESSION\s+AUTHORIZATION|set_config)\b/i;

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** True for `*.test.ts` anywhere and for everything under `server/tests/` (rule 1a's definition). */
export function isTestFile(logicalPath: string): boolean {
  return /\.test\.ts$/.test(logicalPath) || logicalPath.startsWith('server/tests/');
}

interface Where {
  readonly module?: string; // server/modules/<module>/...
  readonly layer?: 'domain' | 'application' | 'infrastructure' | 'api';
  readonly inPlatform: boolean;
  readonly inPlatformConfig: boolean;
  readonly inPlatformTesting: boolean;
  readonly inScripts: boolean;
}

function whereIs(path: string): Where {
  const m = /^server\/modules\/([^/]+)\/(.*)$/.exec(path);
  let module: string | undefined;
  let layer: Where['layer'];
  if (m && m[1] !== 'registry.ts') {
    module = m[1];
    const first = m[2].split('/')[0];
    if (first === 'domain' || first === 'application' || first === 'infrastructure' || first === 'api') layer = first;
  }
  return {
    module,
    layer,
    inPlatform: path.startsWith('server/platform/'),
    inPlatformConfig: path.startsWith('server/platform/config/'),
    inPlatformTesting: path.startsWith('server/platform/testing/'),
    inScripts: path.startsWith('server/scripts/'),
  };
}

const stripExt = (p: string): string => p.replace(/\.(?:[cm]?[tj]sx?)$/, '');

/** Maps a relative or aliased specifier to an app-root-relative path without extension, or undefined for packages. */
export function resolveLocal(importer: string, spec: string): string | undefined {
  let target: string;
  if (spec.startsWith('.')) target = posix.normalize(posix.join(posix.dirname(importer), spec));
  else if (spec.startsWith('@shared/')) target = `shared/${spec.slice('@shared/'.length)}`;
  else if (spec.startsWith('@/')) target = `client/src/${spec.slice(2)}`;
  else if (spec.startsWith('server/')) target = spec;
  else return undefined;
  target = stripExt(target).replace(/\/$/, '');
  // A bare directory import resolves to its index file.
  if (target === 'server/platform' || /^server\/modules\/[^/]+$/.test(target)) target += '/index';
  return target;
}

function packageName(spec: string): string {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function isBuiltin(spec: string): boolean {
  if (spec.startsWith('node:')) return true;
  return builtinModules.includes(spec) || builtinModules.includes(spec.split('/')[0]);
}

// ---------------------------------------------------------------------------
// Parsing: imports and other constructs
// ---------------------------------------------------------------------------

type ImportKind = 'import' | 'reexport' | 'require' | 'dynamic';

export interface ImportRef {
  readonly spec: string;
  readonly kind: ImportKind;
  readonly line: number;
  /** For `export { a } from` / `import { a } from`: the local names bound or exported. */
  readonly boundNames: readonly string[];
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function scriptKind(path: string): ts.ScriptKind {
  return path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

export function collectImports(sf: ts.SourceFile): ImportRef[] {
  const out: ImportRef[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const names: string[] = [];
      const clause = node.importClause;
      if (clause?.name) names.push(clause.name.text);
      if (clause?.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) names.push(clause.namedBindings.name.text);
        else for (const el of clause.namedBindings.elements) names.push(el.name.text);
      }
      out.push({ spec: node.moduleSpecifier.text, kind: 'import', line: lineOf(sf, node), boundNames: names });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      out.push({ spec: node.moduleSpecifier.text, kind: 'reexport', line: lineOf(sf, node), boundNames: [] });
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      out.push({ spec: node.moduleReference.expression.text, kind: 'require', line: lineOf(sf, node), boundNames: [node.name.text] });
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1 && ts.isStringLiteralLike(node.arguments[0])) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && callee.text === 'require') {
        out.push({ spec: node.arguments[0].text, kind: 'require', line: lineOf(sf, node), boundNames: [] });
      } else if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        out.push({ spec: node.arguments[0].text, kind: 'dynamic', line: lineOf(sf, node), boundNames: [] });
      }
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      out.push({ spec: node.argument.literal.text, kind: 'import', line: lineOf(sf, node), boundNames: [] });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Local names an `export { a, b }` (no `from`) declaration exports. */
function localExportedNames(sf: ts.SourceFile): Array<{ name: string; line: number }> {
  const out: Array<{ name: string; line: number }> = [];
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st) && !st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) out.push({ name: (el.propertyName ?? el.name).text, line: lineOf(sf, st) });
    } else if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) {
      out.push({ name: st.expression.text, line: lineOf(sf, st) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

interface ParsedFile {
  readonly path: string;
  readonly sf: ts.SourceFile;
  readonly where: Where;
  readonly test: boolean;
  readonly imports: ImportRef[];
}

/** Analyse in-memory sources (and migration files). `scanBoundaries` reads the disk and calls this. */
export function analyseSources(
  sources: readonly SourceInput[],
  migrations: readonly SourceInput[] = [],
  options: ScanOptions = {},
): ScanResult {
  const domainAllow = new Set(options.domainPackageAllowlist ?? []);
  const violations: Violation[] = [];
  const add = (rule: RuleId, file: string, line: number, message: string, pattern?: string): void => {
    violations.push({ rule, file, line, message, ...(pattern ? { pattern } : {}) });
  };

  const parsed: ParsedFile[] = sources.map((s) => {
    const sf = ts.createSourceFile(s.path, s.text, ts.ScriptTarget.Latest, true, scriptKind(s.path));
    return { path: s.path, sf, where: whereIs(s.path), test: isTestFile(s.path), imports: collectImports(sf) };
  });

  // ---- Module graph for rule 9 (edges: module file -> another module's index) ----
  const edges = new Map<string, Set<string>>();
  let importEdges = 0;
  for (const f of parsed) {
    importEdges += f.imports.length;
    if (!f.where.module || f.test) continue;
    for (const imp of f.imports) {
      const t = resolveLocal(f.path, imp.spec);
      const other = t ? /^server\/modules\/([^/]+)\//.exec(t)?.[1] : undefined;
      if (other && other !== f.where.module) {
        if (!edges.has(f.where.module)) edges.set(f.where.module, new Set());
        edges.get(f.where.module)!.add(other);
      }
    }
  }
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const n = stack.pop()!;
      if (n === to) return true;
      if (seen.has(n)) continue;
      seen.add(n);
      for (const next of edges.get(n) ?? []) stack.push(next);
    }
    return false;
  };

  for (const f of parsed) {
    const exemptFromEnvRule = f.test || f.where.inPlatformConfig;

    // ---- Imports: one violation per import construct, most specific rule first ----
    for (const imp of f.imports) {
      const v = classifyImport(f, imp, domainAllow, reaches);
      if (v && !(v.rule === '13' && exemptFromEnvRule)) add(v.rule, f.path, imp.line, v.message);
    }

    // ---- Rule 12: an index.ts must not re-export a name it imported from a port implementation ----
    if (f.where.module && f.path === `server/modules/${f.where.module}/index.ts`) {
      const implBound = new Set<string>();
      for (const imp of f.imports) {
        const t = resolveLocal(f.path, imp.spec);
        if (imp.kind === 'import' && t && isPortImpl(t)) for (const n of imp.boundNames) implBound.add(n);
      }
      for (const e of localExportedNames(f.sf)) {
        if (implBound.has(e.name)) add('12', f.path, e.line, `rule 12: index.ts re-exports \`${e.name}\` from a port implementation`);
      }
    }

    // ---- Rule 10 (module files): process.env, platform table names, pgSchema, SQL keywords ----
    if (f.where.module) checkModuleContent(f, add);

    // ---- Rule 13: any use of `process` outside the allowlist ----
    if (!exemptFromEnvRule) checkProcessUse(f, add);
  }

  // ---- Migration lint ----
  for (const m of migrations) {
    for (const pattern of lintMigrationSql(m.text)) {
      add('migration-lint', m.path, 1, `migration lint: ${pattern}`, pattern);
    }
  }

  violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule));
  return {
    violations,
    stats: { sourceFiles: parsed.length, migrationFiles: migrations.length, importEdges },
    scannedFiles: [...sources.map((s) => s.path), ...migrations.map((m) => m.path)].sort(),
  };
}

const isPortImpl = (target: string): boolean => /^server\/modules\/[^/]+\/application\/ports\/[^/]+\.impl$/.test(target);

interface Candidate {
  rule: RuleId;
  message: string;
}

function classifyImport(
  f: ParsedFile,
  imp: ImportRef,
  domainAllow: ReadonlySet<string>,
  reaches: (from: string, to: string) => boolean,
): Candidate | undefined {
  const { path, where } = f;
  const local = resolveLocal(path, imp.spec);
  const bare = local === undefined; // a package or a Node built-in
  const mod = where.module;

  // Rule 12 — a port implementation is reachable only through its binding.
  if (local && isPortImpl(local)) {
    const owner = /^server\/modules\/([^/]+)\//.exec(local)![1];
    const allowed = path === `server/modules/${owner}/index.ts` && imp.kind !== 'reexport';
    if (!allowed) {
      return {
        rule: '12',
        message:
          imp.kind === 'reexport'
            ? `rule 12: re-exports a port implementation (${local})`
            : `rule 12: imports a port implementation (${local}) other than from its module's index.ts`,
      };
    }
  }

  // Rule 11 — the system surface.
  if (local && (local === 'server/platform/system' || local.startsWith('server/platform/system/'))) {
    const allowed = where.inScripts || where.inPlatform || ENTRY_POINTS.has(path) || f.test;
    if (!allowed) return { rule: '11', message: `rule 11: imports the platform system surface (${local})` };
  }

  // Rule 1a — test-only code never reaches production code.
  if (local && (local.startsWith('server/platform/testing/') || local.startsWith('server/tests/'))) {
    const toTesting = local.startsWith('server/platform/testing/');
    const allowed = f.test || (toTesting && where.inPlatformTesting);
    if (!allowed) return { rule: '1a', message: `rule 1a: non-test file imports test-only code (${local})` };
  }

  // Rule 10 — drivers (module files).
  if (mod && bare && !isBuiltin(imp.spec) && DRIVER_SPECIFIER.test(imp.spec)) {
    return { rule: '10', message: `rule 10: module imports a database driver (${imp.spec})` };
  }

  // Rule 8 — platform never imports modules; only the entry points import the registry.
  if (local && local.startsWith('server/modules/')) {
    if (where.inPlatform) return { rule: '8', message: `rule 8: server/platform imports a module (${local})` };
    if ((local === 'server/modules/registry' || local.startsWith('server/modules/registry/')) && !ENTRY_POINTS.has(path) && !f.test) {
      return { rule: '8', message: 'rule 8: only server/index.ts and server/worker.ts import server/modules/registry' };
    }
  }

  // Rules 3–6 — layering inside a module.
  if (mod && where.layer) {
    const own = local ? /^server\/modules\/([^/]+)\/([^/]+)/.exec(local) : null;
    const ownLayer = own && own[1] === mod ? own[2] : undefined;
    const pkg = bare ? packageName(imp.spec) : '';
    const isDrizzle = pkg === 'drizzle-orm';
    switch (where.layer) {
      case 'domain': {
        const insideOwnDomain = ownLayer === 'domain';
        if (!insideOwnDomain && !(bare && !isBuiltin(imp.spec) && domainAllow.has(pkg))) {
          return { rule: '3', message: `rule 3: domain imports outside its own domain/ folder (${imp.spec})` };
        }
        break;
      }
      case 'application':
        if (ownLayer === 'infrastructure' || ownLayer === 'api') {
          return { rule: '4', message: `rule 4: application imports ${ownLayer}/ (${imp.spec})` };
        }
        if (bare && (pkg === 'express' || pkg === 'pg' || isDrizzle)) {
          return { rule: '4', message: `rule 4: application imports ${imp.spec}` };
        }
        break;
      case 'infrastructure':
        if (ownLayer === 'application' || ownLayer === 'api') {
          return { rule: '5', message: `rule 5: infrastructure imports ${ownLayer}/ (${imp.spec})` };
        }
        break;
      case 'api':
        if (ownLayer === 'domain' || ownLayer === 'infrastructure') {
          return { rule: '6', message: `rule 6: api imports ${ownLayer}/ (${imp.spec})` };
        }
        break;
    }
  }

  // Rule 2 and rule 9 — between modules.
  if (mod && local) {
    const m = /^server\/modules\/([^/]+)\/(.*)$/.exec(local);
    if (m && m[1] !== mod) {
      if (m[2] !== 'index') {
        return { rule: '2', message: `rule 2: imports another module's internals (${local}); use server/modules/${m[1]}/index.ts` };
      }
      if (!f.test && reaches(m[1], mod)) {
        return { rule: '9', message: `rule 9: import cycle between modules ${mod} and ${m[1]}` };
      }
    }
  }

  // Rule 1 — modules reach the platform only through server/platform/index.ts.
  if (mod && local && local.startsWith('server/platform/')) {
    const allowed = local === 'server/platform/index' || (f.test && local === 'server/platform/testing/index');
    if (!allowed) return { rule: '1', message: `rule 1: module imports platform internals (${local}); use server/platform/index.ts` };
  }

  // Rule 13 — importing `process` is reading the environment by another route.
  if (bare && (imp.spec === 'process' || imp.spec === 'node:process')) {
    return { rule: '13', message: `rule 13: imports ${imp.spec} outside server/platform/config/` };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Rule 10 content checks and rule 13 identifier checks
// ---------------------------------------------------------------------------

type Add = (rule: RuleId, file: string, line: number, message: string) => void;

function checkModuleContent(f: ParsedFile, add: Add): void {
  const { sf, path } = f;
  const inIntelligence = f.where.module === 'intelligence';

  const visit = (node: ts.Node): void => {
    // process.env in a module file is a rule-10 violation (and not also rule 13).
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'process' && node.name.text === 'env') {
      add('10', path, lineOf(sf, node), 'rule 10: module mentions process.env');
    }
    // Platform table names in identifiers and strings.
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (!isModuleSpecifierLiteral(node)) {
        const text = ts.isIdentifier(node) ? node.text : node.text;
        for (const name of PLATFORM_TABLE_STRINGS) {
          if (text.includes(name)) add('10', path, lineOf(sf, node), `rule 10: module names the platform table \`${name}\``);
        }
      }
    }
    // pgSchema('audit') / pgSchema('intelligence')
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'pgSchema') {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) {
        if (arg.text === 'audit' || (arg.text === 'intelligence' && !inIntelligence)) {
          add('10', path, lineOf(sf, node), `rule 10: module declares pgSchema('${arg.text}')`);
        }
      }
    }
    // SQL keywords inside sql`…` templates and SQL strings handed to raw/execute/query.
    // sql.raw bypasses the platform's parameterised SQL and statement checks: any use in module code is refused
    // (PM ruling after the platform review; one violation for the call, not also one for its text).
    if (ts.isCallExpression(node) && /(^|\.)sql\.raw$/.test(node.expression.getText())) {
      add('10', path, lineOf(sf, node), 'rule 10: module uses sql.raw');
    } else {
      for (const text of sqlTextOf(node)) {
        const hit = SQL_KEYWORDS.exec(text);
        if (hit) add('10', path, lineOf(sf, node), `rule 10: module SQL contains ${hit[1].toUpperCase()}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

function isModuleSpecifierLiteral(node: ts.Node): boolean {
  const p = node.parent;
  return (
    !!p &&
    ((ts.isImportDeclaration(p) && p.moduleSpecifier === node) ||
      (ts.isExportDeclaration(p) && p.moduleSpecifier === node) ||
      (ts.isExternalModuleReference(p) && p.expression === node))
  );
}

/** SQL text found directly in this node: a tagged `sql` template, or string arguments of raw/execute/query/sql calls. */
function sqlTextOf(node: ts.Node): string[] {
  const out: string[] = [];
  const literalText = (t: ts.TemplateLiteral): string =>
    ts.isNoSubstitutionTemplateLiteral(t) ? t.text : [t.head.text, ...t.templateSpans.map((s) => s.literal.text)].join(' ');
  if (ts.isTaggedTemplateExpression(node) && /(^|\.)sql$/.test(node.tag.getText())) {
    out.push(literalText(node.template));
  } else if (ts.isCallExpression(node) && /(^|\.)(sql|raw|execute|query)$/.test(node.expression.getText())) {
    for (const arg of node.arguments) {
      if (ts.isStringLiteralLike(arg)) out.push(arg.text);
      else if (ts.isTemplateExpression(arg)) out.push(literalText(arg));
    }
  }
  return out;
}

function checkProcessUse(f: ParsedFile, add: Add): void {
  const { sf, path } = f;
  const inModule = !!f.where.module;
  const visit = (node: ts.Node): void => {
    // globalThis.process / global.process / globalThis['process']
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      (node.expression.text === 'globalThis' || node.expression.text === 'global') &&
      node.name.text === 'process'
    ) {
      add('13', path, lineOf(sf, node), `rule 13: ${node.expression.text}.process outside server/platform/config/`);
    } else if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      (node.expression.text === 'globalThis' || node.expression.text === 'global') &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      node.argumentExpression.text === 'process'
    ) {
      add('13', path, lineOf(sf, node), `rule 13: ${node.expression.text}['process'] outside server/platform/config/`);
    } else if (ts.isIdentifier(node) && node.text === 'process' && isProcessReference(node)) {
      const p = node.parent;
      if (ts.isPropertyAccessExpression(p) && p.expression === node) {
        const member = p.name.text;
        if (!PROCESS_MEMBER_ALLOWLIST.has(member)) {
          // In a module file `process.env` was already reported as rule 10.
          if (!(inModule && member === 'env')) add('13', path, lineOf(sf, node), `rule 13: process.${member} outside server/platform/config/`);
        }
      } else {
        add('13', path, lineOf(sf, node), 'rule 13: `process` used other than as process.<allowed member>');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

/** True when this identifier is a use of the global `process`, not a property or member name. */
function isProcessReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false; // x.process
  if (ts.isQualifiedName(p) && p.right === id) return false;
  if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p)) && p.name === id) return false;
  if ((ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) && (p.name === id || p.propertyName === id)) return false;
  if (ts.isBindingElement(p) && p.propertyName === id) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Migration lint (§3.6, RB2-05)
// ---------------------------------------------------------------------------

const APPEND_ONLY = '(?:audit\\.)?audit_entries|(?:intelligence\\.)?event_log';

const LINT_PATTERNS: ReadonlyArray<{ id: string; test: RegExp }> = [
  { id: 'session_replication_role', test: /\bsession_replication_role\b/i },
  // DISABLE / DROP TRIGGER on an append-only table, in either word order.
  { id: 'DROP TRIGGER on an append-only table', test: new RegExp(`\\bDROP\\s+TRIGGER\\b[^;]*\\b(?:${APPEND_ONLY})\\b`, 'i') },
  { id: 'DISABLE TRIGGER on an append-only table', test: new RegExp(`\\bALTER\\s+TABLE\\s+(?:ONLY\\s+)?(?:IF\\s+EXISTS\\s+)?(?:${APPEND_ONLY})\\b[^;]*\\bDISABLE\\s+TRIGGER\\b`, 'i') },
  { id: 'ALTER ROLE ledger_*', test: /\bALTER\s+(?:ROLE|USER)\s+ledger_/i },
  { id: 'GRANT pg_* (predefined role)', test: /\bGRANT\s+pg_/i },
  { id: 'SUPERUSER', test: /\bSUPERUSER\b/i }, // \b: the NOSUPERUSER form has no boundary before SUPERUSER
  { id: 'BYPASSRLS', test: /\bBYPASSRLS\b/i },
  { id: 'DML on an append-only table', test: new RegExp(`\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?)\\s+(?:ONLY\\s+)?(?:${APPEND_ONLY})\\b`, 'i') },
];

/** Removes SQL line and block comments and identifier quotes, so only executable text is linted. */
function normaliseSql(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n\r]*/g, ' ').replace(/"/g, '');
}

/** The lint patterns a migration file's text matches (empty = passes). */
export function lintMigrationSql(sql: string): string[] {
  const text = normaliseSql(sql);
  return LINT_PATTERNS.filter((p) => p.test.test(text)).map((p) => p.id);
}

// ---------------------------------------------------------------------------
// Disk access
// ---------------------------------------------------------------------------

/** The app folder (`The-Ledger/`), found from this file's location. */
export function defaultAppRoot(): string {
  return resolve(fileURLToPath(new URL('../../../', import.meta.url)));
}

/** The planted-violation tree for G0-40. Its layout mirrors the app folder (`server/…`, `migrations/…`). */
export const FIXTURES_RELATIVE_ROOT = 'server/tests/support/fixtures/boundaries';

export function fixturesRoot(): string {
  return join(defaultAppRoot(), ...FIXTURES_RELATIVE_ROOT.split('/'));
}

function walk(dir: string, rel: string, skip: (relPath: string) => boolean, out: Array<{ abs: string; rel: string }>): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    const relPath = rel ? `${rel}/${name}` : name;
    if (skip(relPath)) continue;
    if (statSync(abs).isDirectory()) walk(abs, relPath, skip, out);
    else out.push({ abs, rel: relPath });
  }
}

// JavaScript too: Phase 2 ships one `.cjs` file, and a rule has to see it (and any other).
const SOURCE_FILE = /\.(?:[cm]?[tj]sx?)(?:\.fixture)?$/;

/**
 * Scans `<appRoot>/server/**` for rules 1–13 and `<appRoot>/migrations/**.sql`
 * for the migration lint. For the real app folder, the fixture tree and
 * `server/public` (build output) are skipped; a fixture root has neither.
 */
export function scanBoundaries(appRoot: string = defaultAppRoot(), options: ScanOptions = {}): ScanResult {
  const { sources, migrations } = readBoundaryInputs(appRoot);
  return analyseSources(sources, migrations, options);
}

/** The source and migration files `scanBoundaries` reads (the Phase 1 rules analyse the same ones). */
export function readBoundaryInputs(appRoot: string = defaultAppRoot()): { sources: SourceInput[]; migrations: SourceInput[] } {
  const root = resolve(appRoot);
  const skip = (rel: string): boolean =>
    rel === 'node_modules' || rel.endsWith('/node_modules') || rel === FIXTURES_RELATIVE_ROOT || rel === 'server/public';

  const files: Array<{ abs: string; rel: string }> = [];
  walk(join(root, 'server'), 'server', skip, files);
  const sources: SourceInput[] = files
    .filter((f) => SOURCE_FILE.test(f.rel))
    .map((f) => ({ path: f.rel.replace(/\.fixture$/, ''), text: readFileSync(f.abs, 'utf8') }));

  const mig: Array<{ abs: string; rel: string }> = [];
  walk(join(root, 'migrations'), 'migrations', skip, mig);
  const migrations: SourceInput[] = mig
    .filter((f) => f.rel.endsWith('.sql'))
    .map((f) => ({ path: f.rel, text: readFileSync(f.abs, 'utf8') }));

  return { sources, migrations };
}
