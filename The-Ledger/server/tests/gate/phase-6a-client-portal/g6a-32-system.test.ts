/**
 * PHASE-6a-client-portal.md §9 and §4.3: a request's steps are refused to the system (G6a-19), and a suspended or
 * terminated company's sessions are revoked by the portal's own subscriber, the company changed by the real script.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPortalModule } from '../../../modules/portal/index.ts';
import type { ModuleDeps } from '../../../platform/index.ts';
import { createExecutionContext, toCompanyId } from '../../../platform/testing/index.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { lifecycleArgs, runTenant } from '../../support/phase1/tenant-script.ts';
import { deliver } from '../../support/phase2/users-api.ts';
import { activate, ceoToken, expectCode, newClient, ownCompany, portalState, refresh, signInPortal, staff, who } from '../../support/phase6a/app.ts';
import { seedRequest } from '../../support/phase6a/requests.ts';
import { worldGate, type WorldGate } from '../../support/phase6a/world.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;
let gate: WorldGate;
/**
 * While on, a request's first reading of its context (the router's role check) is the caller's and every later one
 * (what the use case is given) is the system's: the router lets a person's request in, and the step itself is asked "as system".
 */
let asSystem = false;

function systemBehind(deps: ModuleDeps): ModuleDeps {
  const read = new WeakSet<object>();
  return {
    ...deps,
    contextOf: (req) => {
      const context = deps.contextOf(req);
      if (!asSystem || !read.has(req)) { read.add(req); return context; }
      return createExecutionContext({ companyId: context.companyId, actor: { kind: 'system', component: 'gate' } });
    },
  };
}

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  await drainOutbox(h);
  gate = await worldGate(h, {
    modules: (all) => all.map((m) => (m.name !== 'portal' ? m : {
      ...m,
      apiRouters: { ...m.apiRouters, '/client-requests': (deps: ModuleDeps) => createPortalModule().apiRouters!['/client-requests']!(systemBehind(deps)) },
    })),
  });
}, 60_000);
afterAll(async () => {
  gate?.close();
  await h?.close();
});

describe('G6a-19: every step is a person\'s', () => {
  it('the system is refused each step and nothing is written', async () => {
    const companyId = await freshCompany(h, { users: false });
    const ceo = await seedUser(h, { companyId, role: 'ceo' });
    const client = await newClient(h, companyId, ceo);
    const account = await activate(gate, client);
    const token = await ceoToken(h, ceo);
    const made = async (status: 'open' | 'acknowledged' | 'resolved') =>
      (await seedRequest(h, { companyId, clientId: client.clientId, accountId: account.accountId, by: ceo.userId, status })).requestId;
    const [open, acknowledged, resolved] = [await made('open'), await made('acknowledged'), await made('resolved')];
    const before = await portalState(h, companyId);
    asSystem = true;
    try {
      for (const [id, step, body] of [
        [open, 'acknowledge'], [open, 'decline', { reason: 'No' }], [acknowledged, 'start'],
        [acknowledged, 'resolve', { note: 'Done' }], [resolved, 'close'],
      ] as const) {
        expectCode(await staff(gate, 'post', `/client-requests/${id}/${step}`, token, body), 403, 'FORBIDDEN', step);
      }
    } finally {
      asSystem = false;
    }
    expect(await portalState(h, companyId)).toEqual(before);
    // The same call with the person's context is taken: the refusals are the actor's.
    expect((await staff(gate, 'post', `/client-requests/${open}/acknowledge`, token)).status).toBe(200);
  });
});

const sessions = async (accountId: string) =>
  (await h.ownerQuery<{ revoked_reason: string | null }>('SELECT revoked_reason FROM portal.sessions WHERE account_id = $1 ORDER BY created_at', [accountId])).rows.map((r) => r.revoked_reason);
const script = async (command: 'suspend' | 'reactivate' | 'terminate', companyId: string) =>
  expect((await runTenant(lifecycleArgs(command, companyId))).code, command).toBe(0);

describe('§4.3: the portal revokes a suspended company\'s sessions', () => {
  it('suspended: the event revokes them, and reactivation restores none', async () => {
    const client = await ownCompany(h);
    const account = await activate(gate, client);
    const old = await signInPortal(gate, account);
    await script('suspend', client.companyId);
    expect(await sessions(account.accountId)).toEqual([null]);
    await deliver(h, gate.worker, client.companyId);
    expect(await sessions(account.accountId)).toEqual(['tenant_suspended']);
    await script('reactivate', client.companyId);
    await deliver(h, gate.worker, client.companyId);
    expectCode(await who(gate, old.accessToken), 401, 'UNAUTHENTICATED');
    expect((await refresh(gate, old.cookie)).status).toBe(401);
  });

  it('an event that arrives after reactivation ends the older session and leaves the newer', async () => {
    const client = await ownCompany(h);
    const account = await activate(gate, client);
    const old = await signInPortal(gate, account);
    await script('suspend', client.companyId);
    await script('reactivate', client.companyId);
    const made = await signInPortal(gate, account);
    await deliver(h, gate.worker, client.companyId);
    expect(await sessions(account.accountId)).toEqual(['tenant_suspended', null]);
    expect((await who(gate, made.accessToken)).status).toBe(200);
    expectCode(await who(gate, old.accessToken), 401, 'UNAUTHENTICATED');
  });

  it('terminated: revoked with that reason', async () => {
    const client = await ownCompany(h);
    const account = await activate(gate, client);
    await signInPortal(gate, account);
    await script('terminate', client.companyId);
    await deliver(h, gate.worker, client.companyId);
    expect(await sessions(account.accountId)).toEqual(['tenant_terminated']);
  });
});
