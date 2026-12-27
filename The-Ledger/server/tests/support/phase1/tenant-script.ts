/**
 * Driving `server/scripts/tenant.ts` in-process (spec 9.1), and reading what it wrote. `run` resolves to the exit code.
 */
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { expect } from 'vitest';
import { run } from '../../../scripts/tenant.ts';
import { resetDefaultRunnerForTests } from '../../../platform/testing/index.ts';
import { createLogCapture } from '../log-capture.ts';
import { redact } from './redact.ts';
import { spawnCli, type SpawnCliResult } from './spawn-cli.ts';
import { scriptIo } from './sweep-coverage.ts';
import { OPERATOR, scriptEnv } from './tenant-db.ts';

export interface ScriptRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** How many times a secret stood in the output; it has been taken out of `stdout` and `stderr`. */
  readonly secretHits: number;
}

/**
 * The first CEO's name, address and address again, one line each (Phase 2 §5.8), for every `provision`, the refused
 * ones too: the script reads them before it opens the database. A new address each time, since one is in use only once.
 */
const standardInput = (argv: readonly string[]): string | undefined => {
  if (argv[0] !== 'provision') return undefined;
  const email = `ceo-${randomUUID()}@example.test`;
  return `Gate First Ceo\n${email}\n${email}\n`;
};

export async function runTenant(
  argv: readonly string[],
  env: Record<string, string | undefined> = scriptEnv(),
  onStderr?: (chunk: string) => void, // called as each piece is written, before the script goes on
): Promise<ScriptRun> {
  const s = scriptIo(env, createLogCapture());
  if (onStderr !== undefined) {
    const write = s.io.stderr.write.bind(s.io.stderr) as (chunk: unknown, ...rest: unknown[]) => boolean;
    s.io.stderr.write = ((chunk: unknown, ...rest: unknown[]) => {
      onStderr(String(chunk));
      return write(chunk, ...rest);
    }) as typeof s.io.stderr.write;
  }
  try {
    const input = standardInput(argv);
    const io = input === undefined ? s.io : { ...s.io, stdin: Readable.from([Buffer.from(input)]) };
    const code: number = await run([...argv], io);
    const clean = redact(env, s.stdout(), s.stderr());
    return { code, stdout: clean.texts[0]!, stderr: clean.texts[1]!, secretHits: clean.hits };
  } finally {
    resetDefaultRunnerForTests(); // the runner installs once per process
  }
}

/** The real CLI as a child process (spec 5.4 "Shape"): the wrapper, its exit code and its own streams. */
export async function spawnTenant(argv: readonly string[], env: Record<string, string | undefined> = scriptEnv()): Promise<ScriptRun & SpawnCliResult> {
  const input = standardInput(argv);
  const result = await spawnCli({ script: SCRIPT, args: argv, env, capture: createLogCapture(), ...(input === undefined ? {} : { input }) });
  return { ...result, code: result.code ?? -1 };
}

export const SCRIPT = 'server/scripts/tenant.ts';

/** The one JSON line of stdout (spec 5.4 item 6). */
export function resultOf(r: ScriptRun): Record<string, unknown> {
  const lines = r.stdout.split('\n').filter((l) => l !== '');
  if (lines.length !== 1) throw new Error(`gate: stdout holds ${lines.length} lines, not exactly one`);
  try {
    return JSON.parse(lines[0]!) as Record<string, unknown>;
  } catch {
    throw new Error('gate: the stdout line is not JSON'); // the parser's own message would quote the line
  }
}

/** The stderr lines that are the script's own `outcome` lines (the logger's lines are left out). */
export function outcomeLines(r: ScriptRun): Array<Record<string, unknown>> {
  return r.stderr.split('\n').flatMap((line) => {
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      return typeof parsed.outcome === 'string' ? [parsed] : [];
    } catch {
      return [];
    }
  });
}

