/**
 * G1-58 (INV-13): what the script prints. stdout is one line of the fixed fields; on stderr the script's own
 * `outcome` lines hold the fixed fields too (the logger's lines have their own, and are searched for markers like
 * everything else).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { marker } from '../../support/phase1/markers.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import {
  assertRefused,
  lifecycleArgs,
  outcomeLines,
  provisionArgs,
  resultOf,
  runTenant,
  SHOW_KEYS,
  STARTED,
  type ScriptRun,
} from '../../support/phase1/tenant-script.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
});
afterAll(async () => {
  await h?.close();
});

const ALLOWED = ['outcome', 'command', 'companyId', 'currency', 'status', 'code', 'message', 'option', 'scriptRunId', 'ceoUserId', ...SHOW_KEYS];

function expectClean(r: ScriptRun, markers: readonly string[]): void {
  const all = r.stdout + r.stderr;
  expect({ markers: markers.filter((m) => all.includes(m)).length, secretHits: r.secretHits, url: /postgres(ql)?:\/\//.test(all) }).toEqual({
    markers: 0,
    secretHits: 0,
    url: false,
  });
  // every line on stderr is JSON: a stack trace or a bare print would slip past the key check (a count, never the text)
  const unparsed = r.stderr.split('\n').filter((line) => {
    try {
      return line !== '' && typeof JSON.parse(line) !== 'object';
    } catch {
      return true;
    }
  });
  expect(unparsed.length).toBe(0);
  const stdout = r.stdout === '' ? [] : [resultOf(r)];
  for (const line of [...stdout, ...outcomeLines(r)]) expect(Object.keys(line).filter((k) => !ALLOWED.includes(k))).toEqual([]);
  // G1-70: of the logger's lines, only the WARN line for a refused command names a command
  const logged = r.stderr.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Record<string, unknown>);
  expect(logged.filter((line) => !('outcome' in line) && 'command' in line && line.level !== 'WARN')).toEqual([]);
}

describe('G1-58 output hygiene', () => {
  it('G1-58: every command with marker inputs prints only the fixed fields and no marker', async () => {
    const markers = [marker('name'), marker('operator'), marker('reason')];
    const [name, operatorName, reason] = markers as [string, string, string];
    const asOperator = (args: string[]) => args.map((a, i) => (args[i - 1] === '--operator' ? operatorName : a));
    const provisioned = await runTenant(asOperator(provisionArgs({ name })));
    expect(provisioned.code).toBe(0);
    const id = String(resultOf(provisioned).companyId);
    expectClean(provisioned, markers);
    for (const command of ['suspend', 'reactivate', 'change-plan', 'terminate'] as const) {
      const r = await runTenant(asOperator(lifecycleArgs(command, id, reason)));
      expect({ command, exit: r.code }).toEqual({ command, exit: 0 });
      expect(Object.keys(resultOf(r)).sort()).toEqual(['companyId', 'outcome', 'scriptRunId', 'status']);
      expectClean(r, markers);
      const again = await runTenant(asOperator(lifecycleArgs(command, id, reason)));
      expect({ command, exit: again.code }).toEqual({ command, exit: 3 }); // and its refusal
      expectClean(again, markers);
    }
    const shown = await runTenant(['show', '--company', id]);
    expect(shown.code).toBe(0);
    expect(Object.keys(resultOf(shown)).sort()).toEqual([...SHOW_KEYS].sort());
    expectClean(shown, markers);
    // values that are refused are not echoed either
    for (const args of [provisionArgs({ name, plan: reason }), provisionArgs({ name, currency: reason }), [`--${reason}`], [reason]]) {
      const r = await runTenant(args);
      expect(r.code === 0).toBe(false);
      expectClean(r, markers);
    }
  });

  it('G1-58: a provision that fails after the id line printed the id first, and left no company', async () => {
    const name = marker('name');
    const r = await withRevoked(h, 'audit.audit_entries', 'INSERT', () => runTenant(provisionArgs({ name })));
    assertRefused(r, 'INTERNAL_ERROR', undefined, [STARTED]);
    expectClean(r, [name]);
    const id = String(outcomeLines(r)[0]!.companyId);
    assertRefused(await runTenant(['show', '--company', id]), 'NOT_FOUND');
    // control: with the privilege restored the same command succeeds
    expect((await runTenant(provisionArgs({ name }))).code).toBe(0);
  });

  it('G1-58: the started line is written before the transaction writes anything', async () => {
    const spy = spyOnStatements();
    const inserts = () => spy.statements.filter((s) => /insert\s+into\s+"?tenant"?\./i.test(s.text)).length;
    let atStarted: number | undefined;
    try {
      const r = await runTenant(provisionArgs(), undefined, (chunk) => {
        if (chunk.includes('"started"')) atStarted = inserts();
      });
      expect(r.code).toBe(0);
      expect({ atStarted, after: inserts() }).toEqual({ atStarted: 0, after: 3 });
    } finally {
      spy.restore();
    }
  });
});
