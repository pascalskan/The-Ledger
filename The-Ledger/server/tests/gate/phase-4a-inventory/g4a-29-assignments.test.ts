/** Phase 4a gate, part 4a.2: assigning, moving and maintaining (spec 9.3: G4a-29, 31 to 34, 72; 4.3, 4.8, 4.14). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { call } from '../../support/phase3/api.ts';
import { seedJob } from '../../support/phase3/part-2.ts';
import {
  aget, apost, assignment, assign, complete, endIt, inventoryGate, maintain, makeAsset, readAsset, refused, retire, scene, sent, setSitePm,
  tokenFor, type Scene, type Target,
} from '../../support/phase4a/app.ts';
import { pauseOn, started } from '../../support/phase4a/races.ts';
import { count, seedAsset, still } from '../../support/phase4a/seeds.ts';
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

const open = (asset: string) =>
  h.ownerQuery<{ job_id: string | null; ended: boolean }>(
    'SELECT job_id, ended_at IS NOT NULL AS ended FROM inventory.asset_assignments WHERE asset_id = $1 ORDER BY assigned_at, assignment_id', [asset],
  ).then((r) => r.rows);
const reasonOf = async (assignmentId: string) =>
  (await h.ownerQuery<{ end_reason: string; ended_by: string }>('SELECT end_reason, ended_by FROM inventory.asset_assignments WHERE assignment_id = $1', [assignmentId])).rows[0]!;
const outcome = (r: { status: number; body: any }) => `${r.status} ${r.body.error?.code ?? ''}`.trim();
const on = (token: string, asset: string, target: Target, more = {}) => apost(g, token, `/${asset}/assignments`, assignment(target, more));
const jobIn = (s: Scene, status: 'draft' | 'pending_closure' | 'closed' | 'cancelled') =>
  seedJob(h, s.companyId, { clientId: s.clientId, siteId: s.s1, createdBy: s.ceo.userId, assignedPmId: s.pm1.userId, status });
const finish = (s: Scene, jobId: string) =>
  h.ownerQuery(
    `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'Gate', updated_at = now() WHERE job_id = $1`,
    [jobId, s.ceo.userId],
  );

/** Holds the first request as it writes `table`, sends the second, lets both go; their outcomes in order. */
async function inTurn(table: string, event: 'INSERT' | 'UPDATE', first: () => PromiseLike<any>, second: () => PromiseLike<any>) {
  const pause = await pauseOn(h, table, event, 'true');
  let both;
  try {
    const a = started(first());
    await waitForLockWaiters(h, 1);
    const b = started(second());
    await waitForLockWaiters(h, 2);
    both = [a, b];
  } finally {
    await pause.release();
  }
  return (await Promise.all(both.map((x) => x.answer))).map(outcome);
}

describe('G4a-29 one asset, one place (Inv 20)', () => {
  it.each(['J1 first', 'J2 first'])('G4a-29 (L): assigned to J1 and J2 at once, %s: one is made', async (order) => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    const toJ1 = () => on(s.p1, asset, { jobId: s.j1 });
    const toJ2 = () => on(s.p2, asset, { jobId: s.j2 });
    const [first, second] = order === 'J1 first' ? [toJ1, toJ2] : [toJ2, toJ1];
    expect(await inTurn('asset_assignments', 'INSERT', first, second)).toEqual(['201', '409 ASSET_ALREADY_ASSIGNED']);
    expect(await open(asset)).toEqual([{ job_id: order === 'J1 first' ? s.j1 : s.j2, ended: false }]);
  });

  it('G4a-29: the same target twice answers the assignment there is, and writes nothing', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    const id = await assign(g, s.p1, asset, { jobId: s.j1 });
    await still(h, s.companyId, async () => {
      expect(sent(await on(s.c1, asset, { jobId: s.j1 }), 200).assignment.assignmentId).toBe(id);
    });
  });
});

