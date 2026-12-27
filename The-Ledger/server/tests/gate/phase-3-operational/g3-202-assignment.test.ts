/**
 * Assignment and clashes: G3-46 to 49, 72 is in the latch file, 89, 90, 132, 178. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.5, 4.12, 5.3, 6, 9.7.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { call, unchanged } from '../../support/phase3/api.ts';
import { addWorker, bench, data, job, keys, refused, type World32 } from '../../support/phase3/api-2.ts';
import { auditEntries, recordedEvents, seedOperational } from '../../support/phase3/part-1.ts';
import { day, removeAssignment, seedAssignment, type JobStatus } from '../../support/phase3/part-2.ts';
import { seedUser } from '../../support/users.ts';
import type { Harness } from '../../support/harness.ts';
import type { Gate32 } from '../../support/phase3/api-2.ts';

const rows = bench();

/** A window of its own for each row, so that rows do not clash with each other. */
let windows = 0;
const window = (): number => 1200 + 40 * (windows += 1);

const assign = (g: Gate32, token: string, jobId: string, workerId: string, overrideConflicts?: unknown) =>
  call(g, 'post', `/jobs/${jobId}/assignments`, token, { workerId, ...(overrideConflicts === undefined ? {} : { overrideConflicts }) });

const pairs = (clashes: Array<{ workerId: string; jobId: string }>): string[] => clashes.map((c) => `${c.workerId} ${c.jobId}`).sort();

/** Two open jobs sharing exactly one day, the worker on the first. */
async function clash(h: Harness, w: World32, workerId: string, status: JobStatus = 'scheduled') {
  const from = window();
  const first = await job(h, w, { from: day(from), to: day(from + 4), status, workers: [workerId] });
  const second = await job(h, w, { from: day(from + 4), to: day(from + 8) });
  return { first: first.jobId, second: second.jobId, from };
}

async function overrides(h: Harness, w: World32, jobId: string) {
  const entries = await auditEntries(h, w.companyId, { type: 'scheduling_conflict_override', sourceObjectId: jobId });
  const events = await recordedEvents(h, w.companyId, { sourceObjectId: jobId });
  return {
    entries,
    detected: events.filter((e) => e.event_type === 'SchedulingConflictDetected'),
    overridden: events.filter((e) => e.event_type === 'SchedulingConflictOverridden'),
  };
}

describe('G3-46 who may be assigned', () => {
  it('G3-46: a PM, a deactivated user and a user with no profile are 422; company B\'s worker and an unknown id are 404', async () => {
    const { h, g, w } = await rows.open();
    const gone = await addWorker(h, w);
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [gone.userId]);
    const bare = await seedUser(h, { companyId: w.companyId, role: 'worker' });
    const b = await seedOperational(h);
    const { jobId } = await job(h, w, { from: day(window()) });
    await unchanged(h, [w.companyId, b.companyId], async () => {
      for (const id of [w.pm2.userId, gone.userId, bare.userId]) refused(await assign(g, w.tokens.pm1, jobId, id), 'NOT_ELIGIBLE', id);
      for (const id of [b.worker1.userId, randomUUID()]) refused(await assign(g, w.tokens.pm1, jobId, id), 'NOT_FOUND', id);
    });
    const made = data(await assign(g, w.tokens.pm1, jobId, w.worker1.userId), 201);
    keys(made, 'assignmentForPm');
  });
});