/** The fixed refusal and failure lines of spec 5.4: exit code, `outcome` and message per code. */
const LINES = {
  USAGE_ERROR: [1, 'refused', 'The command or its options are not valid.'],
  VALIDATION_ERROR: [1, 'refused', undefined], // the value object's own sentence, which the spec does not list
  STARTUP_FAILED: [2, 'failed', 'The script could not start. Check its configuration and database connection.'],
  NOT_FOUND: [3, 'refused', 'The company was not found.'],
  INVALID_TENANT_TRANSITION: [3, 'refused', "This change is not allowed for the company's current status."],
  TENANT_TERMINATED: [3, 'refused', 'This account has been closed.'],
  PLAN_NOT_FOUND: [3, 'refused', 'The plan was not found.'],
  PLAN_NOT_ASSIGNABLE: [3, 'refused', 'This plan can no longer be assigned.'],
  SAME_PLAN: [3, 'refused', 'The company is already on this plan.'],
  CONFIRMATION_MISMATCH: [3, 'refused', 'The confirmation does not match the company.'],
  FORBIDDEN: [3, 'refused', 'You are not authorised to do this.'],
  SERVICE_BUSY: [5, 'failed', 'The service is busy. Please try again.'],
  INTERNAL_ERROR: [4, 'failed', 'An unexpected error occurred.'],
} as const;

export type LineCode = keyof typeof LINES;

/** The exit code and the exact line: `toEqual` on it refuses any further key. */
export function refusal(code: LineCode, option?: string): { exit: number; line: Record<string, unknown> } {
  const [exit, outcome, message] = LINES[code];
  return { exit, line: { outcome, code, message: message ?? expect.stringMatching(/\S/), ...(option === undefined ? {} : { option }) } };
}

/** The script ended in exactly this way: exit code, no stdout, and `before` then the one line on stderr. */
export function assertRefused(r: ScriptRun, code: LineCode, option?: string, before: ReadonlyArray<unknown> = []): void {
  const expected = refusal(code, option);
  expect({ exit: r.code, stdout: r.stdout, secretHits: r.secretHits }).toEqual({ exit: expected.exit, stdout: '', secretHits: 0 });
  expect(outcomeLines(r)).toEqual([...before, expected.line]);
}

/** The `started` line of `provision`. */
export const STARTED = { outcome: 'started', command: 'provision', companyId: expect.any(String), currency: 'GBP', scriptRunId: expect.any(String) };

/** The keys `show` prints: the UC-12 fields, no `outcome`. */
export const SHOW_KEYS = ['companyId', 'isDemo', 'lifecycleVersion', 'planCode', 'status', 'statusChangedAt', 'terminatedAt'];

export interface ProvisionOptions {
  readonly name?: string;
  readonly plan?: string;
  readonly currency?: string;
  readonly demo?: boolean;
}

export const provisionArgs = (o: ProvisionOptions = {}): string[] => [
  'provision', '--operator', OPERATOR, '--name', o.name ?? 'Gate Trading Ltd', '--plan', o.plan ?? 'standard', '--currency', o.currency ?? 'GBP',
  ...(o.demo ? ['--demo'] : []),
];

export const lifecycleArgs = (command: 'suspend' | 'reactivate' | 'terminate' | 'change-plan', companyId: string, reason = 'gate reason'): string[] => [
  command, '--operator', OPERATOR, '--company', companyId, '--reason', reason,
  ...(command === 'terminate' ? ['--confirm', companyId] : []),
  ...(command === 'change-plan' ? ['--plan', 'gate_plan_alt'] : []),
];

/** `provision` through the script, expected to succeed. Returns the new company id. */
export async function provision(o: ProvisionOptions = {}): Promise<string> {
  const r = await runTenant(provisionArgs(o));
  if (r.code !== 0) throw new Error(`gate: provision exited ${r.code}`);
  return String(resultOf(r).companyId);
}

/** A lifecycle command through the script, expected to succeed. */
export async function lifecycle(command: 'suspend' | 'reactivate' | 'terminate' | 'change-plan', companyId: string): Promise<void> {
  const r = await runTenant(lifecycleArgs(command, companyId));
  expect({ command, exit: r.code }).toEqual({ command, exit: 0 });
}
