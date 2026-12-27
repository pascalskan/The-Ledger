/**
 * Spawns a CLI as a real child process (spec G1-55(c), G1-59, G1-75) with the preload above.
 *
 * The child gets ONLY the variables the test passes plus what the operating system needs, and never `VITEST`:
 * under it the platform installs no crash handlers, so an exit-4 case would fail for the wrong reason.
 *
 * It runs in an EMPTY folder, not the app folder: the real CLI reads `.env` from its working folder outside
 * production, and a developer's `.env` would fill in the variables a test leaves out, the development database
 * URL among them.
 *
 * No child outlives its test: each is killed after the test that started it (pass or fail) and when the test
 * process exits. What the child printed is returned with secrets taken out and counted (`secretHits`).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach } from 'vitest';
import { PROCESS_START_BOUND_MS } from '../latch.ts';
import type { LogCapture } from '../log-capture.ts';
import { systemEnv } from '../test-env.ts';
import { defaultAppRoot } from '../boundary-scanner.ts';
import { redact } from './redact.ts';

const fromRoot = (...parts: string[]): string => join(defaultAppRoot(), ...parts);
const PRELOAD = fromRoot('server', 'tests', 'support', 'phase1', 'env-preload.mjs');
const TSX = fromRoot('node_modules', 'tsx', 'dist', 'loader.mjs');

export interface SpawnCliOptions {
  /** Path of the script, relative to the app root or absolute. */
  readonly script: string;
  readonly args?: readonly string[];
  readonly env: Record<string, string | undefined>;
  /** Written to the child's standard input, which is then closed. Without it the child has none. */
  readonly input?: string;
  /** Makes the preload reject a promise once the CLI's crash handlers are installed. */
  readonly forceRejection?: boolean;
  /** The child's output is also written here, so the log sweep sees it (G1-70). Required: no run escapes the sweep. */
  readonly capture: LogCapture;
  readonly timeoutMs?: number;
}

export interface SpawnCliResult {
  readonly code: number | null;
  /** With every secret replaced by `<secret>`. */
  readonly stdout: string;
  readonly stderr: string;
  /** How many times a secret stood in stdout or stderr. */
  readonly secretHits: number;
  /** Names of the variables set when the child started; undefined if it never got that far. */
  readonly variablesAtStart: readonly string[] | undefined;
  /** Names of the variables set when the child exited; undefined if it was killed before it could report. */
  readonly variablesAtExit: readonly string[] | undefined;
}

export interface RunningCli {
  readonly done: Promise<SpawnCliResult>;
  readonly pid: number | undefined;
}

const live = new Map<ChildProcess, Promise<unknown>>();

/** Kills every child still running and waits for it to be gone. Runs after each test by itself. */
export async function killChildren(): Promise<void> {
  const running = [...live];
  for (const [child] of running) child.kill('SIGKILL');
  await Promise.allSettled(running.map(([, closed]) => closed));
}

afterEach(killChildren);
process.on('exit', () => {
  for (const child of live.keys()) child.kill('SIGKILL');
});

/** Starts the CLI and returns at once, for a test that has to act while it runs. */
export function startCli(options: SpawnCliOptions): RunningCli {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-gate-cli-'));
  const report = join(dir, 'variables.json');
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries({ ...systemEnv(), ...options.env })) {
    if (value !== undefined && !/^VITEST/i.test(name)) env[name] = value;
  }
  env.GATE_PRELOAD_REPORT = report;
  env.TSX_TSCONFIG_PATH = fromRoot('tsconfig.json');
  if (options.forceRejection) env.GATE_PRELOAD_REJECT = '1';

  const child = spawn(
    process.execPath,
    ['--import', pathToFileURL(PRELOAD).href, '--import', pathToFileURL(TSX).href, resolve(defaultAppRoot(), options.script), ...(options.args ?? [])],
    { cwd: dir, env, stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], timeout: options.timeoutMs ?? PROCESS_START_BOUND_MS, killSignal: 'SIGKILL' },
  );
  // A child that refuses to start never reads it: the broken pipe is not the test's failure.
  child.stdin?.on('error', () => undefined).end(options.input);
  let stdout = '';
  let stderr = '';
  child.stdout!.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
  child.stderr!.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  const closed = new Promise<number | null>((done, reject) => {
    child.on('error', reject);
    child.on('close', done);
  });
  live.set(child, closed);

  const done = (async (): Promise<SpawnCliResult> => {
    try {
      const code = await closed;
      for (const text of [stdout, stderr]) if (text !== '') options.capture.destination.write(text.endsWith('\n') ? text : `${text}\n`);
      const names = existsSync(report) ? (JSON.parse(readFileSync(report, 'utf8')) as { atStart: string[]; atExit?: string[] }) : undefined;
      const clean = redact(env, stdout, stderr);
      return {
        code,
        stdout: clean.texts[0]!,
        stderr: clean.texts[1]!,
        secretHits: clean.hits,
        variablesAtStart: names?.atStart,
        variablesAtExit: names?.atExit,
      };
    } finally {
      live.delete(child);
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  })();
  done.catch(() => undefined); // a caller that fails before awaiting must not add an unhandled rejection
  return { done, pid: child.pid };
}

export const spawnCli = (options: SpawnCliOptions): Promise<SpawnCliResult> => startCli(options).done;

/**
 * Kills a child started by `startCli` as soon as its standard output holds `text`. `true` if it did; `false` if the
 * child ended by itself, or was killed by its time limit, without saying it.
 */
export function killWhenPrinted(running: RunningCli, text: string): Promise<boolean> {
  const child = [...live.keys()].find((c) => c.pid === running.pid);
  if (child === undefined) return Promise.resolve(false);
  return new Promise((done) => {
    let seen = '';
    child.stdout!.on('data', (chunk: string) => {
      seen += chunk;
      if (seen.includes(text)) {
        done(true);
        child.kill('SIGKILL');
      }
    });
    child.on('close', () => done(false));
  });
}
