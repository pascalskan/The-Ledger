/** Phase 4a gate: a manager's write-off request (spec 9.2: G4a-89 to 92; D-44, 4.13, 4.14, 4.17). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import {
  ask, get, inventoryGate, post, refused, replenish, scene, sent, stocked, tokenFor, writeOff, type Body, type Scene, type Stocked,
} from '../../support/phase4a/app.ts';
import { atEnd, broke, byTrigger, trial } from '../../support/phase4a/db.ts';
import { holdRowLock, pauseOn, started, waitForLockWaiters } from '../../support/phase4a/races.ts';
import { count, insert, level, seedMovement, seedRequest, snapshot, still, sumsHold } from '../../support/phase4a/seeds.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;
let g: Gate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await inventoryGate(h);
});
afterAll(async () => {
  await h?.close();
});

const REQUESTS = '/write-off-requests';
const extraCeo = async (s: Scene) => tokenFor(h, await seedUser(h, { companyId: s.companyId, role: 'ceo' }));
const outcome = (r: { status: number; body: any }) => `${r.status} ${r.body.error?.code ?? ''}`.trim();
async function world(): Promise<{ s: Scene; st: Stocked }> {
  const s = await scene(h);
  return { s, st: await stocked(g, s) };
}
/** Asks as P1 and answers the id. */
async function asked(token: string, st: Stocked, quantity: string, place = st.depot): Promise<string> {
  const body = ask(st.itemId, place, quantity);
  sent(await post(g, token, REQUESTS, body), 201, 'ask');
  return body.requestId as string;
}
const read = async (token: string, id: string) => sent(await get(g, token, `${REQUESTS}/${id}`), 200, 'read');
const approve = (token: string, id: string, body: Body = {}) => post(g, token, `${REQUESTS}/${id}/approve`, body);
const decline = (token: string, id: string, body: Body = { note: 'No' }) => post(g, token, `${REQUESTS}/${id}/decline`, body);
const withdraw = (token: string, id: string) => post(g, token, `${REQUESTS}/${id}/withdraw`);
const status = async (id: string) =>
  (await h.ownerQuery<{ s: string }>('SELECT status AS s FROM inventory.write_off_requests WHERE request_id = $1', [id])).rows[0]!.s;

