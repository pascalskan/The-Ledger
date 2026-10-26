/**
 * Helpers for wiring the configuration gate tests (G0-36, G0-51) to the platform loaders: a deep search for
 * forbidden strings in a returned configuration, and the spawned process of G0-36(o).
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultAppRoot } from './boundary-scanner.ts';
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

export interface ScrubReport {
  readonly before: { readonly process: Record<string, boolean>; readonly grandchild: Record<string, boolean> };
  readonly after: { readonly process: Record<string, boolean>; readonly grandchild: Record<string, boolean> };
  readonly kept: { readonly process: Record<string, boolean>; readonly grandchild: Record<string, boolean> };
}

/**
 * G0-36(o): in a spawned Node process, with `env` as its environment, print `names` from process.env and from a
 * `node -e` grandchild (proving they were present); run the API's start sequence up to scrubOwnerVariables()
 * (loadApiConfig, then the scrub); print again from process.env and from a NEW grandchild started with the default
 * inherited environment; and print `kept` the same way.
 */
export async function runScrubSequence(env: Record<string, string | undefined>, names: readonly string[], kept: readonly string[]): Promise<ScrubReport> {
  const root = defaultAppRoot();
  const href = (relative: string): string => pathToFileURL(join(root, relative)).href;
  const script = `
import { presenceInGrandchild, presenceInProcess } from ${JSON.stringify(href('server/tests/support/child-env.ts'))};
import { loadApiConfig, scrubOwnerVariables } from ${JSON.stringify(href('server/platform/config/index.ts'))};
const [names, kept] = JSON.parse(process.argv[2]);
const snapshot = (list) => ({ process: presenceInProcess(list), grandchild: presenceInGrandchild(list) });
const before = snapshot(names);
loadApiConfig(process.env, { loadDotEnv: false });
scrubOwnerVariables();
process.stdout.write('REPORT:' + JSON.stringify({ before, after: snapshot(names), kept: snapshot(kept) }));
`;
  return withTempAppDir({}, (dir) => {
    const file = join(dir, 'scrub-sequence.mts');
    writeFileSync(file, script, 'utf8');
    const childEnv: Record<string, string> = { ...processEnvSnapshot() };
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) delete childEnv[name];
      else childEnv[name] = value;
    }
    const out = execFileSync(process.execPath, ['--import', 'tsx', file, JSON.stringify([names, kept])], {
      cwd: root,
      env: childEnv,
      encoding: 'utf8',
      timeout: 60_000,
    });
    const line = out.split('\n').find((l) => l.startsWith('REPORT:'));
    if (!line) throw new Error('gate: the scrub child printed no report');
    return JSON.parse(line.slice('REPORT:'.length)) as ScrubReport;
  });
}
