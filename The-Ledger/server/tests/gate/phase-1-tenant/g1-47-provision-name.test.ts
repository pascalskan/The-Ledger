/** G1-47: `provision --name` through the script (spec 4.1, 9.8). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { describeInput, edgeInputs, verdict } from '../../support/phase1/edge-inputs.ts';
import { snapshot } from '../../support/phase1/tenant-app.ts';
import { companyState } from '../../support/phase1/tenant-db.ts';
import { outcomeLines, provisionArgs, resultOf, runTenant } from '../../support/phase1/tenant-script.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});

afterAll(async () => {
  await h?.close();
});

/** Compared without `expect`, so that a difference is reported with its input and seed. */
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

describe('G1-47 provision --name', () => {
  it('G1-47: provision --name, every boundary: exit 0 stored trimmed, or exit 1', async () => {
    const problems: string[] = [];
    // A value starting "-" is an option to the parser, not a value; NUL cannot be in a process argument.
    for (const input of edgeInputs('legalName', 0).filter((i) => !i.startsWith('-') && !i.includes('\u0000'))) {
      const expected = verdict('legalName', input);
      const before = await snapshot(h);
      const r = await runTenant(provisionArgs({ name: input }));
      const label = describeInput('legalName', input);
      if (r.code !== (expected.accepted ? 0 : 1)) problems.push(`${label}: exit ${r.code}`);
      if (r.code === 0) {
        const state = await companyState(h, String(resultOf(r).companyId));
        if (state.company?.name !== expected.stored) problems.push(`${label}: not stored trimmed`);
      } else {
        if (!same(await snapshot(h), before)) problems.push(`${label}: a refusal changed rows`);
        if (outcomeLines(r).length !== 1 || /\bat .+:\d+:\d+/.test(r.stderr)) problems.push(`${label}: more than the one refusal line`);
      }
    }
    expect(problems).toEqual([]);
  }, 120_000);
});