describe('G4a-89 a write-off request, asked and approved', () => {
  it('G4a-89: nothing moves until the CEO approves, then one movement at the cost of that day, naming both', async () => {
    const { s, st } = await world();
    const before = await snapshot(h, s.companyId);
    const id = await asked(s.p1, st, '4');
    const after = await snapshot(h, s.companyId);
    for (const table of ['stock_levels', 'stock_movements', 'stock_movement_costs', 'stock_item_costs', 'events']) {
      expect(after[table], table).toEqual(before[table]);
    }
    expect(after.write_off_requests).toHaveLength(1);
    expect(after.audit!.length).toBe(before.audit!.length + 1);
    const detail = await read(s.c1, id);
    expect([Number(detail.current.level), detail.current.unitCost, Number(detail.current.value), detail.current.currency]).toEqual([10, '2.5000', 10, 'GBP']);
    expect([detail.status, detail.movementId, detail.requestedBy.userId]).toEqual(['pending', null, s.pm1.userId]);
    sent(await post(g, s.c1, `/items/${st.itemId}/cost`, { unitCost: '3.0000' }), 200);
    const approved = sent(await approve(s.c1, id), 200);
    expect([approved.status, approved.decidedBy.userId, typeof approved.movementId]).toEqual(['approved', s.ceo.userId, 'string']);
    const moved = (await h.ownerQuery(
      `SELECT m.movement_id, m.kind, m.quantity::text AS quantity, m.note, m.recorded_by, m.requested_by, m.write_off_request_id, c.unit_cost::text AS cost
         FROM inventory.stock_movements m JOIN inventory.stock_movement_costs c USING (company_id, movement_id) WHERE m.company_id = $1 AND m.kind = 'writeoff'`,
      [s.companyId],
    )).rows;
    expect(moved).toEqual([{
      movement_id: approved.movementId, kind: 'writeoff', quantity: '-4.000', note: 'Gate request reason', recorded_by: s.ceo.userId,
      requested_by: s.pm1.userId, write_off_request_id: id, cost: '3.0000',
    }]);
    const entries = await auditEntries(h, s.companyId, { type: 'stock_writeoff_approved' });
    expect(entries.map((e) => [e.actor_id, e.metadata.writeOffRequestId, e.metadata.requestedBy])).toEqual([[s.ceo.userId, id, s.pm1.userId]]);
    for (const type of ['StockWriteOffApproved', 'StockLevelUpdated']) {
      expect(await recordedEvents(h, s.companyId, { type, sourceObjectId: approved.movementId }), type).toHaveLength(1);
    }
    await still(h, s.companyId, async () => sent(await approve(s.c1, id), 200, 'again'));
    await sumsHold(h, s.companyId);
  });

  it('G4a-89: the CEO sees what has already been written off and what else waits, at most 20 of each', async () => {
    const { s, st } = await world();
    const first = await asked(s.p1, st, '3');
    const movement = sent(await approve(s.c1, first), 200).movementId as string;
    const second = await asked(s.p2, st, '6');
    let current = (await read(s.c1, second)).current;
    expect(current.recentWriteOffs).toEqual([expect.objectContaining({ movementId: movement, quantity: '3.000' })]);
    expect([current.recentWriteOffs[0].requestedBy.userId, current.recentWriteOffs[0].recordedBy.userId]).toEqual([s.pm1.userId, s.ceo.userId]);
    expect(current.otherWaiting).toEqual([]);
    // A later write-off leaves less than was asked.
    const direct = writeOff(st.itemId, st.depot, '5');
    sent(await post(g, s.c1, '/write-offs', direct), 201);
    expect((await read(s.c1, second)).current.recentWriteOffs.map((r: any) => [r.movementId, r.requestedBy?.userId ?? null]))
      .toEqual([[direct.movementId, null], [movement, s.pm1.userId]]);
    expect((await h.ownerQuery('SELECT write_off_request_id AS r FROM inventory.stock_movements WHERE movement_id = $1', [direct.movementId])).rows[0]).toEqual({ r: null });
    await still(h, s.companyId, async () => refused(await approve(s.c1, second), 'INSUFFICIENT_STOCK'));
    expect(await status(second)).toBe('pending');
    const third = await asked(s.p1, st, '1');
    current = (await read(s.c1, third)).current;
    expect(current.otherWaiting).toEqual([expect.objectContaining({ requestId: second, quantity: '6.000' })]);
    expect(current.otherWaiting[0].requestedBy.userId).toBe(s.pm2.userId);
    await replenish(g, s.c1, st.itemId, st.depot, '100');
    sent(await approve(s.c1, second), 200);

    // 21 other managers waiting (one waiting request each), 21 write-offs, and one from 31 days before.
    const waiting: string[] = [];
    const asks = Date.parse((await read(s.c1, third)).requestedAt);
    for (let i = 0; i < 21; i += 1) {
      const pm = await seedUser(h, { companyId: s.companyId, role: 'pm', password: false, authenticator: false });
      waiting.push(await seedRequest(h, s, { itemId: st.itemId, locationId: st.depot, by: pm.userId, at: new Date(asks - (100 - i) * 1000).toISOString() }));
    }
    const lost: string[] = [];
    const old = await seedMovement(h, s, { itemId: st.itemId, locationId: st.depot, quantity: '-1', kind: 'writeoff', recordedAt: new Date(asks - 31 * 86_400_000).toISOString() });
    for (let i = 0; i < 21; i += 1) lost.push(await seedMovement(h, s, { itemId: st.itemId, locationId: st.depot, quantity: '-1', kind: 'writeoff' }));
    current = (await read(s.c1, third)).current;
    expect(current.otherWaiting.map((r: any) => r.requestId)).toEqual(waiting.slice(1).reverse());
    expect(current.recentWriteOffs.map((r: any) => r.movementId)).toEqual(lost.slice(1).reverse());
    expect(current.recentWriteOffs.map((r: any) => r.movementId)).not.toContain(old);
    await sumsHold(h, s.companyId);
  });

  it('G4a-89: a write-off 31 days older than the request is not listed even when few are', async () => {
    const { s, st } = await world();
    const old = await seedMovement(h, s, { itemId: st.itemId, locationId: st.depot, quantity: '-1', kind: 'writeoff', recordedAt: new Date(Date.now() - 31 * 86_400_000).toISOString() });
    const recent = await seedMovement(h, s, { itemId: st.itemId, locationId: st.depot, quantity: '-1', kind: 'writeoff', recordedAt: new Date(Date.now() - 29 * 86_400_000).toISOString() });
    const id = await asked(s.p1, st, '1');
    const ids = (await read(s.c1, id)).current.recentWriteOffs.map((r: any) => r.movementId);
    expect(ids).toEqual([recent]);
    expect(ids).not.toContain(old);
  });
});

