/**
 * The public functions of 4.9 that part 3.2 adds: G3-113 to 116. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.9, 9.12. Called as another module would: in a unit of its own.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UnitOfWork } from '../../../platform/testing/index.ts';
import { once } from '../../support/phase3/api.ts';
import { seedOperational } from '../../support/phase3/part-1.ts';
import { job } from '../../support/phase3/api-2.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { removeAssignment, seedAssignment, seedJob, type JobStatus } from '../../support/phase3/part-2.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const runner = once(() => operationalRunner(h));

async function scene() {
  const r = await runner();
  const a = await seedOperational(h);
  const b = await seedOperational(h);
  const world = a as unknown as Parameters<typeof job>[1];
  /** Calls a public function of the index in a unit of company A. */
  const ask = <T = any>(name: string, ...args: unknown[]): Promise<T> =>
    r.unit('identity', a.ceo, (uow: UnitOfWork) => {
      const fn = r.index[name];
      if (typeof fn !== 'function') throw new Error(`gate: the operational index exports no ${name}`);
      return (fn as (u: UnitOfWork, ...x: unknown[]) => Promise<T>)(uow, ...args);
    });
  const theirs = await seedJob(h, b.companyId, { siteId: b.siteId, clientId: b.clientId, createdBy: b.ceo.userId, assignedPmId: b.pm1.userId });
  return { a, b, world, ask, theirs };
}

describe('G3-113 which jobs a PM manages', () => {
  it('G3-113: exactly P1\'s present jobs, only the statuses asked, nothing of company B, before and after a move', async () => {
    const { a, world, ask, theirs } = await scene();
    const made: Partial<Record<JobStatus, string>> = {};
    for (const status of ['draft', 'scheduled', 'active', 'closed'] as const) {
      made[status] = (await job(h, world, { status, workers: [a.worker1.userId] })).jobId;
    }
    const others = (await job(h, world, { assignedPmId: a.pm2.userId })).jobId;
    const sorted = async (...args: unknown[]) => [...(await ask<string[]>('listManagedJobIds', a.pm1.userId, ...args))].sort();
    expect(await sorted()).toEqual(Object.values(made).sort());
    expect(await sorted(['scheduled', 'active'])).toEqual([made.scheduled, made.active].sort());
    const manager = async (jobId: string) => ask<boolean>('isJobManager', jobId, a.pm1.userId);
    for (const jobId of Object.values(made)) expect(await manager(jobId!)).toBe(true);
    for (const jobId of [others, theirs, randomUUID()]) expect(await manager(jobId)).toBe(false);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [made.scheduled, a.pm2.userId]);
    expect(await manager(made.scheduled!)).toBe(false);
    expect(await sorted()).toEqual([made.draft, made.active, made.closed].sort());
    expect(await sorted(['scheduled', 'active'])).toEqual([made.active]);
  });
});

describe('G3-114 and 116 whether and when a worker was on a job', () => {
  it('G3-114: current and removed are true, never assigned and company B\'s job are false', async () => {
    const { a, b, world, ask, theirs } = await scene();
    const { jobId, assignments } = await job(h, world, { workers: [a.worker1.userId] });
    await seedAssignment(h, b.companyId, theirs, b.worker1.userId, b.ceo.userId);
    const was = (id: string, worker: string) => ask<boolean>('wasEverAssigned', id, worker);
    expect(await was(jobId, a.worker1.userId)).toBe(true);
    await removeAssignment(h, a.companyId, assignments[0]!, a.ceo.userId);
    expect(await was(jobId, a.worker1.userId)).toBe(true);
    expect(await was(jobId, a.worker2.userId)).toBe(false);
    expect(await was(theirs, b.worker1.userId)).toBe(false);
  });

  it('G3-116: the last removal and its grace, and `null` while one is current or none ever was', async () => {
    const { a, b, world, ask, theirs } = await scene();
    const { jobId } = await job(h, world);
    type Removal = { removedAt: Date | string; itemsUntil: Date | string } | null;
    const last = () => ask<Removal>('getLastRemoval', jobId, a.worker1.userId);
    const stored = async (id: string) => {
      const row = (await h.ownerQuery<{ removed_at: Date; items_until: Date }>(
        'SELECT removed_at, items_until FROM operational.job_assignments WHERE assignment_id = $1', [id],
      )).rows[0]!;
      return { removedAt: row.removed_at.getTime(), itemsUntil: row.items_until.getTime() };
    };
    const told = async () => {
      const found = (await last())!;
      return { removedAt: new Date(found.removedAt).getTime(), itemsUntil: new Date(found.itemsUntil).getTime() };
    };
    expect(await last()).toBeNull();
    const first = await seedAssignment(h, a.companyId, jobId, a.worker1.userId, a.ceo.userId);
    expect(await last()).toBeNull();
    await removeAssignment(h, a.companyId, first, a.ceo.userId);
    expect(await told()).toEqual(await stored(first));
    const second = await seedAssignment(h, a.companyId, jobId, a.worker1.userId, a.ceo.userId);
    expect(await last()).toBeNull();
    await removeAssignment(h, a.companyId, second, a.ceo.userId);
    expect(await told()).toEqual(await stored(second));
    const theirsId = await seedAssignment(h, b.companyId, theirs, b.worker1.userId, b.ceo.userId);
    await removeAssignment(h, b.companyId, theirsId, b.ceo.userId);
    expect(await ask('getLastRemoval', theirs, b.worker1.userId)).toBeNull();
  });
});

describe('G3-115 job contexts', () => {
  it('G3-115: own ids only, with the fields of 4.9; `null` for unknown and company B; more than 200 ids refused', async () => {
    const { a, world, ask, theirs } = await scene();
    const one = (await job(h, world)).jobId;
    const two = (await job(h, world, { status: 'pending_closure', workers: [a.worker1.userId] })).jobId;
    const single = await ask('getJobContext', one);
    expect(single).toEqual({ jobId: one, title: 'Gate Job', status: 'draft', siteId: a.siteId, assignedPmId: a.pm1.userId, completedAt: null });
    expect((await ask('getJobContext', two)).completedAt).not.toBeNull();
    const many = async (ids: string[]) => {
      const found = await ask<any>('getJobContexts', ids);
      return (Array.isArray(found) ? found : [...found.values()]).sort((x: any, y: any) => x.jobId.localeCompare(y.jobId));
    };
    expect(await many([one, two, theirs, randomUUID()])).toEqual([single, await ask('getJobContext', two)].sort((x, y) => x.jobId.localeCompare(y.jobId)));
    expect(await many([])).toEqual([]);
    await expect(many(Array.from({ length: 201 }, () => randomUUID()))).rejects.toThrow();
    for (const jobId of [theirs, randomUUID()]) {
      expect(await ask('getJobContext', jobId)).toBeNull();
      expect(await ask('lockJobForSubmission', jobId)).toBeNull();
    }
    const locked = await ask<any>('lockJobForSubmission', one);
    expect(typeof locked === 'string' ? locked : locked.status).toBe('draft');
  });
});
