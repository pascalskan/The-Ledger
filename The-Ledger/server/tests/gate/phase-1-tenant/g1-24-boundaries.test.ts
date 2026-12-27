/**
 * G1-24 (INV-11 and the module and script boundaries): the scanner over the real tree and over the fixture table,
 * and a subscriber named `tenant-cli` refused at start-up. Spec 9.6.
 *
 * NOT here: "a subscriber's own handler calling suspendTenant is refused". It calls the tenant module, so it is with
 * G1-23.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildRegistries, createLogger, RegistryError, type ModuleRegistration } from '../../../platform/testing/index.ts';
import { readBoundaryInputs } from '../../support/boundary-scanner.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { PROBE_EVENT_TYPES, withPlatformStubs } from '../../support/probe-modules.ts';
import { analysePhase1 } from '../../support/phase1/boundary-rules.ts';
import { SCANNER_FIXTURES } from '../../support/phase1/scanner-fixtures.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h?.close();
});

describe('G1-24 the module and script boundaries', () => {
  it('G1-24: the real tree passes', () => {
    expect(analysePhase1(readBoundaryInputs().sources)).toEqual([]);
  });

  // Without these files the CLI and admin rules would pass over nothing.
  it('G1-24: the real tree the rules read holds the CLI, the tenant index and admin.ts', () => {
    const paths = readBoundaryInputs().sources.map((s) => s.path);
    expect(paths).toEqual(expect.arrayContaining(['server/scripts/tenant.ts', 'server/modules/tenant/index.ts', 'server/modules/tenant/admin.ts']));
    // And the JavaScript rule and the identity half: the scanner's walk reaches the .cjs file.
    expect(paths).toEqual(expect.arrayContaining(['server/modules/identity/admin.ts', 'server/platform/auth/password-worker.cjs']));
  });

  it.each(SCANNER_FIXTURES.map((fixture) => [fixture.id, fixture] as const))('G1-24: fixture %s is flagged by its rule only', (_id, fixture) => {
    const rules = analysePhase1([{ path: fixture.path, text: fixture.text }]).map((v) => v.rule);
    expect([...new Set(rules)]).toEqual(fixture.rule === undefined ? [] : [fixture.rule]);
  });

  it('G1-24: a subscriber named tenant-cli is rejected at start-up', () => {
    const build = (name: string) => {
      const module: ModuleRegistration = {
        name: 'gate_named',
        subscribers: () => [{ name, eventTypes: [PROBE_EVENT_TYPES.plain], tenantStatusPolicy: 'any', handle: async () => undefined }],
      };
      return buildRegistries({
        modules: withPlatformStubs([...h.kit.modules, module]),
        process: 'worker',
        pool: h.pools.worker,
        logger: createLogger({ service: 'worker', level: 'debug', destination: createLogCapture().destination }),
        nodeEnv: 'test',
      });
    };
    expect(() => build('gate_named.ok')).not.toThrow(); // control: only the name differs
    expect(() => build('tenant-cli')).toThrow(RegistryError);
    expect(() => build('tenant-cli')).toThrow(/tenant-cli/);
  });
});
