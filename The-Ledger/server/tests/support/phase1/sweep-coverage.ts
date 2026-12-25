/**
 * No Phase 1 gate file may run an app, a worker or the script outside the log sweep (G1-70). The harness always
 * logs into a capture; `unsweptRuns` reports the other ways a file could run one without.
 */
import { Writable } from 'node:stream';
import ts from 'typescript';
import type { LogCapture } from '../log-capture.ts';

/** Functions that run something and log to stdout unless they are given a logger. */
const NEEDS_LOGGER = new Set(['createApiApp', 'startApi', 'startWorker', 'createOutboxWorker', 'openScriptRuntime']);

export function unsweptRuns(source: string): string[] {
  const sf = ts.createSourceFile('gate.test.ts', source, ts.ScriptTarget.Latest, true);
  const problems: string[] = [];
  let importsScript = false;
  let usesScriptIo = false;
  const properties = (node: ts.Expression | undefined): Map<string, string> =>
    node !== undefined && ts.isObjectLiteralExpression(node)
      ? new Map(node.properties.map((p) => [p.name?.getText(sf) ?? '', ts.isPropertyAssignment(p) ? p.initializer.getText(sf) : (p.name?.getText(sf) ?? '')]))
      : new Map();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      if (spec === 'pino' && !node.importClause?.isTypeOnly) problems.push('imports pino: use createLogger with a capture destination');
      // a child's own output is invisible to this process unless it is piped into a capture, as spawnCli does
      if (/^(node:)?child_process$/.test(spec) && !node.importClause?.isTypeOnly) problems.push('starts processes of its own: use spawnCli');
      if (/\/scripts\/tenant(\.ts)?$/.test(spec)) importsScript = true;
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (name === 'scriptIo') usesScriptIo = true;
      if (NEEDS_LOGGER.has(name) && !node.arguments.some((a) => properties(a).has('logger'))) problems.push(`${name} without a logger`);
      if (name === 'createLogger' && !/\.destination$/.test(properties(node.arguments[0]).get('destination') ?? '')) {
        problems.push('createLogger without a capture destination');
      }
      if (name === 'createScriptLogger' && !/\.destination$/.test(node.arguments[1]?.getText(sf) ?? '')) {
        problems.push('createScriptLogger without a capture destination');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (importsScript && !usesScriptIo) problems.push('imports the tenant script without scriptIo');
  return problems;
}

export interface ScriptIo {
  /** The `io` argument of the script's `run(argv, io)` (spec 5.4). */
  readonly io: { env: Record<string, string | undefined>; stdout: Writable; stderr: Writable };
  stdout(): string;
  stderr(): string;
}

/** Collects what the script writes, and passes it to `capture` line by line so the sweep sees it. */
export function scriptIo(env: Record<string, string | undefined>, capture: LogCapture): ScriptIo {
  const sink = (): { stream: Writable; text(): string } => {
    let all = '';
    let partial = '';
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        all += String(chunk);
        partial += String(chunk);
        const end = partial.lastIndexOf('\n');
        if (end >= 0) {
          capture.destination.write(partial.slice(0, end + 1));
          partial = partial.slice(end + 1);
        }
        done();
      },
    });
    // Reading the text also hands over an unterminated last line.
    const text = (): string => {
      if (partial !== '') capture.destination.write(partial);
      partial = '';
      return all;
    };
    return { stream, text };
  };
  const out = sink();
  const err = sink();
  return { io: { env, stdout: out.stream, stderr: err.stream }, stdout: out.text, stderr: err.text };
}