describe('G3-47 and 48 a clash is shown, and overridden by name', () => {
  it('G3-47: one shared day is 409 with the clash and nothing written; named, written once with the audit and both events', async () => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w);
    const { first, second } = await clash(h, w, worker.userId);
    let shown: any[] = [];
    await unchanged(h, [w.companyId], async () => {
      shown = refused(await assign(g, w.tokens.pm1, second, worker.userId), 'SCHEDULING_CONFLICT').clashes;
    });
    expect(pairs(shown)).toEqual(pairs([{ workerId: worker.userId, jobId: first }]));
    keys(shown[0], 'clash');
    const override = [{ workerId: worker.userId, jobId: first }];
    const made = data(await assign(g, w.tokens.pm1, second, worker.userId, override), 201);
    expect(made).toMatchObject({ jobId: second, worker: { userId: worker.userId }, removedAt: null });
    const after = await overrides(h, w, second);
    expect([after.entries.length, after.detected.length, after.overridden.length]).toEqual([1, 1, 1]);
    expect(after.detected[0]!.payload).toEqual({ jobId: second, workerId: worker.userId, conflictingJobIds: [first] });
    await unchanged(h, [w.companyId], async () => {
      expect(data(await assign(g, w.tokens.pm1, second, worker.userId)).assignmentId).toBe(made.assignmentId);
    });
  });

  it('G3-48: a present clash left unnamed is 409 again, its job under another worker included; a gone one named writes no override', async () => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w);
    const other = await addWorker(h, w);
    const from = window();
    const one = await job(h, w, { from: day(from), to: day(from + 9), workers: [worker.userId] });
    const two = await job(h, w, { from: day(from), to: day(from + 9), workers: [worker.userId] });
    const target = await job(h, w, { from: day(from + 2) });
    await unchanged(h, [w.companyId], async () => {
      const named = [{ workerId: worker.userId, jobId: one.jobId }, { workerId: other.userId, jobId: two.jobId }];
      const shown = refused(await assign(g, w.tokens.pm1, target.jobId, worker.userId, named), 'SCHEDULING_CONFLICT').clashes;
      expect(pairs(shown)).toContain(`${worker.userId} ${two.jobId}`);
    });
    await removeAssignment(h, w.companyId, one.assignments[0]!, w.ceo.userId);
    const all = [one.jobId, two.jobId].map((jobId) => ({ workerId: worker.userId, jobId }));
    data(await assign(g, w.tokens.pm1, target.jobId, worker.userId, all), 201);
    const after = await overrides(h, w, target.jobId);
    expect(after.entries.map((e) => (e.new_value as { workerId: string }).workerId)).toEqual([worker.userId]);
    expect(after.overridden.map((e) => e.payload.conflictingJobIds)).toEqual([[two.jobId]]);
  });
});

describe('G3-49 and 89 moving dates and reopening onto a clash', () => {
  it('G3-49: dates moved onto a clash are 409; with the pairs, moved with the override', async () => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w);
    const from = window();
    const fixed = await job(h, w, { from: day(from), workers: [worker.userId] });
    const moving = await job(h, w, { from: day(from + 10), workers: [worker.userId] });
    const move = (overrideConflicts?: unknown) =>
      call(g, 'post', `/jobs/${moving.jobId}/dates`, w.tokens.pm1, { scheduledDate: day(from), scheduledEndDate: null, ...(overrideConflicts ? { overrideConflicts } : {}) });
    await unchanged(h, [w.companyId], async () => {
      expect(pairs(refused(await move(), 'SCHEDULING_CONFLICT').clashes)).toEqual(pairs([{ workerId: worker.userId, jobId: fixed.jobId }]));
    });
    expect(data(await move([{ workerId: worker.userId, jobId: fixed.jobId }])).scheduledDate).toBe(day(from));
    const after = await overrides(h, w, moving.jobId);
    expect([after.entries.length, after.detected.length, after.overridden.length]).toEqual([1, 1, 1]);
  });

  it('G3-89: a job pending closure is reopened onto a clash only with the pairs', async () => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w);
    const from = window();
    const done = await job(h, w, { from: day(from), status: 'pending_closure', workers: [worker.userId] });
    const open = await job(h, w, { from: day(from), status: 'scheduled', workers: [worker.userId] });
    const reopen = (body: unknown) => call(g, 'post', `/jobs/${done.jobId}/reopen`, w.tokens.pm1, body);
    await unchanged(h, [w.companyId], async () => {
      expect(pairs(refused(await reopen({}), 'SCHEDULING_CONFLICT').clashes)).toEqual(pairs([{ workerId: worker.userId, jobId: open.jobId }]));
    });
    expect(data(await reopen({ overrideConflicts: [{ workerId: worker.userId, jobId: open.jobId }] })).status).toBe('active');
    expect((await overrides(h, w, done.jobId)).entries.length).toBe(1);
  });
});

