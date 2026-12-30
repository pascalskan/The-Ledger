/** Phase 4a gate, part 4a.2: `in_use`, what each role sees, the equipment lists (spec 9.3: G4a-37 to 41, 61; 4.9 to 4.11). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { seedSite, seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { seedAssignment, seedJob } from '../../support/phase3/part-2.ts';
import { seedShift } from '../../support/phase3/shifts.ts';
import {
  aget, apost, assign, assignment, endIt, get, inventoryGate, kit, maintain, makeAsset, makeItem, readAsset, refused, retire, scene, sent, type Scene,
} from '../../support/phase4a/app.ts';
import { approvedFor } from '../../support/phase4a/approved.ts';
import { kitIdsOf, KIT_ROUTES } from '../../support/phase4a/routes.ts';
import { committed, insert, seedAsset, seedLocation, still } from '../../support/phase4a/seeds.ts';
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

/** Scene plus W1 on J1 and J2, so that shifts can be seeded. */
async function crew() {
  const s = await scene(h);
  await seedWorkerProfile(h, s.companyId, s.worker1.userId, s.ceo.userId);
  await seedWorkerProfile(h, s.companyId, s.worker2.userId, s.ceo.userId);
  const on = (jobId: string, workerId = s.worker1.userId) =>
    seedAssignment(h, s.companyId, jobId, workerId, s.ceo.userId, { assignedAt: new Date(Date.now() - 30 * 86_400_000).toISOString() });
  const w1j1 = await on(s.j1);
  const w1j2 = await on(s.j2);
  const shift = (jobId: string, assignmentId: string, open = true) =>
    seedShift(h, { companyId: s.companyId, jobId, workerId: s.worker1.userId, assignmentId, ...(open ? { endedAt: null } : {}) });
  const end = (shiftId: string) =>
    h.ownerQuery(`UPDATE operational.shifts SET status = 'ended', ended_at = now(), end_received_at = now() WHERE shift_id = $1`, [shiftId]);
  return { s, w1j1, w1j2, shift, end };
}
const view = async (s: Scene, asset: string) => {
  const a = await readAsset(g, s.p1, asset);
  return [a.status, a.shiftOpen];
};

describe('G4a-37 in use is read, never stored, and blocks nothing', () => {
  it('G4a-37: a job’s and a worker’s asset read `in_use` while a shift is open and `assigned` after; a site’s never', async () => {
    const c = await crew();
    const { s } = c;
    const onJob = await makeAsset(g, s.c1);
    const onWorker = await makeAsset(g, s.c1);
    const onSite = await makeAsset(g, s.c1);
    await assign(g, s.c1, onJob, { jobId: s.j1 });
    await assign(g, s.c1, onWorker, { workerId: s.worker1.userId });
    await assign(g, s.c1, onSite, { siteId: s.s1 });
    expect(await view(s, onJob)).toEqual(['assigned', false]);
    const open = await c.shift(s.j1, c.w1j1);
    for (const asset of [onJob, onWorker]) expect(await view(s, asset)).toEqual(['in_use', true]);
    expect(await view(s, onSite)).toEqual(['assigned', false]);
    const listed = sent(await aget(g, s.c1, '/'), 200);
    expect(listed.filter((a: any) => a.status === 'in_use').map((a: any) => a.assetId).sort()).toEqual([onJob, onWorker].sort());
    await c.end(open);
    for (const asset of [onJob, onWorker]) expect(await view(s, asset), 'a completed record').toEqual(['assigned', false]);
    await c.shift(s.j1, c.w1j1, false);
    expect(await view(s, onJob), 'a record sent at once').toEqual(['assigned', false]);
    const stored = await h.ownerQuery<{ status: string }>(`SELECT DISTINCT status FROM inventory.assets WHERE company_id = $1`, [s.companyId]);
    expect(stored.rows.map((r) => r.status)).toEqual(['assigned']);
  });

  it('G4a-37: return, move and maintain succeed while in use and say a shift was open; retire does not', async () => {
    const c = await crew();
    const { s } = c;
    await c.shift(s.j1, c.w1j1);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) ids.push(await makeAsset(g, s.c1));
    const [back, moved, broken] = ids as [string, string, string];
    const held: string[] = [];
    for (const asset of ids) held.push(await assign(g, s.c1, asset, { jobId: s.j1 }));
    await still(h, s.companyId, async () => refused(await retire(g, s.c1, back), 'ASSIGNMENT_OPEN'));
    expect(sent(await endIt(g, s.p1, back, held[0]!), 200)).toMatchObject({ status: 'available', shiftOpen: true });
    const after = sent(await apost(g, s.p1, `/${moved}/assignments`, assignment({ siteId: s.s1 }, { replaces: held[1] })), 201);
    expect([after.status, after.shiftOpen]).toEqual(['assigned', true]);
    expect(sent(await maintain(g, s.p1, broken), 201)).toMatchObject({ status: 'maintenance', shiftOpen: true });
  });
});

