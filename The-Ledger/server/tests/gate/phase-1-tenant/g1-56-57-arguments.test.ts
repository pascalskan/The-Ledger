/** G1-56 and G1-57: who is acting, why, and the termination confirmation (spec 4.4, 5.4). */
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { companyState, OPERATOR, written } from '../../support/phase1/tenant-db.ts';
import { assertRefused, lifecycleArgs, provisionArgs, resultOf, runTenant, type LineCode } from '../../support/phase1/tenant-script.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

/** `args` with the option's value replaced, or with the option and its value removed when `value` is undefined. */
function withOption(args: readonly string[], option: string, value: string | undefined): string[] {
  const at = args.indexOf(option);
  if (at < 0) throw new Error(`gate: ${option} is not in the arguments`);
  return [...args.slice(0, at), ...(value === undefined ? [] : [option, value]), ...args.slice(at + 2)];
}

async function refusedUnchanged(args: readonly string[], company: string, code: LineCode, option?: string): Promise<void> {
  const counts = await written(h);
  const before = await companyState(h, company);
  assertRefused(await runTenant(args), code, option);
  expect(await written(h)).toEqual(counts);
  expect(await companyState(h, company)).toEqual(before);
}

const BAD_OPERATORS: Array<[string, string | undefined, LineCode]> = [
  ['missing', undefined, 'USAGE_ERROR'],
  ['empty', '', 'VALIDATION_ERROR'],
  ['101 characters', 'o'.repeat(101), 'VALIDATION_ERROR'],
  ['holding a newline', 'Gate\nOperator', 'VALIDATION_ERROR'],
  ['holding <', 'Gate <Operator', 'VALIDATION_ERROR'],
];

describe('G1-56 the operator', () => {
  it.each(BAD_OPERATORS)('G1-56: an operator %s is exit 1 with option --operator, and nothing is written', async (_what, value, code) => {
    const company = await freshCompany(h);
    await refusedUnchanged(withOption(lifecycleArgs('suspend', company), '--operator', value), company, code, '--operator');
    await refusedUnchanged(withOption(provisionArgs(), '--operator', value), company, code, '--operator');
  });

  it('G1-56: a valid name is recorded with the operating-system user and a fresh run id', async () => {
    const seen: Array<{ operator: string; hostAccount: string; scriptRunId: string }> = [];
    for (const [name, command] of [[OPERATOR, 'suspend'], ['Second Gate Operator', 'suspend']] as const) {
      const company = await freshCompany(h);
      const r = await runTenant(withOption(lifecycleArgs(command, company), '--operator', name));
      expect(r.code).toBe(0);
      const audit = (await companyState(h, company)).audit;
      const admin = (audit[0]!.metadata as { platformAdmin: (typeof seen)[number] }).platformAdmin;
      expect({ operator: admin.operator, hostAccount: admin.hostAccount }).toEqual({ operator: name, hostAccount: os.userInfo().username });
      expect(admin.scriptRunId).toBe(resultOf(r).scriptRunId);
      seen.push(admin);
    }
    expect(new Set(seen.map((s) => s.scriptRunId)).size).toBe(2);
    // documented: hostAccount does not tell two operators on one account apart
    expect(new Set(seen.map((s) => s.hostAccount)).size).toBe(1);
  });
});

const BAD_REASONS: Array<[string, string | undefined, LineCode]> = [
  ['missing', undefined, 'USAGE_ERROR'],
  ['empty', '', 'VALIDATION_ERROR'],
  ['501 characters', 'r'.repeat(501), 'VALIDATION_ERROR'],
  ['of two lines', 'first\nsecond', 'VALIDATION_ERROR'],
];

describe('G1-57 the reason and the confirmation', () => {
  it.each(BAD_REASONS)('G1-57: a reason %s is exit 1 with option --reason, and nothing is written', async (_what, value, code) => {
    for (const command of ['suspend', 'terminate', 'change-plan'] as const) {
      const company = await freshCompany(h);
      await refusedUnchanged(withOption(lifecycleArgs(command, company), '--reason', value), company, code, '--reason');
    }
    const suspended = await freshCompany(h, { status: 'suspended' });
    await refusedUnchanged(withOption(lifecycleArgs('reactivate', suspended), '--reason', value), suspended, code, '--reason');
  });

  it('G1-57: terminate proceeds only when --confirm repeats the id exactly', async () => {
    let company = await freshCompany(h);
    // a different case only tests something when the id holds a letter
    while (!/[a-f]/.test(company)) company = await freshCompany(h);
    const args = lifecycleArgs('terminate', company);
    await refusedUnchanged(withOption(args, '--confirm', undefined), company, 'USAGE_ERROR', '--confirm');
    await refusedUnchanged(withOption(args, '--confirm', randomUUID()), company, 'CONFIRMATION_MISMATCH');
    await refusedUnchanged(withOption(args, '--confirm', company.toUpperCase()), company, 'CONFIRMATION_MISMATCH');
    await refusedUnchanged(withOption(args, '--confirm', ` ${company}`), company, 'CONFIRMATION_MISMATCH');
    const r = await runTenant(args);
    expect(r.code).toBe(0);
    expect((await companyState(h, company)).company!.status).toBe('terminated');
  });
});
