/**
 * G3-22, 141 (its latch), 167, 168 and 170: two commands, or a command and a change of the actor, that overlap. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.10, 5, 9.12. A request is held on a row lock the gate's owner takes,
 * so that the other change commits while it is under way.
 */
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleDeps } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start, type Gate } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER, LOCK_USER } from '../../support/phase2/seed.ts';
import {
  ADDRESS, call, expectDone, expectRefused, expectStatus, nameOf, once, operationalGate, ROUTES, send, tokenOf, unchanged, world, WRITES, type Route,
  type World,
} from '../../support/phase3/api.ts';
import { auditEntries, loadOperational, MARKERS, operationalState } from '../../support/phase3/part-1.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const app = once<Gate>(() => operationalGate(h));
const fresh = async (): Promise<{ gate: Gate; w: World }> => {
  const gate = await app();
  return { gate, w: await world(h, gate) };
};

describe('G3-22 the list of routes', () => {
  interface Layer { route?: { path: string; methods: Record<string, boolean> }; name?: string }

  it('G3-22: the routers hold every route of the table that these rows, G3-12, G3-19 and G3-70 go through', async () => {
    const { operationalModule } = await loadOperational();
    const anything = { ports: { get: () => ({}) } } as unknown as ModuleDeps;
    const found: string[] = [];
    for (const [prefix, build] of Object.entries(operationalModule.apiRouters ?? {})) {
      const stack = (build(anything) as unknown as { stack: Layer[] }).stack;
      // A mounted sub-router would hide routes from this list.
      expect(stack.filter((layer) => !layer.route && layer.name === 'router')).toEqual([]);
      for (const { route } of stack) {
        if (route === undefined) continue;
        const path = `${prefix}${route.path === '/' ? '' : route.path}`;
        for (const method of Object.keys(route.methods)) found.push(`${method.toUpperCase()} ${path}`);
      }
    }
    // A route the table does not know is ignored until G4 (11.3).
    expect(ROUTES.map(nameOf).filter((name) => !found.includes(name))).toEqual([]);
  });
});

