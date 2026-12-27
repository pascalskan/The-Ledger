/**
 * G1-70: the suite-wide log sweep, and that it fails. The hook itself is support/log-capture (installed with every
 * gate file; the coverage rules in g1-00-harness check that). Each case here plants ONE marker by one route a process
 * or logger of the G1 tests writes by, and takes the finding, so that the hook does not fail this file; the `it.fails`
 * cases leave it to the hook. The tenant-status refusal's request line is checked at the end.
 */
import { writeSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createScriptLogger } from '../../../platform/system/index.ts';
import { createLogger } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { createLogCapture, discardCapture, outputCapture, takeForbiddenLines } from '../../support/log-capture.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { marker } from '../../support/phase1/markers.ts';
import { ensureProbeListTable } from '../../support/phase1/probe-list-table.ts';
import { createListModule } from '../../support/phase1/probe-modules.ts';
import { scriptIo } from '../../support/phase1/sweep-coverage.ts';
import { spawnCli } from '../../support/phase1/spawn-cli.ts';
import { statusBinding } from '../../support/phase1/status-binding.ts';
import { apiEnv, testUrls } from '../../support/test-env.ts';
import { randomUUID } from 'node:crypto';
import { PROCESS_TEST_TIMEOUT_MS } from '../../support/latch.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await h.pools.owner.withClient((client) => ensureProbeListTable(client));
});
afterAll(async () => {
  await h?.close();
});

// Aliases: the coverage rule of g1-00 reports a logger without a destination, and here that is the point.
const scriptLoggerAsTheScriptMayMakeIt = createScriptLogger;
const loggerWithoutDestination = createLogger;

const ROUTES: Array<[string, (text: string) => unknown]> = [
  ['the script logger with its default destination (stderr)', (text) => scriptLoggerAsTheScriptMayMakeIt('debug').debug(text)],
  ['a platform logger with its default destination (stdout)', (text) => loggerWithoutDestination({ service: 'api' }).info({ detail: text })],
  ['a logger on a capture', (text) => loggerWithoutDestination({ service: 'api', destination: createLogCapture().destination }).info(text)],
  ['the in-process script writing to its io.stderr', (text) => scriptIo({}, createLogCapture()).io.stderr.write(`${text}\n`)],
  ['process.stdout', (text) => process.stdout.write(`${text}\n`)],
  ['process.stderr', (text) => process.stderr.write(`${text}\n`)],
  ['file descriptor 2', (text) => writeSync(2, `${text}\n`)],
  ['console.log', (text) => console.log(text)],
  ['console.error', (text) => console.error('%s', text)],
];

describe('G1-70 the sweep fails when one marker is logged', () => {
  it.each(ROUTES)('G1-70: through %s', (_route, write) => {
    takeForbiddenLines(); // anything earlier would already have failed its own test
    write(marker('route'));
    expect(takeForbiddenLines()).toBeGreaterThan(0);
  });

  it('G1-70: through a spawned process', async () => {
    const planted = marker('child');
    await spawnCli({ script: 'server/tests/support/phase1/fixtures-smoke.cli.ts', args: ['echo', planted], env: {}, capture: createLogCapture() });
    expect(takeForbiddenLines()).toBeGreaterThan(0);
  }, PROCESS_TEST_TIMEOUT_MS);

  it.each([
    ['a database URL', () => testUrls().app],
    ['a fixture company name', () => 'Gate company 00000000'],
    ['a token', () => platformToken({ userId: h.ids.userU1, companyId: h.ids.companyA, role: 'ceo', email: syntheticEmail('g170') })],
  ])('G1-70: %s is forbidden too', (_what, value) => {
    const capture = createLogCapture();
    capture.destination.write(`${JSON.stringify({ message: value() })}\n`);
    expect(takeForbiddenLines([capture])).toBe(1);
    discardCapture(capture);
  });

  // The hook fails these; `it.fails` turns that into a pass, and without the hook they would not fail.
  it.fails('G1-70: a test whose logger leaks a marker is failed by the hook', () => {
    scriptLoggerAsTheScriptMayMakeIt('info').info({ reason: marker('hook') }, 'gate: a deliberate leak');
  });

  it('G1-70: the control: the hook passes a test that logs no forbidden string', () => {
    scriptLoggerAsTheScriptMayMakeIt('info').info('gate: nothing to hide');
    expect(takeForbiddenLines()).toBe(0);
    expect(outputCapture.everything().some((line) => line.includes('gate: nothing to hide'))).toBe(true);
  });
});

describe('G1-70 the tenant-status refusal', () => {
  it.each(['suspended', 'terminated'] as const)('G1-70: a %s company: one request line with the company id, nothing above DEBUG beside it', async (status) => {
    const list = createListModule();
    const { app } = await h.buildApp({ env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }), modules: [list.module, statusBinding] });
    const company = await freshCompany(h, { status });
    const token = platformToken({ userId: randomUUID(), companyId: company, role: 'ceo', email: syntheticEmail('g170') });
    const before = h.logs.lines().length;
    const res = await request(app).get('/api/v1/__list').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    const lines = h.logs.lines().slice(before);
    // One request line, at INFO; the only other line a refusal may leave is the DEBUG note of its error code.
    const requestLines = lines.filter((line) => line.message === 'request');
    expect(requestLines.length).toBe(1);
    // refused before routing, so the route template is Phase 0's `<unmatched>`
    expect(requestLines[0]).toMatchObject({ level: 'INFO', companyId: company, route: '<unmatched>', statusCode: 403 });
    expect(Object.keys(requestLines[0]!).sort()).toEqual(
      ['companyId', 'durationMs', 'level', 'message', 'method', 'requestId', 'route', 'service', 'statusCode', 'timestamp', 'userId'],
    );
    expect(lines.filter((line) => line !== requestLines[0]).map((line) => line.level)).toEqual(['DEBUG']);
    expect(list.runs()).toBe(0);
  });
});
