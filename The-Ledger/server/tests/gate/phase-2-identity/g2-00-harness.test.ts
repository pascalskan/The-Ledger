/** Controls on the helpers of the Phase 2 gate, so that a row cannot fail, or pass, because of them. */
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { gateClock } from '../../support/phase2/clock.ts';
import { identityApp } from '../../support/phase2/identity-app.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { base32Decode, totpCode, totpStep, wrongCode } from '../../support/phase2/totp.ts';
import { FIXTURE_PASSWORD, FIXTURE_PASSWORD_HASH, fixtureTotpSecret } from '../../support/users.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

describe('HARNESS(phase 2)', () => {
  it('HARNESS(totp): the RFC 6238 Appendix B values for SHA-1, and base32', () => {
    const secret = Buffer.from('12345678901234567890');
    const values: Array<[number, string]> = [
      [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'],
      [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130'],
    ];
    for (const [seconds, code] of values) expect(totpCode(secret, totpStep(new Date(seconds * 1000)), 8)).toBe(code);
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
  });

  it('HARNESS(totp): a wrong code is right for no step of the window', () => {
    const at = gateClock().now();
    const wrong = wrongCode(fixtureTotpSecret(), at);
    expect([-1, 0, 1].map((d) => totpCode(fixtureTotpSecret(), totpStep(at) + d))).not.toContain(wrong);
  });

  it('HARNESS(clock): it stands still until moved', () => {
    const clock = gateClock();
    const first = clock.now().getTime();
    expect(clock.now().getTime()).toBe(first);
    clock.advanceSteps();
    expect(totpStep(clock.now())).toBe(totpStep(new Date(first)) + 1);
  });

  it('HARNESS(users): the cached hash is bcrypt cost 12 of the fixture password', async () => {
    expect(FIXTURE_PASSWORD_HASH).toMatch(/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/);
    await expect(bcrypt.compare(FIXTURE_PASSWORD, FIXTURE_PASSWORD_HASH)).resolves.toBe(true);
  });

  it('HARNESS(engine): its hashes pass the column check and match only their password', async () => {
    const engine = passwordEngine();
    const hash = await engine.hash('gate engine password one');
    expect(hash).toMatch(/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/);
    await expect(engine.compare('gate engine password one', hash)).resolves.toBe(true);
    await expect(engine.compare('gate engine password two', hash)).resolves.toBe(false);
    await expect(engine.compare(FIXTURE_PASSWORD, FIXTURE_PASSWORD_HASH)).resolves.toBe(true);
    expect(engine.compared).toHaveLength(3);
    expect(engine.hashed()).toBe(1);
  });

  it('HARNESS(app): the app with the identity and tenant modules builds', async () => {
    const { app } = await identityApp(h);
    expect(app).toBeTypeOf('function');
  });
});
