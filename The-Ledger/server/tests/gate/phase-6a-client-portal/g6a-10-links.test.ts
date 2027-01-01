/** PHASE-6a-client-portal.md §9: G6a-10, G6a-11, G6a-34, with the link rules of §4.2, §4.6 and §4.7. */
import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { TEST_APP_ORIGIN } from '../../support/keys.ts';
import { bounded } from '../../support/latch.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import {
  NEW_PASSWORD,
  PASSWORD,
  ageLinks,
  ceoToken,
  expectCode,
  freshAddress,
  invite,
  lastPortalToken,
  login,
  newClient,
  portal,
  portalAccounts,
  portalGate,
  portalMails,
  portalModules,
  setClientStatus,
  setPassword,
  staff,
  activate,
  tokenIn,
  type Account,
  type PortalGate,
} from '../../support/phase6a/app.ts';
import { seedPortalFixture, type Fixture } from '../../support/phase6a/fixture.ts';
import { secretToken } from '../../support/phase2/seed.ts';
import { deliver } from '../../support/phase2/users-api.ts';
import { FIXTURE_PASSWORD } from '../../support/users.ts';

let h: Harness;
let f: Fixture;
let gate: PortalGate;
let accounts: Record<'x' | 'y' | 'other', Account>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  f = await seedPortalFixture(h);
  gate = await portalGate(h);
  accounts = await portalAccounts(gate, f);
}, 60_000);
afterAll(async () => {
  await h?.close();
});

const company = () => f.users.companyId;
const run = () => deliver(h, gate.worker, company());
const client = () => newClient(h, company(), f.users.ceo);

const tokenRows = async (accountId: string) =>
  (await h.ownerQuery<{ purpose: string; used: boolean; superseded: boolean; hours: number; token_hash: Buffer }>(
    `SELECT purpose, used_at IS NOT NULL AS used, superseded_at IS NOT NULL AS superseded,
            round(extract(epoch FROM expires_at - created_at) / 3600)::int AS hours, token_hash
       FROM portal.password_tokens WHERE account_id = $1 ORDER BY created_at`,
    [accountId],
  )).rows;

const hashOf = (token: string): Buffer => createHash('sha256').update(Buffer.from(token.slice(token.indexOf('.') + 1), 'base64url')).digest();

const askReset = (email: string) => portal(gate, 'post', '/auth/password-reset', { body: { email } });

/** A staff route under `/api/v1/auth`, with no token. */
const staffAuth = (path: string, body: object) => request(gate.app).post(`/api/v1/auth${path}`).set('Origin', TEST_APP_ORIGIN).send(body);