describe('the asset page', () => {
  it('reads with the same number of statements whatever its size', async () => {
    const s = await scene(h);
    const counts: number[] = [];
    let made = 0;
    for (const each of [1, 5]) {
      for (; made < each; made += 1) {
        for (const target of [{ jobId: s.j1 }, { workerId: s.worker1.userId }, { siteId: s.s1 }]) await seedAsset(h, s, { purchaseCost: '1.00', target });
        const asset = await makeAsset(g, s.c1);
        await assign(g, s.c1, asset, { jobId: s.j2 });
        sent(await maintain(g, s.c1, asset), 201);
      }
      const spy = spyOnStatements();
      try {
        expect(sent(await aget(g, s.c1, '/?limit=50'), 200)).toHaveLength(each * 4);
        counts.push(spy.statements.length);
      } finally {
        spy.restore();
      }
    }
    expect(counts[1]).toBe(counts[0]);
  });
});

describe('G4a-38 a manager reads an asset in use without its shift', () => {
  it('G4a-38: W1 holds it and works on J2: `in_use`, no shift anywhere in an answer, and it is returned', async () => {
    const c = await crew();
    const { s } = c;
    const asset = await makeAsset(g, s.c1);
    const held = await assign(g, s.c1, asset, { workerId: s.worker1.userId });
    const shiftId = await c.shift(s.j2, c.w1j2);
    const listed = sent(await aget(g, s.p1, '/'), 200);
    const one = await readAsset(g, s.p1, asset);
    expect([one.status, listed[0].status]).toEqual(['in_use', 'in_use']);
    const history = sent(await aget(g, s.p1, `/${asset}/assignments`), 200);
    const returned = sent(await endIt(g, s.p1, asset, held), 200);
    expect(returned.shiftOpen).toBe(true);
    for (const answer of [listed, one, history, returned]) {
      expect(JSON.stringify(answer)).not.toContain(shiftId);
      expect(JSON.stringify(answer)).not.toContain('shiftId');
    }
  });
});

describe('G4a-39 another manager’s job (D-46)', () => {
  it('G4a-39: P1 sees the assignment with job, title and holder, and the usage without job, title, worker or submission', async () => {
    const s = await scene(h);
    const title = 'Another manager’s job title';
    const job = await seedJob(h, s.companyId, { clientId: s.clientId, siteId: s.s2, createdBy: s.ceo.userId, assignedPmId: s.pm2.userId, status: 'active', title });
    const asset = await makeAsset(g, s.c1);
    await assign(g, s.p2, asset, { jobId: job });
    const submission = randomUUID();
    const usage = async (jobId: string, submissionId: string) => {
      const row = {
        company_id: s.companyId, equipment_record_id: randomUUID(), asset_id: asset, job_id: jobId, worker_id: s.worker1.userId,
        submission_id: submissionId, duration_minutes: 45,
      };
      await approvedFor(h, row);
      await insert(h, 'inventory.asset_usage', row);
    };
    await usage(job, submission);
    const one = await readAsset(g, s.p1, asset);
    expect(one.assignment).toMatchObject({ targetType: 'job', jobId: job, jobTitle: title, managerId: s.pm2.userId, jobOver: false });
    const history = sent(await aget(g, s.p1, `/${asset}/assignments`), 200);
    expect(history[0]).toMatchObject({ jobId: job, jobTitle: title, assignedBy: { userId: s.pm2.userId } });
    const rows = sent(await aget(g, s.p1, `/${asset}/usage`), 200);
    expect(rows).toEqual([expect.objectContaining({ jobId: null, jobTitle: null, worker: null, submissionId: null })]);
    expect(Number(rows[0].durationMinutes)).toBe(45);
    const theirs = { jobId: job, jobTitle: title, worker: { userId: s.worker1.userId }, submissionId: submission };
    expect(sent(await aget(g, s.p2, `/${asset}/usage`), 200)[0]).toMatchObject(theirs);
    const ceo = sent(await aget(g, s.c1, `/${asset}/usage`), 200)[0];
    expect(ceo).toMatchObject(theirs);
    expect(ceo.worker.displayName.length).toBeGreaterThan(0);
    for (const hidden of [title, ceo.worker.displayName, s.worker1.userId]) expect(JSON.stringify(rows)).not.toContain(hidden);
    expect(sent(await aget(g, s.p1, `/?jobId=${job}`), 200).map((a: any) => a.assetId)).toEqual([asset]);
    refused(await aget(g, s.p1, `/?jobId=${randomUUID()}`), 'NOT_FOUND');
  });
});

