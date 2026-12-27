/**
 * Helpers for wiring the configuration gate tests (G0-36, G0-51) to the platform loaders: a deep search for
 * forbidden strings in a returned configuration, and the spawned process of G0-36(o).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultAppRoot } from './boundary-scanner.ts';
import { PROCESS_START_BOUND_MS } from './latch.ts';
import { processEnvSnapshot } from './test-env.ts';
import { withTempAppDir } from './temp-app.ts';

/**
 * Every place in `value` (any depth; strings, numbers, typed arrays as latin1 / hex / base64, keys) where one of
 * `needles` occurs. Empty means none do.
 */
export function deepContains(value: unknown, needles: readonly string[]): string[] {
  const found = new Set<string>();
  const seen = new Set<object>();
  const check = (text: string, where: string): void => {
    for (const needle of needles) if (needle !== '' && text.includes(needle)) found.add(`${where}: ${needle.slice(0, 24)}`);
  };
  const walk = (v: unknown, where: string): void => {
    if (typeof v === 'string') check(v, where);
    else if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') check(String(v), where);
    else if (v instanceof Uint8Array) {
      const buf = Buffer.from(v);
      check(buf.toString('latin1'), `${where} (bytes)`);
      check(buf.toString('hex'), `${where} (hex)`);
      check(buf.toString('base64'), `${where} (base64)`);
      check(buf.toString('base64url'), `${where} (base64url)`);
    } else if (typeof v === 'object' && v !== null) {
      if (seen.has(v)) return;
      seen.add(v);
      for (const [k, child] of Object.entries(v)) {
        check(k, `${where} (key)`);
        walk(child, `${where}.${k}`);
      }
    }
  };
  walk(value, '$');
  return [...found];
}

/** A spawned child must finish within this; its test takes `PROCESS_TEST_TIMEOUT_MS`, so a hung child is named here. */
export const CHILD_TIMEOUT_MS = PROCESS_START_BOUND_MS;

export interface ScrubSnapshot {
  readonly process: Record<string, boolean>;
  readonly grandchild: Record<string, boolean>;
}

export interface ScrubReport {
  readonly before: ScrubSnapshot;
  readonly after: ScrubSnapshot;
  readonly kept: ScrubSnapshot;
  /** Exit codes the entry sequence called (none is expected). */
  readonly exits: number[];
  readonly started: boolean;
}

/**
 * G0-36(o): in a spawned Node process, with `env` as its REAL environment, print `names` (and `kept`) from process.env
 * and from a `node -e` grandchild (proving they were present); run the process ENTRY SEQUENCE - `startApi` or
 * `startWorker`, with no env object, so it reads and scrubs the real `process.env`, exactly as `server/index.ts` and
 * `server/worker.ts` do - and print again from process.env and from a NEW grandchild started with the default
 * inherited environment. An entry point that dropped its `scrubOwnerVariables()` call leaves them in place.
 */
export async function runScrubSequence(
  mode: 'api' | 'worker',
  env: Record<string, string | undefined>,
  names: readonly string[],
  kept: readonly string[],
): Promise<ScrubReport> {
  const root = defaultAppRoot();
  const href = (relative: string): string => pathToFileURL(join(root, relative)).href;
  const script = `
import { presenceInGrandchild, presenceInProcess } from ${JSON.stringify(href('server/tests/support/child-env.ts'))};
import { createLogger, startApi, startWorker } from ${JSON.stringify(href('server/platform/testing/index.ts'))};
import { withPlatformStubs } from ${JSON.stringify(href('server/tests/support/probe-modules.ts'))};
const [mode, names, kept] = JSON.parse(process.argv[2]);
const snapshot = (list) => ({ process: presenceInProcess(list), grandchild: presenceInGrandchild(list) });
const before = snapshot(names);
const exits = [];
const logger = createLogger({ service: mode, level: 'fatal', destination: { write() {} } });
const common = { modules: withPlatformStubs([]), loadOptions: { loadDotEnv: false }, exit: (code) => exits.push(code), logger, installRunner: () => undefined, registerCrashHandlers: () => undefined };
let running;
if (mode === 'api') running = await startApi({ ...common, listen: false });
else running = await startWorker({ ...common, startLoop: false, handleSignals: false });
const after = snapshot([...names, ...kept]);
if (mode === 'api') await running?.close(); else await running?.stop();
process.stdout.write('REPORT:' + JSON.stringify({ before, after, kept: after, exits, started: running !== undefined }));
`;
  return withTempAppDir({}, async (dir) => {
    const file = join(dir, 'scrub-sequence.mts');
    writeFileSync(file, script, 'utf8');
    // Only what a Node process needs to start, plus the case's own variables: no inherited LEDGER_*, JWT or portal values.
    const inherited = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'NODE_OPTIONS'];
    const parent = processEnvSnapshot();
    const childEnv: Record<string, string> = {};
    for (const name of inherited) if (parent[name] !== undefined) childEnv[name] = parent[name]!;
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) delete childEnv[name];
      else childEnv[name] = value;
    }
    // Below the test's timeout, so a hung child fails here with its own label.
    const { stdout: out } = await promisify(execFile)(process.execPath, ['--import', 'tsx', file, JSON.stringify([mode, names, kept])], {
      cwd: root,
      env: childEnv,
      encoding: 'utf8',
      timeout: CHILD_TIMEOUT_MS,
    });
    const line = out.split('\n').find((l) => l.startsWith('REPORT:'));
    if (!line) throw new Error('gate: the scrub child printed no report');
    return JSON.parse(line.slice('REPORT:'.length)) as ScrubReport;
  });
}