describe('G3-22 the actor changes while a write is under way', () => {
  /** A request by P1, or on a CEO-only route by a second CEO, held on the actor's user row. */
  const held = async (r: Route) => {
    const { gate, w } = await fresh();
    const ceoOnly = !r.roles.includes('pm');
    const user = ceoOnly ? await seedUser(h, { companyId: w.companyId, role: 'ceo' }) : w.pm1;
    const token = ceoOnly ? await tokenOf(gate, user) : w.tokens.pm1;
    const hold = await holdThenCommit(h, ceoOnly ? LOCK_GUARD_AND_USER : LOCK_USER, [user.userId]);
    return { gate, w, user, token, hold, newRole: ceoOnly ? 'pm' : 'worker' };
  };

  it.each(WRITES.map((r) => [nameOf(r), r] as const))('G3-22: control, %s held and released succeeds', async (_name, r) => {
    const { gate, w, token, hold } = await held(r);
    let answer: Promise<Response>;
    try {
      answer = start(send(gate, r, w, token));
      await waitForLockWaiters(h, 1);
    } finally {
      await hold.release();
    }
    expectDone(await answer, r);
  });

  describe.each(['demoted', 'deactivated'])('the actor is %s', (change) => {
    it.each(WRITES.map((r) => [nameOf(r), r] as const))('G3-22: %s is 403 and writes nothing', async (_name, r) => {
      const { gate, w, user, token, hold, newRole } = await held(r);
      await unchanged(h, [w.companyId], async () => {
        let answer: Promise<Response>;
        try {
          answer = start(send(gate, r, w, token));
          await waitForLockWaiters(h, 1);
          await hold.commit(
            change === 'demoted'
              ? ['UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [user.userId, newRole]]
              : [`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [user.userId]],
          );
        } finally {
          await hold.release();
        }
        expectRefused(await answer, 'FORBIDDEN', nameOf(r));
      });
    });
  });
});

describe('G3-22 a CEO is made a PM while a command both roles may use is under way', () => {
  // The right of a CEO would still pass these, so only the changed role can refuse them (5, step 3; v1.0.2).
  const SHARED = WRITES.filter((r) => r.roles.includes('ceo') && r.roles.includes('pm'));

  it.each(SHARED.map((r) => [nameOf(r), r] as const))('G3-22: %s by that CEO is 403 and writes nothing', async (_name, r) => {
    const { gate, w } = await fresh();
    const user = await seedUser(h, { companyId: w.companyId, role: 'ceo' });
    const token = await tokenOf(gate, user);
    // They also manage the site, so that the right of a PM would pass too.
    await h.ownerQuery('UPDATE operational.sites SET assigned_pm_id = $2 WHERE site_id = $1', [w.siteId, user.userId]);
    const hold = await holdThenCommit(h, LOCK_GUARD_AND_USER, [user.userId]);
    await unchanged(h, [w.companyId], async () => {
      let answer: Promise<Response>;
      try {
        answer = start(send(gate, r, w, token));
        await waitForLockWaiters(h, 1);
        await hold.commit(['UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [user.userId, 'pm']]);
      } finally {
        await hold.release();
      }
      expectRefused(await answer, 'FORBIDDEN', nameOf(r));
    });
  });
});

describe('G3-141 and G3-168 the right is taken away while the write is under way', () => {
  it('G3-141: P1 editing a client, held while the CEO reassigns the only site that gave the right, is 403', async () => {
    const { gate, w } = await fresh();
    const hold = await holdThenCommit(h, LOCK_USER, [w.pm1.userId]);
    let answer: Promise<Response>;
    let reassigned: unknown;
    try {
      answer = start(call(gate, 'patch', `/clients/${w.clientId}`, w.tokens.pm1, { paymentTermsDays: 90 }));
      await waitForLockWaiters(h, 1);
      expectStatus(await call(gate, 'post', `/sites/${w.siteId}/pm`, w.tokens.ceo, { assignedPmId: w.pm2.userId }), 200);
      reassigned = await operationalState(h, w.companyId);
    } finally {
      await hold.release();
    }
    expectRefused(await answer, 'FORBIDDEN');
    // "S": nothing since the CEO's reassignment.
    expect(await operationalState(h, w.companyId)).toEqual(reassigned);
    const read = await call(gate, 'get', `/clients/${w.clientId}`, w.tokens.ceo);
    expect(read.body.data.paymentTermsDays).toBe(30);
  });

  it("G3-168: P1's edit of their site, held on the site's row while it is reassigned, is 403 and changes nothing", async () => {
    const { gate, w } = await fresh();
    const hold = await holdThenCommit(h, 'SELECT 1 FROM operational.sites WHERE site_id = $1 FOR NO KEY UPDATE', [w.siteId]);
    let answer: Promise<Response>;
    try {
      answer = start(call(gate, 'patch', `/sites/${w.siteId}`, w.tokens.pm1, { name: 'Gate Too Late' }));
      await waitForLockWaiters(h, 1);
      await hold.commit(['UPDATE operational.sites SET assigned_pm_id = $2 WHERE site_id = $1', [w.siteId, w.pm2.userId]]);
    } finally {
      await hold.release();
    }
    expectRefused(await answer, 'FORBIDDEN');
    const read = await call(gate, 'get', `/sites/${w.siteId}`, w.tokens.ceo);
    expect([read.body.data.name, read.body.data.assignedPm.userId]).toEqual([MARKERS.siteName, w.pm2.userId]);
    expect(await auditEntries(h, w.companyId, { type: 'site_updated' })).toEqual([]);
  });
});

describe('G3-167 two edits of one address at once', () => {
  it.each<[string, string, (w: World) => string, (w: World) => string, (value: string) => unknown, (row: never) => string, string]>([
    [
      'a client', 'SELECT 1 FROM operational.clients WHERE client_id = $1 FOR NO KEY UPDATE', (w) => w.clientId, (w) => `/clients/${w.clientId}`,
      (value) => ({ billingAddress: value }), (row: never) => (row as { billingAddress: string }).billingAddress, 'MARKER-BILLING-ADDRESS',
    ],
    [
      'a site', 'SELECT 1 FROM operational.sites WHERE site_id = $1 FOR NO KEY UPDATE', (w) => w.siteId, (w) => `/sites/${w.siteId}`,
      (value) => ({ address: { ...ADDRESS, street: value } }), (row: never) => (row as { address: { street: string } }).address.street, 'Gate Street 1',
    ],
  ])('G3-167: %s keeps the original and then the first new value', async (_what, lock, id, path, body, value, original) => {
    const { gate, w } = await fresh();
    const hold = await holdThenCommit(h, lock, [id(w)]);
    let first: Promise<Response>;
    let second: Promise<Response>;
    try {
      first = start(call(gate, 'patch', path(w), w.tokens.pm1, body('Gate First New')));
      await waitForLockWaiters(h, 1);
      second = start(call(gate, 'patch', path(w), w.tokens.ceo, body('Gate Second New')));
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    expectStatus(await first, 200);
    expectStatus(await second, 200);
    const history = await call(gate, 'get', `${path(w)}/previous-addresses`, w.tokens.ceo);
    expectStatus(history, 200);
    // Newest first.
    expect(history.body.data.map(value)).toEqual(['Gate First New', original]);
    expect(history.body.data.map((r: { replacedBy: { userId: string } }) => r.replacedBy.userId)).toEqual([w.ceo.userId, w.pm1.userId]);
  });
});

describe('G3-170 two first labels for one PM at once', () => {
  it('G3-170: both are 200 and there is one row, holding the second label: that of the later audit entry', async () => {
    const { gate, w } = await fresh();
    const second = await seedUser(h, { companyId: w.companyId, role: 'ceo' });
    const secondToken = await tokenOf(gate, second);
    const path = `/workers/managers/${w.pm2.userId}`;
    // Both actors' rows, so that the two requests are under way together whatever the use case locks. One statement:
    // the owner pool has two connections, and the wait below needs the other.
    const hold = await holdThenCommit(h, 'SELECT 1 FROM identity.users WHERE user_id = ANY($1::uuid[]) FOR NO KEY UPDATE', [
      [w.ceo.userId, second.userId],
    ]);
    let answers: Array<Promise<Response>> = [];
    try {
      answers = [
        start(call(gate, 'post', path, w.tokens.ceo, { profileLabel: 'Gate First' })),
        start(call(gate, 'post', path, secondToken, { profileLabel: 'Gate Second' })),
      ];
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    for (const answer of answers) expectStatus(await answer, 200);
    const rows = await h.ownerQuery<{ profile_label: string }>('SELECT profile_label FROM operational.pm_profiles WHERE user_id = $1', [w.pm2.userId]);
    expect(rows.rows).toHaveLength(1);
    // Which came second is read from the log, in the order it was written.
    const entries = await auditEntries(h, w.companyId, { type: 'pm_profile_updated' });
    expect(entries.map((e) => e.actor_id).sort()).toEqual([w.ceo.userId, second.userId].sort());
    expect(rows.rows[0]!.profile_label).toBe(entries[1]!.actor_id === w.ceo.userId ? 'Gate First' : 'Gate Second');
  });
});

describe('G3-22 grows', () => {
  it.todo('G3-22 (waits for 3.2): job, schedule and request routes; (waits for 3.3): shift and held-hours routes');
});