describe('G4a-31 moving', () => {
  it('G4a-31: a move with `replaces`; a replaced row already ended; over a finished job; over an open one', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    const first = await assign(g, s.c1, asset, { jobId: s.j1 });
    await still(h, s.companyId, async () => {
      const res = await on(s.c1, asset, { jobId: s.j2 });
      refused(res, 'ASSET_ALREADY_ASSIGNED');
      const details = JSON.stringify(res.body.error.details);
      expect([details.includes(s.j1), details.includes(s.pm1.userId), details.includes('job')], details).toEqual([true, true, true]);
    });
    const moved = sent(await on(s.c1, asset, { jobId: s.j2 }, { replaces: first }), 201);
    expect([moved.status, moved.assignment.jobId]).toEqual(['assigned', s.j2]);
    expect(await reasonOf(first)).toEqual({ end_reason: 'moved', ended_by: s.ceo.userId });
    await still(h, s.companyId, async () => refused(await on(s.c1, asset, { jobId: s.j1 }, { replaces: first }), 'ASSIGNMENT_CHANGED'));
    const second = moved.assignment.assignmentId as string;
    await finish(s, s.j2);
    expect((await readAsset(g, s.c1, asset)).assignment.jobOver).toBe(true);
    sent(await on(s.p1, asset, { jobId: s.j1 }), 201, 'over a finished job, no `replaces`');
    expect(await reasonOf(second)).toEqual({ end_reason: 'job_over', ended_by: s.pm1.userId });
    expect((await open(asset)).filter((r) => !r.ended)).toEqual([{ job_id: s.j1, ended: false }]);
  });
});

describe('G4a-32 whose assignment it is (4.3, D-45)', () => {
  it('G4a-32: a target that is not theirs is 403, an unknown one 404, an assignment outside their scope NOT_YOUR_ASSIGNMENT', async () => {
    const s = await scene(h);
    const free = await makeAsset(g, s.c1);
    const theirs = await makeAsset(g, s.c1);
    const open2 = await assign(g, s.p2, theirs, { jobId: s.j2 });
    const past = await makeAsset(g, s.c1);
    const ended = await assign(g, s.p2, past, { jobId: s.j2 });
    sent(await endIt(g, s.p2, past, ended), 200);
    await still(h, s.companyId, async () => {
      refused(await on(s.p1, free, { jobId: s.j2 }), 'FORBIDDEN', 'to J2');
      refused(await on(s.p1, free, { siteId: s.s2 }), 'FORBIDDEN', 'to S2');
      refused(await on(s.p1, free, { siteId: s.s3 }), 'FORBIDDEN', 'to a site with no manager');
      refused(await on(s.p1, free, { jobId: randomUUID() }), 'TARGET_NOT_FOUND', 'unknown job');
      refused(await endIt(g, s.p1, theirs, open2), 'NOT_YOUR_ASSIGNMENT', 'ends P2’s');
      refused(await on(s.p1, theirs, { jobId: s.j1 }, { replaces: open2 }), 'NOT_YOUR_ASSIGNMENT', 'moves P2’s');
      refused(await endIt(g, s.p1, past, ended), 'NOT_YOUR_ASSIGNMENT', 'ends an ended one of P2’s');
      refused(await on(s.p1, past, { jobId: s.j1 }, { replaces: ended }), 'NOT_YOUR_ASSIGNMENT', 'a `replaces` of P2’s that has ended');
    });
  });

  it('G4a-32: P1 assigns to any worker and returns a deactivated worker’s equipment', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    sent(await on(s.p1, asset, { workerId: s.worker2.userId }), 201);
    const away = await seedUser(h, { companyId: s.companyId, role: 'worker', status: 'deactivated' });
    const theirs = await seedAsset(h, s, { target: { workerId: away.userId } });
    sent(await endIt(g, s.p1, theirs.assetId, theirs.assignmentId!), 200);
  });

  it('G4a-32: over another manager’s finished job, without `replaces` and naming it', async () => {
    const s = await scene(h);
    const one = await makeAsset(g, s.c1);
    const two = await makeAsset(g, s.c1);
    await assign(g, s.p2, one, { jobId: s.j2 });
    const named = await assign(g, s.p2, two, { jobId: s.j2 });
    await finish(s, s.j2);
    sent(await on(s.p1, one, { jobId: s.j1 }), 201, 'without');
    sent(await on(s.p1, two, { jobId: s.j1 }, { replaces: named }), 201, 'naming it');
  });

  it('G4a-32: any manager takes back what a finished job held', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    const id = await assign(g, s.p2, asset, { jobId: s.j2 });
    await still(h, s.companyId, async () => refused(await endIt(g, s.p1, asset, id), 'NOT_YOUR_ASSIGNMENT', 'while the job is open'));
    await finish(s, s.j2);
    expect(sent(await endIt(g, s.p1, asset, id), 200).status).toBe('available');
    expect(await reasonOf(id)).toEqual({ end_reason: 'returned', ended_by: s.pm1.userId });
  });

  it('G4a-32: after J1 passes to P2, P1’s same request is 200 with nothing written and P2’s is ID_IN_USE', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    const body = assignment({ jobId: s.j1 });
    sent(await apost(g, s.p1, `/${asset}/assignments`, body), 201);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1', [s.j1, s.pm2.userId]);
    await still(h, s.companyId, async () => {
      sent(await apost(g, s.p1, `/${asset}/assignments`, body), 200, 'P1 again');
      refused(await apost(g, s.p2, `/${asset}/assignments`, body), 'ID_IN_USE', 'P2 with the same request');
    });
  });
});

