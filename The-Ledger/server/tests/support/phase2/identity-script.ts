/**
 * Driving `server/scripts/identity.ts` (and `tenant.ts` with chosen input) in-process (spec 5.8, 9.1). The lines a command
 * may end with are copied here from 5.8 and Phase 1 5.4.
 */
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { expect } from 'vitest';
import { resetDefaultRunnerForTests } from '../../../platform/testing/index.ts';
import { run } from '../../../scripts/identity.ts';
import { run as runTenantScript } from '../../../scripts/tenant.ts';
import { createLogCapture, forbidInLogs } from '../log-capture.ts';
import { redact } from '../phase1/redact.ts';
import { scriptIo } from '../phase1/sweep-coverage.ts';
import { OPERATOR, scriptEnv } from '../phase1/tenant-db.ts';
import { outcomeLines, resultOf, type ScriptRun } from '../phase1/tenant-script.ts';

export { outcomeLines, resultOf, scriptEnv, OPERATOR, type ScriptRun };

/** A new address and name each time; neither may appear in any output. */
export function person(tag = 'op'): { name: string; email: string } {
  const id = randomUUID().slice(0, 8);
  const made = { name: `Gate Operated ${id}`, email: `${tag}.${id}@gate.example.invalid` };
  forbidInLogs(made.name, made.email);
  return made;
}

/** The three lines of a command that asks for a CEO, or the two of one that asks for an address. */
export const ceoLines = (who: { name: string; email: string }): string[] => [who.name, who.email, who.email];
export const addressLines = (email: string): string[] => [email, email];

async function drive(
  script: (argv: string[], io: Parameters<typeof run>[1]) => Promise<number>,
  argv: readonly string[],
  lines: readonly string[] | undefined,
  env: Record<string, string | undefined>,
): Promise<ScriptRun> {
  const s = scriptIo(env, createLogCapture());
  try {
    const io = lines === undefined ? s.io : { ...s.io, stdin: Readable.from([Buffer.from(lines.map((l) => `${l}\n`).join(''))]) };
    const code = await script([...argv], io);
    const clean = redact(env, s.stdout(), s.stderr());
    return { code, stdout: clean.texts[0]!, stderr: clean.texts[1]!, secretHits: clean.hits };
  } finally {
    resetDefaultRunnerForTests();
  }
}

export interface IdentityArgs {
  readonly company?: string;
  readonly user?: string;
  readonly reason?: string;
  readonly replace?: string;
}

/** The command line of 5.8, with `--reason` given to the commands that need one. */
export function identityArgs(command: string, o: IdentityArgs): string[] {
  return [
    command, '--operator', OPERATOR,
    ...(o.company === undefined ? [] : ['--company', o.company]),
    ...(o.user === undefined ? [] : ['--user', o.user]),
    ...(o.reason === undefined ? [] : ['--reason', o.reason]),
    ...(o.replace === undefined ? [] : ['--replace', o.replace]),
  ];
}

export const identity = (argv: readonly string[], lines?: readonly string[], env: Record<string, string | undefined> = scriptEnv()) =>
  drive(run, argv, lines, env);

export const tenant = (argv: readonly string[], lines?: readonly string[], env: Record<string, string | undefined> = scriptEnv()) =>
  drive(runTenantScript, argv, lines, env);

/** A command that must succeed; returns its result line. */
export async function ok(argv: readonly string[], lines?: readonly string[]): Promise<Record<string, unknown>> {
  const r = await identity(argv, lines);
  if (r.code !== 0) throw new Error(`gate: ${argv[0]} exited ${r.code}: ${JSON.stringify(outcomeLines(r).at(-1))}`);
  expect(r.secretHits).toBe(0);
  return resultOf(r);
}

export const REFUSALS = {
  USAGE_ERROR: [1, 'The command or its options are not valid.'],
  VALIDATION_ERROR: [1, undefined],
  ADDRESS_IN_USE: [3, 'That e-mail address cannot be used. Nothing was changed.'],
  CEO_EXISTS: [3, 'This company already has a CEO. Nothing was changed.'],
  NOT_FOUND: [3, undefined], // the company's and the user's sentence differ
  ADDRESS_ARCHIVED: [3, 'That address belongs to an archived account. Reactivate that account, or use another address. Nothing was changed.'],
  NOT_A_CEO: [3, undefined],
  NOT_INVITED: [3, 'This user is not waiting for an invitation.'],
  INVITATION_LIMIT: [3, 'Too many links have been requested for this address. Nothing was sent. Try again later.'],
  TENANT_SUSPENDED: [3, 'This account is suspended.'],
  TENANT_TERMINATED: [3, 'This account has been closed.'],
  LAST_ACTIVE_CEO: [3, 'A company must keep at least one active CEO. Nothing was changed.'],
  USER_DEACTIVATED: [3, 'This account is archived. Nothing was changed.'],
} as const;

/** The run ended refused in exactly this way: the exit code, no result line, and the one refusal line last. */
export function refused(r: ScriptRun, code: keyof typeof REFUSALS, extra: { message?: string; option?: string } = {}): void {
  const [exit, message] = REFUSALS[code];
  expect({ exit: r.code, stdout: r.stdout, secretHits: r.secretHits }).toEqual({ exit, stdout: '', secretHits: 0 });
  expect(outcomeLines(r).filter((l) => l.outcome !== 'started')).toEqual([{
    outcome: 'refused', code,
    message: extra.message ?? message ?? expect.stringMatching(/\S/),
    ...(extra.option === undefined ? {} : { option: extra.option }),
  }]);
}