describe('G4a-90 who may decide, how often, and what stays', () => {
  it('G4a-90: decline needs a reason; each decision once; only the CEO decides and only the asker withdraws', async () => {
    const { s, st } = await world();
    const a = await asked(s.p1, st, '1');
    await still(h, s.companyId, async () => {
      refused(await decline(s.c1, a, {}), 'VALIDATION_ERROR', 'no reason');
      refused(await decline(s.c1, a, { note: '' }), 'VALIDATION_ERROR', 'an empty reason');
      refused(await approve(s.p1, a), 'FORBIDDEN', 'P1 approves');
      refused(await decline(s.p1, a), 'FORBIDDEN', 'P1 declines');
      refused(await get(g, s.p2, `${REQUESTS}/${a}`), 'NOT_FOUND', 'P2 reads');
      refused(await withdraw(s.p2, a), 'NOT_FOUND', 'P2 withdraws');
      refused(await withdraw(s.c1, a), 'FORBIDDEN', 'C1 withdraws');
      refused(await post(g, s.c1, REQUESTS, ask(st.itemId, st.depot, '1')), 'FORBIDDEN', 'C1 asks');
      refused(await post(g, s.p2, REQUESTS, ask(st.itemId, st.depot, '11')), 'INSUFFICIENT_STOCK', 'above the level');
      refused(await post(g, s.p1, REQUESTS, ask(st.itemId, st.depot, '1')), 'REQUEST_PENDING');
    });
    expect(sent(await decline(s.c1, a), 200)).toMatchObject({ status: 'declined', decisionNote: 'No' });
    await still(h, s.companyId, async () => {
      sent(await decline(s.c1, a), 200, 'declined again');
      refused(await approve(s.c1, a), 'REQUEST_NOT_PENDING', 'approve a declined one');
      refused(await withdraw(s.p1, a), 'REQUEST_NOT_PENDING');
    });
    const b = await asked(s.p1, st, '1');
    expect(sent(await withdraw(s.p1, b), 200)).toMatchObject({ status: 'withdrawn', decidedBy: { userId: s.pm1.userId } });
    await still(h, s.companyId, async () => {
      sent(await withdraw(s.p1, b), 200, 'withdrawn again');
      refused(await approve(s.c1, b), 'REQUEST_NOT_PENDING');
    });
    const c = await asked(s.p1, st, '1');
    expect(sent(await approve(s.c1, c, { note: 'Agreed' }), 200).status).toBe('approved');
    const c2 = await extraCeo(s);
    await still(h, s.companyId, async () => {
      sent(await approve(s.c1, c), 200, 'approved again');
      refused(await approve(c2, c), 'REQUEST_NOT_PENDING', 'another CEO');
      refused(await decline(s.c1, c), 'REQUEST_NOT_PENDING');
    });
  });

  it('G4a-90: a request resent is the same one; a change or another sender is ID_IN_USE', async () => {
    const { s, st } = await world();
    const body = ask(st.itemId, st.depot, '2');
    const first = sent(await post(g, s.p1, REQUESTS, body), 201);
    await still(h, s.companyId, async () => {
      expect(sent(await post(g, s.p1, REQUESTS, body), 200)).toEqual(first);
      refused(await post(g, s.p1, REQUESTS, { ...body, quantity: '3' }), 'ID_IN_USE', 'another quantity');
      refused(await post(g, s.p1, REQUESTS, { ...body, reason: 'x' }), 'ID_IN_USE', 'another reason');
      refused(await post(g, s.p2, REQUESTS, body), 'ID_IN_USE', 'P2 with its id');
    });
    sent(await decline(s.c1, body.requestId as string), 200);
    await still(h, s.companyId, async () => expect(sent(await post(g, s.p1, REQUESTS, body), 200).status).toBe('declined'));
  });

  it('G4a-90: a decided row never changes, and an approval and its movement only exist together', async () => {
    const { s, st } = await world();
    const a = await asked(s.p1, st, '1');
    sent(await decline(s.c1, a), 200);
    const b = await asked(s.p1, st, '2');
    const before = await snapshot(h, s.companyId);
    byTrigger(await trial(h, (c) => c.query(`UPDATE inventory.write_off_requests SET decision_note = 'x' WHERE request_id = $1`, [a])), 'write_off_requests_enforce_rules');
    byTrigger(await trial(h, (c) => c.query('UPDATE inventory.write_off_requests SET quantity = 9 WHERE request_id = $1', [b])), 'write_off_requests_enforce_rules', 'what was asked');
    const approved = `UPDATE inventory.write_off_requests SET status = 'approved', decided_by = $2, decided_at = now() WHERE request_id = $1`;
    broke(await atEnd(h, (c) => c.query(approved, [b, s.ceo.userId])), '42501', 'write_off_movement_paired', 'approved with no movement');
    const movement = (recordedBy: string) => async (c: any) => {
      const id = randomUUID();
      await insert(c, 'inventory.stock_movements', {
        company_id: s.companyId, movement_id: id, kind: 'writeoff', stock_item_id: st.itemId, location_id: st.depot, quantity: '-2', note: 'r',
        recorded_by: recordedBy, write_off_request_id: b, requested_by: s.pm1.userId,
      });
      await insert(c, 'inventory.stock_movement_costs', { company_id: s.companyId, movement_id: id, unit_cost: '1', currency: 'GBP' });
    };
    broke(await atEnd(h, movement(s.ceo.userId)), '42501', 'write_off_movement_paired', 'a movement naming a waiting request');
    const both = (recordedBy: string) =>
      atEnd(h, async (c) => {
        await c.query(approved, [b, s.ceo.userId]);
        await movement(recordedBy)(c);
      });
    broke(await both(s.pm2.userId), '42501', 'write_off_movement_paired', 'recorded by another than who decided');
    expect(await both(s.ceo.userId), 'the twin').toEqual({ ok: true });
    expect(await snapshot(h, s.companyId)).toEqual(before);
  });

  it('G4a-90: P2 lists none of P1’s, a PM gets no `current`, and a PM made CEO may approve their own', async () => {
    const { s, st } = await world();
    const a = await asked(s.p1, st, '1');
    const listed = async (token: string) => sent(await get(g, token, REQUESTS), 200).map((r: any) => r.requestId);
    expect(await listed(s.p2)).toEqual([]);
    expect(await listed(s.p1)).toEqual([a]);
    expect(await listed(s.c1)).toEqual([a]);
    const mine = await read(s.p1, a);
    expect(Object.keys(mine)).not.toContain('current');
    expect(JSON.stringify(mine)).not.toContain('2.5000');
    await h.ownerQuery(`UPDATE identity.user_roles SET role = 'ceo' WHERE company_id = $1 AND user_id = $2`, [s.companyId, s.pm1.userId]);
    const promoted = await tokenFor(h, { ...s.pm1, role: 'ceo' });
    expect(sent(await approve(promoted, a), 200).status).toBe('approved');
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-91 decisions held together', () => {
  const LEVEL = 'SELECT 1 FROM inventory.stock_levels WHERE company_id = $1 AND stock_item_id = $2 AND location_id = $3 FOR NO KEY UPDATE';
  /** Both wait behind the level, which every movement of these goods takes before it checks. */
  async function atLevel(s: Scene, st: Stocked, a: () => PromiseLike<any>, b: () => PromiseLike<any>) {
    const held = await holdRowLock(h, LEVEL, [s.companyId, st.itemId, st.depot]);
    let both;
    try {
      both = [started(a()), started(b())];
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    return (await Promise.all(both.map((x) => x.answer))).map(outcome).sort();
  }
  const writeOffs = (s: Scene) => count(h, `SELECT 1 FROM inventory.stock_movements WHERE company_id = $1 AND kind = 'writeoff'`, [s.companyId]);

  it('G4a-91 (L): two approvals of one request make one movement', async () => {
    const { s, st } = await world();
    const id = await asked(s.p1, st, '4');
    const c2 = await extraCeo(s);
    expect(await atLevel(s, st, () => approve(s.c1, id), () => approve(c2, id))).toEqual(['200', '409 REQUEST_NOT_PENDING']);
    expect(await writeOffs(s)).toBe(1);
    await sumsHold(h, s.companyId);
  });

  it('G4a-91 (L): approvals of two requests for the same last units: one is made, the other stays pending', async () => {
    const { s, st } = await world();
    const a = await asked(s.p1, st, '10');
    const b = await asked(s.p2, st, '10');
    const c2 = await extraCeo(s);
    expect(await atLevel(s, st, () => approve(s.c1, a), () => approve(c2, b))).toEqual(['200', '409 INSUFFICIENT_STOCK']);
    expect([(await status(a)) + (await status(b)), await writeOffs(s), await level(h, s.companyId, st.itemId, st.depot)].map(String).join(' '))
      .toMatch(/^(approvedpending|pendingapproved) 1 0$/);
    await sumsHold(h, s.companyId);
  });

  it('G4a-91 (L): an approval against a direct write-off of the same units: one is made', async () => {
    const { s, st } = await world();
    const id = await asked(s.p1, st, '10');
    const c2 = await extraCeo(s);
    const answers = await atLevel(s, st, () => approve(s.c1, id), () => post(g, c2, '/write-offs', writeOff(st.itemId, st.depot, '10')));
    expect(answers.filter((r) => r.startsWith('2'))).toHaveLength(1);
    expect(answers).toContain('409 INSUFFICIENT_STOCK');
    expect([await writeOffs(s), await level(h, s.companyId, st.itemId, st.depot)]).toEqual([1, 0]);
    await sumsHold(h, s.companyId);
  });

  it('G4a-91 (L): an approval against a withdrawal, in both orders: one decision', async () => {
    const { s, st } = await world();
    // The withdrawal first: the approval is held before the request's lock, at the level.
    const a = await asked(s.p1, st, '4');
    const held = await holdRowLock(h, LEVEL, [s.companyId, st.itemId, st.depot]);
    let approval;
    try {
      approval = started(approve(s.c1, a));
      await waitForLockWaiters(h, 1);
      sent(await withdraw(s.p1, a), 200);
    } finally {
      await held.release();
    }
    refused(await approval.answer, 'REQUEST_NOT_PENDING');
    expect(await writeOffs(s)).toBe(0);
    // The approval first: it is held at its movement, the request locked.
    const b = await asked(s.p1, st, '4');
    const pause = await pauseOn(h, 'stock_movements', 'INSERT', `NEW.kind = 'writeoff'`);
    let both;
    try {
      const first = started(approve(s.c1, b));
      await waitForLockWaiters(h, 1);
      const second = started(withdraw(s.p1, b));
      await waitForLockWaiters(h, 2);
      both = [first, second];
    } finally {
      await pause.release();
    }
    expect((await Promise.all(both.map((x) => x.answer))).map(outcome)).toEqual(['200', '409 REQUEST_NOT_PENDING']);
    expect([await writeOffs(s), await status(b)]).toEqual([1, 'approved']);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-92 how many one manager may ask (4.17)', () => {
  async function made(s: Scene, st: Stocked, n: number, ageSeconds: number): Promise<string[]> {
    const ids: string[] = [];
    const at = new Date(Date.now() - ageSeconds * 1000).toISOString();
    for (let i = 0; i < n; i += 1) {
      ids.push(await seedRequest(h, s, { itemId: st.itemId, locationId: st.depot, by: s.pm1.userId, at, status: i % 2 === 0 ? 'declined' : 'withdrawn' }));
    }
    return ids;
  }
  async function refusedByLimit(s: Scene, st: Stocked) {
    await still(h, s.companyId, async () => {
      const res = await post(g, s.p1, REQUESTS, ask(st.itemId, st.depot, '1'));
      refused(res, 'REQUEST_LIMIT');
      const wait = res.body.error.details.retryAfterSeconds;
      expect([Number.isInteger(wait), wait > 0, res.headers['retry-after']]).toEqual([true, true, String(wait)]);
    });
  }

  it('G4a-92: the 51st in 24 hours is refused, a repeat is not, another manager is not, and a lift clears the count', async () => {
    const { s, st } = await world();
    await made(s, st, 49, 3600);
    const body = ask(st.itemId, st.depot, '1');
    sent(await post(g, s.p1, REQUESTS, body), 201, 'the 50th');
    sent(await withdraw(s.p1, body.requestId as string), 200);
    const warned = h.logs.atLevel('WARN').length;
    await refusedByLimit(s, st);
    expect(h.logs.atLevel('WARN').length, 'a WARN line').toBeGreaterThan(warned);
    await still(h, s.companyId, async () => sent(await post(g, s.p1, REQUESTS, body), 200, 'a repeat'));
    sent(await post(g, s.p2, REQUESTS, ask(st.itemId, st.depot, '1')), 201, 'P2');
    await h.ownerQuery('INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by) VALUES ($1, $2, $3, $4)', [s.companyId, randomUUID(), s.pm1.userId, s.ceo.userId]);
    sent(await post(g, s.p1, REQUESTS, ask(st.itemId, st.depot, '1')), 201, 'after the lift');
  });

  it('G4a-92: the 101st in 7 days is refused; the 100th is not', async () => {
    const { s, st } = await world();
    await made(s, st, 99, 2 * 86_400);
    await made(s, st, 30, 8 * 86_400);
    const body = ask(st.itemId, st.depot, '1');
    sent(await post(g, s.p1, REQUESTS, body), 201, 'the 100th: older than 7 days do not count');
    sent(await withdraw(s.p1, body.requestId as string), 200);
    await refusedByLimit(s, st);
  });

  // The count across both request tables is in g4a-93-asset-requests.test.ts.
});