describe('G4a-33 where an asset may go', () => {
  it('G4a-33: a draft job takes it; a finished or closing job, a deactivated user, a manager and an archived site do not', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    const away = await seedUser(h, { companyId: s.companyId, role: 'worker', status: 'deactivated' });
    const closing = await jobIn(s, 'pending_closure');
    const closed = await jobIn(s, 'closed');
    const cancelled = await jobIn(s, 'cancelled');
    await h.ownerQuery(`UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2, updated_at = now() WHERE site_id = $1`, [s.s3, s.ceo.userId]);
    await still(h, s.companyId, async () => {
      for (const jobId of [closing, closed, cancelled]) refused(await on(s.c1, asset, { jobId }), 'JOB_NOT_OPEN', jobId);
      refused(await on(s.c1, asset, { workerId: away.userId }), 'HOLDER_NOT_ALLOWED', 'deactivated');
      refused(await on(s.c1, asset, { workerId: s.pm1.userId }), 'HOLDER_NOT_ALLOWED', 'a manager');
      refused(await on(s.c1, asset, { siteId: s.s3 }), 'SITE_ARCHIVED');
    });
    sent(await on(s.c1, asset, { jobId: await jobIn(s, 'draft') }), 201);
  });

  it.each(['closed', 'cancelled'] as const)('G4a-33 (L): against the job being %s first: refused', async (status) => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    if (status === 'closed') await h.ownerQuery(`UPDATE operational.jobs SET status = 'pending_closure', completed_at = now(), updated_at = now() WHERE job_id = $1`, [s.j1]);
    const change = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE', [s.j1]);
    let waiting;
    try {
      waiting = started(on(s.p1, asset, { jobId: s.j1 }));
      await waitForLockWaiters(h, 1);
      const set = status === 'closed'
        ? `status = 'closed', closed_at = now(), closed_by = $2`
        : `status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'Gate'`;
      await change.commit([`UPDATE operational.jobs SET ${set}, updated_at = now() WHERE job_id = $1`, [s.j1, s.ceo.userId]]);
    } finally {
      await change.release();
    }
    refused(await waiting.answer, 'JOB_NOT_OPEN');
    expect(await open(asset)).toEqual([]);
  });

  it('G4a-33 (L): the assignment first: the cancellation waits, and the asset is then listed `job_over`', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    expect(
      await inTurn('asset_assignments', 'INSERT', () => on(s.p1, asset, { jobId: s.j1 }), () => call(g, 'post', `/jobs/${s.j1}/cancel`, s.c1, { reason: 'Gate' })),
    ).toEqual(['201', '200']);
    expect(sent(await aget(g, s.c1, '/attention/job-over'), 200).map((a: any) => a.assetId)).toEqual([asset]);
  });
});