describe('G6a-10: a set-password link', () => {
  it('lasts 72 hours as an invitation, is stored hashed, and works once', async () => {
    const account = await invite(gate, await client());
    const token = lastPortalToken(gate.email, account.email);
    const rows = await tokenRows(account.accountId);
    expect(rows.map((r) => [r.purpose, r.used, r.superseded, r.hours])).toEqual([['invitation', false, false, 72]]);
    expect(rows[0]!.token_hash.equals(hashOf(token))).toBe(true);
    expect((await setPassword(gate, token)).status).toBe(204);
    expectCode(await setPassword(gate, token, NEW_PASSWORD), 400, 'INVALID_LINK');
    expect((await login(gate, account.email, NEW_PASSWORD)).status).toBe(401);
    expect((await login(gate, account.email, PASSWORD)).status).toBe(200);
  });

  it('does not sign the person in, and a password refused for its form leaves the link as it was', async () => {
    const account = await invite(gate, await client());
    const token = lastPortalToken(gate.email, account.email);
    const short = await setPassword(gate, token, 'short');
    expect(short.status).toBe(400);
    expect((await tokenRows(account.accountId))[0]).toMatchObject({ used: false, superseded: false });
    const done = await setPassword(gate, token);
    expect([done.status, done.headers['set-cookie'], done.text]).toEqual([204, undefined, '']);
  });

  it('is refused when it has expired, and a reset lasts 1 hour', async () => {
    const account = await activate(gate, await client());
    expect((await askReset(account.email)).status).toBe(202);
    await run();
    const token = lastPortalToken(gate.email, account.email);
    const reset = (await tokenRows(account.accountId)).at(-1)!;
    expect([reset.purpose, reset.hours]).toEqual(['reset', 1]);
    expect(token).toContain('.');
    // A link's times cannot be changed, so one made in the past is put in its place, and one made now after it.
    const put = async (expiresInSeconds: number): Promise<string> => {
      const made = secretToken(company());
      await h.ownerQuery('UPDATE portal.password_tokens SET superseded_at = clock_timestamp() WHERE account_id = $1 AND used_at IS NULL AND superseded_at IS NULL', [account.accountId]);
      await h.ownerQuery(
        `INSERT INTO portal.password_tokens (company_id, account_id, purpose, token_hash, address_hash, created_at, expires_at)
         VALUES ($1, $2, 'reset', $3, sha256(convert_to($4, 'UTF8')), clock_timestamp() - interval '1 hour', clock_timestamp() + make_interval(secs => $5))`,
        [company(), account.accountId, made.hash, account.email, expiresInSeconds],
      );
      return made.token;
    };
    expectCode(await setPassword(gate, await put(-1), NEW_PASSWORD), 400, 'INVALID_LINK');
    expect((await login(gate, account.email)).status).toBe(200);
    expect((await setPassword(gate, await put(60), NEW_PASSWORD)).status).toBe(204);
    expect((await login(gate, account.email, NEW_PASSWORD)).status).toBe(200);
  });

  it('is dead after the address changes, the new address gets an invitation and the old one can no longer sign in', async () => {
    const c = await client();
    const account = await invite(gate, c);
    const old = lastPortalToken(gate.email, account.email);
    const next = freshAddress('moved');
    const res = await staff(gate, 'patch', `/client-portal/accounts/${account.accountId}`, await ceoToken(h, c.ceo), { email: next });
    expect([res.status, res.body.data.email, res.body.data.status]).toEqual([200, next, 'invited']);
    expectCode(await setPassword(gate, old), 400, 'INVALID_LINK');
    await run();
    expect((await setPassword(gate, lastPortalToken(gate.email, next))).status).toBe(204);
  });

  it('an older link is dead once a newer one is sent: one live link per account', async () => {
    const c = await client();
    const account = await invite(gate, c);
    const first = lastPortalToken(gate.email, account.email);
    await ageLinks(h, account.email);
    expect((await staff(gate, 'post', `/client-portal/accounts/${account.accountId}/send-link`, await ceoToken(h, c.ceo))).status).toBe(202);
    await run();
    const second = lastPortalToken(gate.email, account.email);
    expect(second).not.toBe(first);
    expect((await tokenRows(account.accountId)).filter((r) => !r.used && !r.superseded)).toHaveLength(1);
    expectCode(await setPassword(gate, first), 400, 'INVALID_LINK');
    expect((await setPassword(gate, second)).status).toBe(204);
  });

  it('of staff is refused on the portal, and a portal link is refused by staff; each still works on its own side', async () => {
    const shared = f.sharedAddress;
    await ageLinks(h, shared);
    await h.ownerQuery(`DELETE FROM identity.sign_in_attempts WHERE address_hash = sha256(convert_to($1, 'UTF8'))`, [shared]);
    gate.email.clear();
    expect((await staffAuth('/password-reset', { email: shared })).status).toBe(202);
    expect((await askReset(shared)).status).toBe(202);
    await run();
    const staffMail = gate.email.sent.filter((m) => m.to === shared && m.kind === 'reset').at(-1);
    const staffOnly = tokenIn(staffMail as Parameters<typeof tokenIn>[0]);
    const portalOnly = lastPortalToken(gate.email, shared);
    expectCode(await setPassword(gate, staffOnly, NEW_PASSWORD), 400, 'INVALID_LINK');
    expectCode(await staffAuth('/password-reset/confirm', { token: portalOnly, password: NEW_PASSWORD }), 400, 'INVALID_LINK');
    expect((await setPassword(gate, portalOnly, PASSWORD)).status).toBe(204);
    expect((await staffAuth('/password-reset/confirm', { token: staffOnly, password: FIXTURE_PASSWORD })).status).toBe(204);
  });
});