describe('G3-178 no false clash', () => {
  const free = async (make: (h: Harness, w: World32, workerId: string, from: number) => Promise<{ target: string }>) => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w);
    const { target } = await make(h, w, worker.userId, window());
    data(await assign(g, w.tokens.pm1, target, worker.userId), 201);
    expect((await overrides(h, w, target)).entries).toEqual([]);
  };

  it.each(['closed', 'cancelled', 'pending_closure'] as const)('G3-178: the other job being %s', async (status) => {
    await free(async (h, w, workerId, from) => {
      await job(h, w, { from: day(from), status, workers: [workerId] });
      return { target: (await job(h, w, { from: day(from) })).jobId };
    });
  });

  it('G3-178: the other assignment removed', async () => {
    await free(async (h, w, workerId, from) => {
      const other = await job(h, w, { from: day(from), workers: [workerId] });
      await removeAssignment(h, w.companyId, other.assignments[0]!, w.ceo.userId);
      return { target: (await job(h, w, { from: day(from) })).jobId };
    });
  });

  it.each<[string, number | undefined]>([['its end date', 3], ['a job with no end date', undefined]])('G3-178: a job starting the day after %s', async (_what, length) => {
    await free(async (h, w, workerId, from) => {
      await job(h, w, { from: day(from), ...(length === undefined ? {} : { to: day(from + length) }), workers: [workerId] });
      return { target: (await job(h, w, { from: day(from + (length ?? 0) + 1) })).jobId };
    });
  });
});

describe('G3-90 clash indicators on the schedule', () => {
  it('G3-90: the entry carries the other job, another PM\'s and a draft\'s included, and a draft has no entry', async () => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w);
    const from = window();
    const mine = await job(h, w, { from: day(from), status: 'scheduled', workers: [worker.userId], title: 'Gate mine' });
    const theirs = await job(h, w, { from: day(from), status: 'scheduled', title: 'Gate theirs', assignedPmId: w.pm2.userId });
    const draft = await job(h, w, { from: day(from), title: 'Gate draft' });
    for (const other of [theirs, draft]) await seedAssignment(h, w.companyId, other.jobId, worker.userId, w.ceo.userId);
    const res = await call(g, 'get', `/schedule?from=${day(from)}&to=${day(from)}&limit=100`, w.tokens.pm1);
    const entries = data(res) as any[];
    expect(entries.map((e) => e.jobId).sort()).toEqual([mine.jobId, theirs.jobId].sort());
    const entry = entries.find((e) => e.jobId === mine.jobId);
    keys(entry, 'scheduleEntry');
    expect(entry.crew.map((c: any) => c.userId)).toEqual([worker.userId]);
    expect(entry.conflicts.map((c: any) => c.jobId).sort()).toEqual([theirs.jobId, draft.jobId].sort());
    expect(entry.conflicts.find((c: any) => c.jobId === theirs.jobId)).toMatchObject({
      workerId: worker.userId, title: 'Gate theirs', scheduledDate: day(from), scheduledEndDate: null, assignedPm: { userId: w.pm2.userId },
    });
  });
});

describe('G3-132 the only worker archived', () => {
  it('G3-132: not removed until another is on; a repeat writes nothing; no new job, and no archived PM; their dates still clash', async () => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w);
    const from = window();
    const own = await job(h, w, { from: day(from), status: 'scheduled', workers: [worker.userId] });
    const second = await job(h, w, { from: day(from + 10), status: 'scheduled', workers: [worker.userId] });
    const movable = await job(h, w, { from: day(from + 20), workers: [worker.userId] });
    const fresh = await job(h, w, { from: day(from + 30) });
    const pm = await seedUser(h, { companyId: w.companyId, role: 'pm' });
    for (const id of [worker.userId, pm.userId]) {
      await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [id]);
    }
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', `/jobs/${own.jobId}/assignments/${own.assignments[0]}/remove`, w.tokens.pm1), 'LAST_WORKER');
      expect(data(await assign(g, w.tokens.pm1, second.jobId, worker.userId)).assignmentId).toBe(second.assignments[0]);
      refused(await assign(g, w.tokens.pm1, fresh.jobId, worker.userId), 'NOT_ELIGIBLE');
      refused(await call(g, 'post', `/jobs/${fresh.jobId}/pm`, w.tokens.ceo, { assignedPmId: pm.userId }), 'NOT_ELIGIBLE');
      refused(
        await call(g, 'post', `/jobs/${movable.jobId}/dates`, w.tokens.pm1, { scheduledDate: day(from + 10), scheduledEndDate: null }),
        'SCHEDULING_CONFLICT',
      );
    });
    data(await assign(g, w.tokens.pm1, own.jobId, w.worker2.userId), 201);
    data(await call(g, 'post', `/jobs/${own.jobId}/assignments/${own.assignments[0]}/remove`, w.tokens.pm1));
  });
});
