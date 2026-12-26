/**
 * G1-60, the missing port only: without a binding of `platform.tenantStatus` both processes refuse to start, with
 * one FATAL line naming the port (spec 5.3, OQ1-08). The registration and the module's types are in their own file.
 */
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { createLogger, startApi, startWorker, type ModuleRegistration } from '../../../platform/testing/index.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { userAuthorityStub } from '../../support/probe-modules.ts';
import '../../support/phase1/sweep.ts';
import { statusBinding } from '../../support/phase1/status-binding.ts';
import { apiEnv, workerEnv } from '../../support/test-env.ts';

const loadOptions = { appDir: tmpdir() };

async function start(process: 'api' | 'worker', modules: ModuleRegistration[]) {
  const capture = createLogCapture();
  const logger = createLogger({ service: process, level: 'debug', destination: capture.destination });
  const exits: number[] = [];
  let installed = 0;
  const common = { modules, loadOptions, exit: (code: number) => void exits.push(code), installRunner: () => void (installed += 1) };
  const running =
    process === 'api'
      ? await startApi({ ...common, logger, env: apiEnv(), port: 0 })
      : await startWorker({ ...common, logger, env: workerEnv(), handleSignals: false, startLoop: false });
  if (running) await ('close' in running ? running.close() : running.stop());
  return { started: running !== undefined, exits, installed, fatal: capture.atLevel('FATAL').map((line) => String(line.message)) };
}

describe('G1-60 the tenant status port must be bound', () => {
  it.each(['api', 'worker'] as const)('G1-60: the %s refuses to start with one FATAL line naming the port', async (process) => {
    const result = await start(process, []);
    expect({ ...result, fatal: result.fatal.length }).toEqual({ started: false, exits: [1], installed: 0, fatal: 1 });
    expect(result.fatal[0]).toContain('"platform.tenantStatus"');
  });

  it.each(['api', 'worker'] as const)('G1-60 control: the %s starts once the port is bound', async (process) => {
    expect(await start(process, [statusBinding, userAuthorityStub])).toEqual({ started: true, exits: [], installed: 1, fatal: [] });
  });
});
