/** G1-36(a): concurrent first requests share one lookup, or none at 0 (spec 9.7, 5.6). */
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens } from '../../support/companies.ts';
import { pollUntil } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { createFaultyPort } from '../../support/phase1/faulty-port.ts';
import { CONTEXT_PROBE, get, tenantApp } from '../../support/phase1/tenant-app.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});

afterAll(async () => {
  await h?.close();
});

describe('G1-36(a) single flight', () => {
  const fifty = (app: Express, token: string) => Array.from({ length: 50 }, () => get(app, CONTEXT_PROBE, token).then((r) => r.status));

  it('G1-36(a): at 5000, fifty concurrent first requests ask the port once', async () => {
    const port = createFaultyPort();
    const app = await tenantApp(h, 5_000, { modules: port.wrap([...h.kit.modules, tenantModule]) });
    const token = companyTokens(await freshCompany(h)).ceo();
    let arrived = 0;
    const server = createServer(app).on('request', () => (arrived += 1));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const held = port.hold();
    const done = Promise.all(fifty(server as unknown as Express, token));
    try {
      try {
        // all fifty must be waiting while the one lookup is still open, or later ones could just find the cache filled
        await pollUntil(async () => port.calls >= 1 && arrived === 50, { label: 'fifty requests and the first lookup' });
        await delay(500); // the token check, which nothing here can observe, comes between arrival and the lookup
        expect(port.calls).toBe(1);
      } finally {
        held.release();
      }
      expect((await done).every((s) => s === 200)).toBe(true);
    } finally {
      await new Promise((closed) => server.close(closed));
    }
    expect(port.calls).toBe(1);
  });

  it('G1-36(a): at 0, fifty concurrent requests ask fifty times', async () => {
    const port = createFaultyPort();
    const app = await tenantApp(h, 0, { modules: port.wrap([...h.kit.modules, tenantModule]) });
    const token = companyTokens(await freshCompany(h)).ceo();
    expect((await Promise.all(fifty(app, token))).every((s) => s === 200)).toBe(true);
    expect(port.calls).toBe(50);
  });
});