describe('G4a-34 maintenance', () => {
  it('G4a-34: it ends the assignment, whoever’s; nothing is assigned meanwhile; only who covers the assignment completes it', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    const held = await assign(g, s.p2, asset, { jobId: s.j2 });
    const maintenanceId = randomUUID();
    const begun = sent(await maintain(g, s.p1, asset, { maintenanceId }), 201);
    expect([begun.status, begun.assignment]).toEqual(['maintenance', null]);
    expect(await reasonOf(held)).toEqual({ end_reason: 'maintenance', ended_by: s.pm1.userId });
    const audited = await h.ownerQuery<{ actor_id: string }>(
      `SELECT actor_id FROM audit.audit_entries WHERE company_id = $1 AND entry_type IN ('asset_maintenance_started', 'asset_assignment_ended')`, [s.companyId],
    );
    expect(audited.rows.map((r) => r.actor_id)).toEqual([s.pm1.userId, s.pm1.userId]);
    await still(h, s.companyId, async () => {
      refused(await on(s.c1, asset, { jobId: s.j1 }), 'ASSET_IN_MAINTENANCE');
      sent(await maintain(g, s.p1, asset, { maintenanceId }), 200, 'the same start');
      refused(await maintain(g, s.p1, asset), 'ALREADY_IN_MAINTENANCE', 'another start');
      refused(await complete(g, s.p1, asset, maintenanceId), 'NOT_YOUR_ASSIGNMENT', 'P1');
    });
    expect(sent(await complete(g, s.p2, asset, maintenanceId), 200).status).toBe('available');
    await still(h, s.companyId, async () => sent(await complete(g, s.p2, asset, maintenanceId), 200, 'completed twice'));
  });

  it('G4a-34: a CEO’s start on P2’s asset is not P1’s to complete; one whose job is over is anyone’s', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    await assign(g, s.p2, asset, { jobId: s.j2 });
    const maintenanceId = randomUUID();
    sent(await maintain(g, s.c1, asset, { maintenanceId }), 201);
    await still(h, s.companyId, async () => refused(await complete(g, s.p1, asset, maintenanceId), 'NOT_YOUR_ASSIGNMENT'));
    await finish(s, s.j2);
    sent(await complete(g, s.p1, asset, maintenanceId), 200, 'the job is over');
  });

  it('G4a-34: maintenance that ended nothing is completed by any manager; one that ended a site’s, by its manager at completion', async () => {
    const s = await scene(h);
    const free = await makeAsset(g, s.c1);
    const first = randomUUID();
    sent(await maintain(g, s.p2, free, { maintenanceId: first }), 201);
    sent(await complete(g, s.p1, free, first), 200);
    const asset = await makeAsset(g, s.c1);
    await assign(g, s.p1, asset, { siteId: s.s1 });
    const second = randomUUID();
    sent(await maintain(g, s.p1, asset, { maintenanceId: second }), 201);
    await setSitePm(h, s, s.s1, s.pm2.userId);
    await still(h, s.companyId, async () => refused(await complete(g, s.p1, asset, second), 'NOT_YOUR_ASSIGNMENT'));
    sent(await complete(g, s.p2, asset, second), 200);
  });
});

describe('G4a-72 assigning against retiring and maintaining', () => {
  const cases: Array<[string, string, 'INSERT' | 'UPDATE', 'assign first' | 'other first', 'retire' | 'maintain', string[]]> = [
    ['assign then retire', 'asset_assignments', 'INSERT', 'assign first', 'retire', ['201', '409 ASSIGNMENT_OPEN']],
    ['retire then assign', 'assets', 'UPDATE', 'other first', 'retire', ['200', '422 ASSET_RETIRED']],
    ['assign then maintain', 'asset_assignments', 'INSERT', 'assign first', 'maintain', ['201', '201']],
    ['maintain then assign', 'asset_maintenance', 'INSERT', 'other first', 'maintain', ['201', '422 ASSET_IN_MAINTENANCE']],
  ];
  it.each(cases)('G4a-72 (L): %s: the second sees the first', async (_name, table, event, order, kind, want) => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    const c2 = await tokenFor(h, await seedUser(h, { companyId: s.companyId, role: 'ceo' }));
    const give = () => on(s.p1, asset, { jobId: s.j1 });
    const other = () => (kind === 'retire' ? retire(g, c2, asset) : maintain(g, c2, asset));
    const [first, second] = order === 'assign first' ? [give, other] : [other, give];
    expect(await inTurn(table, event, first, second)).toEqual(want);
    const view = await readAsset(g, s.c1, asset);
    const ends = await count(h, `SELECT 1 FROM inventory.asset_assignments WHERE asset_id = $1 AND ended_at IS NULL`, [asset]);
    expect([view.status, ends]).toEqual(kind === 'maintain' ? ['maintenance', 0] : order === 'assign first' ? ['assigned', 1] : ['retired', 0]);
  });
});