describe('§4.2 and §4.7: asking for a reset', () => {
  const sentTo = async (email: string): Promise<string[]> => {
    await run();
    return portalMails(gate.email, email).map((m) => m.kind);
  };

  it('answers 202 with the same bytes whatever the address, and only an account that may sign in gets a link', async () => {
    const invited = await invite(gate, await client());
    const active = await activate(gate, await client());
    const c = await client();
    const gone = await activate(gate, c);
    expect((await staff(gate, 'post', `/client-portal/accounts/${gone.accountId}/deactivate`, await ceoToken(h, c.ceo))).status).toBe(200);
    const offClient = await client();
    const off = await activate(gate, offClient);
    await setClientStatus(gate, offClient, 'inactive');
    const addresses = [freshAddress('nobody'), invited.email, active.email, gone.email, off.email];
    for (const email of addresses) await ageLinks(h, email);
    gate.email.clear();
    const answers = [];
    for (const email of addresses) answers.push(await askReset(email));
    expect(answers.map((r) => [r.status, r.text])).toEqual(addresses.map(() => [202, '']));
    await run();
    expect(addresses.map((email) => portalMails(gate.email, email).map((m) => m.kind))).toEqual([
      [],
      ['portal_invitation'],
      ['portal_reset'],
      [],
      [],
    ]);
  });

  it('sends one link per address in 5 minutes and answers the same for the second', async () => {
    const account = await activate(gate, await client());
    await ageLinks(h, account.email);
    gate.email.clear();
    expect((await askReset(account.email)).status).toBe(202);
    expect((await askReset(account.email)).status).toBe(202);
    expect(await sentTo(account.email)).toEqual(['portal_reset']);
  });

  it('refuses a request with another origin', async () => {
    const res = await portal(gate, 'post', '/auth/password-reset', { body: { email: freshAddress() }, origin: 'https://elsewhere.example' });
    expect(res.status).toBe(403);
  });
});

describe('G6a-11: the portal and staff counters of one address are apart', () => {
  it('a portal address blocked for sign-in and for links leaves the member of staff untouched', async () => {
    const shared = f.sharedAddress;
    for (let i = 0; i < 5; i += 1) await login(gate, shared, 'wrong password entirely');
    expectCode(await login(gate, shared, PASSWORD), 429, 'TOO_MANY_ATTEMPTS');
    const res = await staffAuth('/login', { email: shared, password: FIXTURE_PASSWORD });
    expect([res.status, res.body.data?.next]).toEqual([200, 'code']);
    await ageLinks(h, shared);
    await h.ownerQuery(`UPDATE identity.sign_in_attempts SET blocked_until = clock_timestamp() - interval '1 second' WHERE address_hash = sha256(convert_to($1, 'UTF8'))`, [shared]);
    gate.email.clear();
    expect((await askReset(shared)).status).toBe(202);
    expect((await staffAuth('/password-reset', { email: shared })).status).toBe(202);
    await run();
    expect(gate.email.sent.filter((m) => m.to === shared).map((m) => m.kind).sort()).toEqual(['portal_reset', 'reset']);
  });

  it('a staff address blocked for sign-in, with resets asked for the portal address, leaves the portal account untouched', async () => {
    const shared = f.sharedAddress;
    await h.ownerQuery(`UPDATE portal.sign_in_attempts SET failure_count = 0, blocked_until = NULL WHERE address_hash = sha256(convert_to($1, 'UTF8'))`, [shared]);
    for (let i = 0; i < 5; i += 1) await staffAuth('/login', { email: shared, password: 'wrong password entirely' });
    expectCode(await staffAuth('/login', { email: shared, password: FIXTURE_PASSWORD }), 429, 'TOO_MANY_ATTEMPTS');
    await staffAuth('/password-reset', { email: shared });
    await staffAuth('/password-reset', { email: shared });
    expect((await login(gate, shared, PASSWORD)).status).toBe(200);
    gate.email.clear();
    expect((await askReset(shared)).status).toBe(202);
    await run();
    expect(portalMails(gate.email, shared).map((m) => m.kind)).toEqual(['portal_reset']);
  });
});

