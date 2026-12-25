/** G1-60: a second module claiming `/tenant` stops the start-up, naming the cause. */
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

describe('G1-60 the namespace', () => {
  it('G1-60: a second module claiming /tenant fails at start-up, naming it', async () => {
    await expect(h.buildApp({ modules: [tenantModule] })).resolves.toBeDefined(); // the control
    const second: ModuleRegistration = { name: 'gate_claims', apiRouters: { '/tenant': () => Router() } };
    await expect(h.buildApp({ modules: [tenantModule, second] })).rejects.toThrow(/\/tenant\b/);
  });
});
