/**
 * G2-34: the built API, started as its own process with the real password threads, while 20 people sign in at once.
 * A command row (spec 9.3): it needs `npm run build` first and measures the machine, so it runs only when asked:
 * GATE_LOAD_CHECK=1 npx vitest run --project gate g2-34
 */
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded, pollUntil } from '../../support/latch.ts';
import { newUser } from '../../support/phase2/seed.ts';
import { apiEnv, loadCheckRequested, systemEnv } from '../../support/test-env.ts';
import { FIXTURE_PASSWORD, signInAs } from '../../support/users.ts';

const SIGN_INS = 20;

/** The process's memory in MiB, now. */
function memoryMiB(pid: number): number {
  if (process.platform === 'linux') return Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1]) / 1024);
  const line = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
  return Math.round(Number(line.split('","')[4]?.replace(/\D/g, '')) / 1024);
}

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });

describe.skipIf(!loadCheckRequested())('G2-34: 20 sign-ins at once on the built API', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
  });
  afterAll(async () => {
    await h?.close();
  });

  it('G2-34: health and a signed-in GET answer within 250 ms, and every sign-in is answered', async () => {
    const reader = await newUser(h, 'ceo');
    const { accessToken } = await signInAs(h, reader);
    const people = [];
    for (let i = 0; i < SIGN_INS; i += 1) people.push(await newUser(h, 'pm', { companyId: reader.companyId }));

    const port = await freePort();
    const env = { ...systemEnv(), ...apiEnv({ NODE_ENV: 'production', LOG_LEVEL: 'info', PORT: String(port) }) };
    const child = spawn(process.execPath, [resolve('dist/index.cjs')], { env: env as NodeJS.ProcessEnv, stdio: 'ignore' });
    try {
      const url = `http://127.0.0.1:${port}`;
      const health = async () => (await fetch(`${url}/health`)).status;
      const settings = async () =>
        (await fetch(`${url}/api/v1/tenant/configuration`, { headers: { authorization: `Bearer ${accessToken}` } })).status;
      const signIn = async (email: string) => {
        const res = await fetch(`${url}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: env.APP_ORIGIN! },
          body: JSON.stringify({ email, password: FIXTURE_PASSWORD }),
        });
        await res.arrayBuffer();
        return res.status;
      };
      await pollUntil(async () => (await health().catch(() => 0)) === 200, { timeoutMs: 60_000, intervalMs: 200 });
      expect(await settings()).toBe(200);
      const alone = performance.now();
      expect(await signIn(people[0]!.email)).toBe(200);
      const oneSignInMs = Math.round(performance.now() - alone);
      const before = memoryMiB(child.pid!);

      const began = performance.now();
      let waiting = true;
      const signIns = Promise.all(people.map(({ email }) => signIn(email))).finally(() => (waiting = false));
      const times: Record<'health' | 'settings', number[]> = { health: [], settings: [] };
      let peak = before;
      while (waiting) {
        for (const [name, call] of [['health', health], ['settings', settings]] as const) {
          const at = performance.now();
          expect(await call()).toBe(200);
          if (waiting) times[name].push(Math.round(performance.now() - at));
        }
        if (process.platform === 'linux') peak = Math.max(peak, memoryMiB(child.pid!));
        await new Promise((next) => setTimeout(next, 50));
      }
      const statuses = await bounded(signIns, 60_000);
      const totalMs = Math.round(performance.now() - began);
      peak = Math.max(peak, memoryMiB(child.pid!));
      const slowest = { health: Math.max(...times.health), settings: Math.max(...times.settings) };
      writeSync(2, `G2-34 ${JSON.stringify({ node: process.version, oneSignInMs, totalMs, samples: times.health.length, slowest, memoryMiB: { before, peak } })}\n`);

      expect(times.health.length).toBeGreaterThan(5); // it did look while they waited
      expect(statuses).toEqual(Array(SIGN_INS).fill(200));
      expect(slowest.health).toBeLessThan(250);
      expect(slowest.settings).toBeLessThan(250);
    } finally {
      child.kill('SIGKILL');
    }
  }, 180_000);
});
