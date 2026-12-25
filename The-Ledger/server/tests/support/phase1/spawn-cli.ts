/**
 * Spawns a CLI as a real child process (spec G1-55(c), G1-59, G1-75) with the preload above.
 *
 * The child gets ONLY the variables the test passes plus what the operating system needs, and never `VITEST`:
 * under it the platform installs no crash handlers, so an exit-4 case would fail for the wrong reason.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LogCapture } from '../log-capture.ts';
import { systemEnv } from '../test-env.ts';
import { defaultAppRoot } from '../boundary-scanner.ts';

const PRELOAD = join(defaultAppRoot(), 'server', 'tests', 'support', 'phase1', 'env-preload.mjs');

export interface SpawnCliOptions {
  /** Path of the script, relative to the app root or absolute. */
  readonly script: string;
  readonly args?: readonly string[];
  readonly env: Record<string, string | undefined>;
  /** Makes the preload reject a promise once the CLI's crash handlers are installed. */
  readonly forceRejection?: boolean;
  /** The child's stderr is also written here, so the log sweep sees it (G1-70). Required: no run escapes the sweep. */
  readonly capture: LogCapture;
  readonly timeoutMs?: number;
}

export interface SpawnCliResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** Names of the variables set when the child exited; undefined if it was killed before it could report. */
  readonly variablesAtExit: readonly string[] | undefined;
}

export async function spawnCli(options: SpawnCliOptions): Promise<SpawnCliResult> {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-gate-cli-'));
  const report = join(dir, 'variables.json');
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries({ ...systemEnv(), ...options.env })) {
    if (value !== undefined && !/^VITEST/i.test(name)) env[name] = value;
  }
  env.GATE_PRELOAD_REPORT = report;
  if (options.forceRejection) env.GATE_PRELOAD_REJECT = '1';
  try {
    const child = spawn(
      process.execPath,
      ['--import', pathToFileURL(PRELOAD).href, '--import', 'tsx', options.script, ...(options.args ?? [])],
      { cwd: defaultAppRoot(), env, stdio: ['ignore', 'pipe', 'pipe'], timeout: options.timeoutMs ?? 25_000 },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    });
    options.capture.destination.write(stderr);
    const variablesAtExit = existsSync(report) ? (JSON.parse(readFileSync(report, 'utf8')) as string[]) : undefined;
    return { code, stdout, stderr, variablesAtExit };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