describe('G4a-40 the three equipment lists over more than one batch', () => {
  const low = '00000000-0000-4000-8000-000000000000';
  const filler = '80000000-0000-4000-8000-000000000000';
  const high = 'ffffffff-ffff-4fff-bfff-ffffffffffff';

  async function walk(s: Scene, list: string): Promise<string[]> {
    const rows: any[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const res = await aget(g, s.p1, `/attention/${list}?limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      rows.push(...sent(res, 200, list));
      expect(res.body.data.length).toBeLessThanOrEqual(2);
      cursor = res.body.pagination.nextCursor;
      if (cursor === null) return rows.map((r) => r.assetId);
    }
    throw new Error('gate: the list never ended');
  }
  /** 205 on the filler and, at each end of the sort, matches. */
  async function filled(s: Scene, target: (id: string) => { jobId: string } | { workerId: string } | { siteId: string }) {
    const matches: string[] = [];
    for (const [id, n] of [[low, 2], [filler, 205], [high, 3]] as const) {
      for (let i = 0; i < n; i += 1) {
        const { assetId } = await seedAsset(h, s, { target: target(id) });
        if (id !== filler) matches.push(assetId);
      }
    }
    return matches.sort();
  }

  it('G4a-40: assignments whose job is over', async () => {
    const s = await scene(h);
    for (const [jobId, status] of [[low, 'cancelled'], [filler, 'active'], [high, 'closed']] as const) {
      await seedJob(h, s.companyId, { jobId, clientId: s.clientId, siteId: s.s1, createdBy: s.ceo.userId, assignedPmId: s.pm1.userId, status });
    }
    const matches = await filled(s, (jobId) => ({ jobId }));
    expect((await walk(s, 'job-over')).sort()).toEqual(matches);
  }, 90_000);

  it('G4a-40: holders who are not live workers', async () => {
    const s = await scene(h);
    await seedUser(h, { companyId: s.companyId, role: 'worker', userId: low, status: 'deactivated' });
    await seedUser(h, { companyId: s.companyId, role: 'worker', userId: filler });
    await seedUser(h, { companyId: s.companyId, role: 'pm', userId: high });
    const matches = await filled(s, (workerId) => ({ workerId }));
    expect((await walk(s, 'holder-inactive')).sort()).toEqual(matches);
  }, 90_000);

  it('G4a-40: archived sites', async () => {
    const s = await scene(h);
    for (const siteId of [low, filler, high]) await seedSite(h, s.companyId, s.clientId, s.ceo.userId, { siteId });
    await h.ownerQuery(`UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2 WHERE site_id = ANY($1)`, [[low, high], s.ceo.userId]);
    const matches = await filled(s, (siteId) => ({ siteId }));
    expect((await walk(s, 'site-archived')).sort()).toEqual(matches);
  }, 90_000);
});

describe('G4a-41 a worker and the register', () => {
  it('G4a-41: every management route is refused, the request routes included', async () => {
    const s = await scene(h);
    const ids = await kitIdsOf(h, s);
    await still(h, s.companyId, async () => {
      for (const r of KIT_ROUTES.filter((x) => !x.roles.includes('worker'))) {
        refused(await kit(g, r.method, r.path(ids), s.w1, r.body?.(ids)), 'FORBIDDEN', r.name);
      }
    });
  });

  it('G4a-41: both catalogues hold no money, level, threshold, location or another’s assignment; a retired asset by id is inactive', async () => {
    const s = await scene(h);
    await seedLocation(h, s, 'depot', { isDefault: true, name: 'Secret depot' });
    await makeItem(g, s.c1, { unitCost: '7391.1700', reorderThreshold: 7391 });
    const mine = await seedAsset(h, s, { rate: '7391.17', purchaseCost: '7391.17', target: { workerId: s.worker1.userId } });
    const theirs = await seedAsset(h, s, { rate: '7391.17', target: { workerId: s.worker2.userId } });
    const onJob = await seedAsset(h, s, { target: { jobId: s.j2 } });
    const gone = await seedAsset(h, s, { status: 'retired' });
    const broken = await seedAsset(h, s, { status: 'maintenance' });
    const gear = sent(await aget(g, s.w1, '/catalogue'), 200);
    expect(gear.map((a: any) => [a.assetId, a.mine, a.active]).sort()).toEqual(
      [[mine.assetId, true, true], [theirs.assetId, false, true], [onJob.assetId, false, true]].sort(),
    );
    const goods = sent(await get(g, s.w1, '/catalogue'), 200);
    for (const [name, answer] of [['assets', gear], ['items', goods]] as const) {
      const text = JSON.stringify(answer);
      expect([name, /7391|cost|rate|price|level|threshold|location|quantity|Secret depot|workerId|jobId|siteId|assignment|purchase/i.test(text)]).toEqual([name, false]);
      expect([name, text.includes(s.worker2.userId), text.includes(s.j2)]).toEqual([name, false, false]);
    }
    for (const retired of [gone, broken]) {
      const found = sent(await aget(g, s.w1, `/catalogue?ids=${retired.assetId}`), 200);
      expect(found.map((a: any) => [a.assetId, a.active])).toEqual([[retired.assetId, false]]);
    }
  });
});

describe('G4a-61 recent rate changes (the CEO’s)', () => {
  it('G4a-61: newest first by time then id, stable over pages, with the previous value and who set it; a manager gets 403', async () => {
    const s = await scene(h);
    const one = await seedAsset(h, s, { rate: '1.00' });
    const two = await seedAsset(h, s, { rate: '2.00' });
    const equal = new Date(Date.now() + 60_000).toISOString();
    const later = new Date(Date.now() + 120_000).toISOString();
    const add = async (assetId: string, rate: string, setAt: string) => {
      const rateId = randomUUID();
      await committed(h, (c) => insert(c, 'inventory.asset_rates', { company_id: s.companyId, rate_id: rateId, asset_id: assetId, cost_model: 'per_hour', cost_rate: rate, currency: 'GBP', set_by: s.ceo.userId, set_at: setAt }));
      return rateId;
    };
    const a = await add(one.assetId, '1.50', equal);
    const b = await add(two.assetId, '2.50', equal);
    const top = await add(one.assetId, '1.75', later);
    const tied = [a, b].sort().reverse();
    const rows: any[] = [];
    let cursor: string | null = null;
    do {
      const res = await aget(g, s.c1, `/rate-changes?limit=1${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      rows.push(...sent(res, 200));
      cursor = res.body.pagination.nextCursor;
    } while (cursor !== null && rows.length < 20);
    expect(rows.slice(0, 3).map((r) => r.id)).toEqual([top, ...tied]);
    expect(rows[0]).toMatchObject({ costRate: '1.75', setBy: { userId: s.ceo.userId }, previous: { id: a, costRate: '1.50' } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect([byId.get(a).previous.costRate, byId.get(b).previous.costRate]).toEqual(['1.00', '2.00']);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    refused(await aget(g, s.p1, '/rate-changes'), 'FORBIDDEN');
  });
});