describe('G6a-34: a link while e-mail is off, failing, or overtaken during the send', () => {
  const eventRows = async (accountId: string) =>
    (await h.ownerQuery<{ status: string }>(
      `SELECT status FROM intelligence.event_outbox WHERE event_type = 'PortalPasswordLinkRequested' AND source_object_id = $1 ORDER BY created_at`,
      [accountId],
    )).rows.map((r) => r.status);

  /** Provisioned but not yet delivered. */
  async function asked() {
    const c = await client();
    const email = freshAddress('pending');
    await drainOutbox(h);
    const res = await staff(gate, 'post', '/client-portal/accounts', await ceoToken(h, c.ceo), {
      clientId: c.clientId,
      email,
      contactName: 'Gate Contact',
      allSites: true,
    });
    expect(res.status).toBe(201);
    return { ...c, email, accountId: res.body.data.accountId as string };
  }

  it('e-mail off: the link is logged as not sent, no token is stored, and it is never sent later', async () => {
    const account = await asked();
    const off = await h.createTestWorker({ modules: await portalModules(gate.clock.now) });
    h.logs.clear();
    gate.email.clear();
    await deliver(h, off, account.companyId);
    await off.stop();
    expect(h.logs.withMessage('password_link_not_sent')).toEqual([expect.objectContaining({ accountId: account.accountId, purpose: 'invitation' })]);
    expect(await tokenRows(account.accountId)).toEqual([]);
    expect(await eventRows(account.accountId)).toEqual(['delivered']);
    await run();
    expect([portalMails(gate.email, account.email), await tokenRows(account.accountId)]).toEqual([[], []]);
  });

  it('a send that keeps failing is tried until its tries are used, then given up, with no token', async () => {
    const account = await asked();
    gate.email.clear();
    gate.email.mode = 'fail';
    try {
      await deliver(h, gate.worker, account.companyId);
    } finally {
      gate.email.mode = 'accept';
    }
    expect(portalMails(gate.email, account.email)).toHaveLength(5);
    expect(await eventRows(account.accountId)).toEqual(['dead_lettered']);
    expect(await tokenRows(account.accountId)).toEqual([]);
    for (const message of portalMails(gate.email, account.email)) expectCode(await setPassword(gate, tokenIn(message)), 400, 'INVALID_LINK');
  });

  for (const what of ['the address is changed', 'the account is deactivated'] as const) {
    it(`${what} during the send: the link sent is dead and no token of it is stored`, async () => {
      const account = await asked();
      gate.email.clear();
      const latch = gate.email.hold();
      const sending = gate.worker.worker.runOnce();
      await bounded(latch.reached, 20_000, 'the send');
      const ceo = await ceoToken(h, account.ceo);
      const next = freshAddress('during');
      const res =
        what === 'the address is changed'
          ? await staff(gate, 'patch', `/client-portal/accounts/${account.accountId}`, ceo, { email: next })
          : await staff(gate, 'post', `/client-portal/accounts/${account.accountId}/deactivate`, ceo);
      expect(res.status).toBe(200);
      latch.release();
      await sending;
      const [sent] = portalMails(gate.email, account.email);
      const token = tokenIn(sent!);
      expect((await tokenRows(account.accountId)).filter((r) => r.token_hash.equals(hashOf(token)))).toEqual([]);
      expect(await tokenRows(account.accountId)).toEqual([]);
      expectCode(await setPassword(gate, token), 400, 'INVALID_LINK');
      await run();
    });
  }
});
