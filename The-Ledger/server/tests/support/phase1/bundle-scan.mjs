// G1-71 (a command the PM runs): `npm run build && node server/tests/support/phase1/bundle-scan.mjs`, from the app
// folder. Exits 0 and prints "G1-71: ok" when both server bundles are clean; else prints each finding and exits 1.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import ts from 'typescript';

const bundles = ['dist/index.cjs', 'dist/worker.cjs'].map((file) => ({ file, text: readFileSync(file, 'utf8') }));

const filesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules') return [];
    const path = join(dir, entry.name).replaceAll('\\', '/');
    return entry.isDirectory() ? filesUnder(path) : /\.(ts|mjs)$/.test(entry.name) ? [path] : [];
  });

const isTestFile = (path) => path.startsWith('server/tests/') || /\.test\.ts$/.test(path);
const all = ['server', 'shared'].filter((dir) => existsSync(dir)).flatMap(filesUnder);
const productionFiles = all.filter((path) => !isTestFile(path) && !path.startsWith('server/platform/testing/'));

/** The text of a literal, or of literals joined with `+`, which the bundler writes as one; else undefined. */
function joined(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.PlusToken) return undefined;
  const [left, right] = [joined(node.left), joined(node.right)];
  return left === undefined || right === undefined ? undefined : left + right;
}

const joinedInProduction = new Set();
for (const path of productionFiles) {
  const visit = (node) => {
    if (ts.isBinaryExpression(node)) {
      const text = joined(node);
      if (text !== undefined) joinedInProduction.add(text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true));
}
const production = productionFiles.map((path) => readFileSync(path, 'utf8')).join('\n');

// A sentence, or a gate name. A bare word or a MIME type that tests also use would be found in the dependencies.
const ours = /^(?=.*( |gate|Gate|ZQX))[\x20-\x7e]+$/;

/** The string literals of the test code that no production source holds: any of them in a bundle came from a test. */
function testStrings() {
  const found = new Set();
  for (const path of all.filter((p) => p.startsWith('server/tests/'))) {
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (ts.isStringLiteralLike(node) && node.text.length >= 12 && ours.test(node.text) && !production.includes(node.text) && !joinedInProduction.has(node.text)) found.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...found];
}

const findings = [];
const strings = testStrings();
for (const { file, text } of bundles) {
  for (const value of strings) if (text.includes(value)) findings.push(`${file}: holds a string of the test code: ${JSON.stringify(value)}`);
  for (const name of ['server/tests', 'gate_test', 'ledger-gate', 'resetDefaultRunnerForTests']) {
    if (text.includes(name)) findings.push(`${file}: holds ${name}`);
  }
  // The only use of the owner's variable a bundle may hold is the scrub that deletes it (`x === "NAME"`).
  for (const match of text.matchAll(/LEDGER_MIGRATION_DATABASE_URL(?:_TEST)?/g)) {
    if (!/===\s*["']$/.test(text.slice(Math.max(0, match.index - 5), match.index))) findings.push(`${file}: refers to ${match[0]} other than to remove it`);
  }
}
if (bundles[1].text.includes('TENANT_STATUS_CACHE_MS')) findings.push('dist/worker.cjs: reads TENANT_STATUS_CACHE_MS');

if (strings.length < 100) findings.push(`only ${strings.length} test strings were collected: the scan is not working`);
for (const finding of findings) console.log(finding);
console.log(findings.length === 0 ? `G1-71: ok (${strings.length} test strings searched)` : `G1-71: ${findings.length} finding(s)`);
process.exit(findings.length === 0 ? 0 : 1);
