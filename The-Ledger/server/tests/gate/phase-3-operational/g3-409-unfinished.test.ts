/**
 * G3-183 and 184 (job A5, D-39): what `unfinishedForJob` answers, and what `close` takes and records. Spec:
 * docs/backend/phases/PHASE-3-operational.md 3.13, 4.9, 6.4 and 8. The test-owned module calls the closure port.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { HumanActorRequiredError } from '../../../platform/errors/platform-errors.ts';
import type { UnitOfWork } from '../../../platform/index.ts';
import { createExecutionContext, createSystemContext, toCompanyId } from '../../../platform/testing/index.ts';
import { call, unchanged } from '../../support/phase3/api.ts';
import {
  addUser, advance, bench, closer, data, gate32, job, refused, type Closer, type Gate32, type UnfinishedItem, type World32,
} from '../../support/phase3/api-2.ts';
import { DELIVERABLES, MILESTONES, seedItem } from '../../support/phase3/items.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { decideRequest, seedCancellationRequest, seedJobRate, seedRateRequest } from '../../support/phase3/part-2.ts';
import type { Harness } from '../../support/harness.ts';

let review: Closer;
const rows = bench(async (h): Promise<Gate32> => {
  review = await closer();
  return gate32(h, { operational: { exposeClosurePort: true }, extraModules: [review.module] });
});

/** An id that sorts by `head` first: the heads run against the order of the kinds, so a sort by id alone shows. */
const uid = (head: string) => `${head}${randomUUID().slice(1)}`;
/** `count` ids of one kind, ascending. */
const uids = (head: string, count: number) => Array.from({ length: count }, () => uid(head)).sort();
const of = (kind: string, ids: readonly string[]): UnfinishedItem[] => [...ids].sort().map((id) => ({ kind, id }));

const unfinished = (g: Gate32, token: string, jobId: string, query = '') => call(g, 'get', `/__close/${jobId}${query}`, token);

/**
 * Every state of every one of this module's own kinds on one draft job of `w` (worker1 assigned, worker2 not).
 * Rows are written from the highest id down, so that the order of writing is not the answer's.
 */
async function seedEverything(h: Harness, w: World32, jobId: string): Promise<UnfinishedItem[]> {
  const c = w.companyId;
  const expected: UnfinishedItem[] = [];
  for (const [kind, list, head, open] of [
    ['milestone', MILESTONES, 'f', ['upcoming', 'in_progress', 'delayed']],
    ['deliverable', DELIVERABLES, 'e', ['pending', 'submitted']],
  ] as const) {
    const made = list.statuses.flatMap((status) => [{ status, removed: false }, { status, removed: true }]);
    const ids = uids(head, made.length).reverse();
    const kept: string[] = [];
    for (const [i, { status, removed }] of made.entries()) {
      await seedItem(h, list, c, jobId, w.ceo.userId, { itemId: ids[i], status, removedBy: removed ? w.ceo.userId : undefined });
      if (!removed && (open as readonly string[]).includes(status)) kept.push(ids[i]!);
    }
    expected.push(...of(kind, kept));
  }

  // Pending: a normal and a special rate request, and one blocked because worker2 is not assigned to the job.
  const pending = uids('b', 3).reverse();
  await seedRateRequest(h, c, { requestId: pending[1], kind: 'special', jobId, workerId: w.worker1.userId, requestedBy: w.pm1.userId });
  await seedRateRequest(h, c, { requestId: pending[2], kind: 'special', jobId, workerId: w.worker2.userId, requestedBy: w.pm1.userId });
  expected.push(...of('rate_request', pending));
  // One requester holds one pending request of a kind for a worker. PM1's normal one is the world's own, on another job,
  // so the decided ones are PM2's, and PM2's pending one is made after them.
  for (const status of ['declined', 'withdrawn'] as const) {
    const id = await seedRateRequest(h, c, { jobId, workerId: w.worker1.userId, requestedBy: w.pm2.userId });
    await decideRequest(h, 'rate_requests', c, id, status, w.ceo.userId);
  }
  const jobRateId = await seedJobRate(h, c, jobId, w.worker1.userId, w.ceo.userId, '31.00');
  for (const [kind, column, value] of [['normal', 'rate_id', w.rateId], ['special', 'job_rate_id', jobRateId]] as const) {
    const id = await seedRateRequest(h, c, { kind, jobId, workerId: w.worker1.userId, requestedBy: w.pm2.userId });
    await h.ownerQuery(
      `UPDATE operational.rate_requests SET status = 'approved', decided_by = $3, decided_at = now(), ${column} = $4, updated_at = now()
        WHERE company_id = $1 AND request_id = $2`,
      [c, id, w.ceo.userId, value],
    );
  }
  await seedRateRequest(h, c, { requestId: pending[0], kind: 'normal', jobId, workerId: w.worker1.userId, requestedBy: w.pm2.userId });

  const asked = uids('a', 2).reverse();
  await seedCancellationRequest(h, c, { requestId: asked[0], jobId, requestedBy: w.pm1.userId });
  await seedCancellationRequest(h, c, { requestId: asked[1], jobId, requestedBy: w.pm2.userId });
  expected.push(...of('cancellation_request', asked));
  for (const status of ['declined', 'withdrawn'] as const) {
    const id = await seedCancellationRequest(h, c, { jobId, requestedBy: w.ceo.userId });
    await decideRequest(h, 'cancellation_requests', c, id, status, w.ceo.userId);
  }
  const approved = await seedCancellationRequest(h, c, { jobId, requestedBy: w.ceo.userId });
  await h.ownerQuery(
    `UPDATE operational.cancellation_requests SET status = 'approved', decided_by = $3, decided_at = now(), updated_at = now()
      WHERE company_id = $1 AND request_id = $2`,
    [c, approved, w.ceo.userId],
  );
  return expected;
}

describe('G3-183 what is unfinished on a job', () => {
  it('G3-183: exactly the unfinished ones of the job, by kind and then id; another job and company are not read', async () => {
    const { h, g, w } = await rows.fresh();
    const { jobId } = await job(h, w, { workers: [w.worker1.userId] });
    const expected = await seedEverything(h, w, jobId);
    const other = await job(h, w, { workers: [w.worker1.userId] });
    const otherItem = await seedItem(h, MILESTONES, w.companyId, other.jobId, w.ceo.userId);
    // Another company's job under the same id: only the company tells them apart.
    const b = (await rows.fresh()).w;
    await job(h, b, { jobId, workers: [b.worker1.userId] });
    await seedEverything(h, b, jobId);
    const bOnly = await job(h, b);

    await advance(h, w, jobId, 'pending_closure');
    await unchanged(h, [w.companyId, b.companyId], async () => {
      expect(data(await unfinished(g, w.tokens.ceo, jobId))).toEqual(expected);
      // A read: no state check beyond an unknown job (the other job is a draft).
      expect(data(await unfinished(g, w.tokens.ceo, other.jobId, '?without=lock'))).toEqual([{ kind: 'milestone', id: otherItem }]);
      for (const id of [randomUUID(), bOnly.jobId]) {
        refused(await unfinished(g, w.tokens.ceo, id, '?without=lock'), 'NOT_FOUND', id);
      }
    });
  });

  it('G3-183: a job with only finished, removed and decided items, or none, answers an empty list', async () => {
    const { h, g, w } = await rows.open();
    const bare = await job(h, w, { status: 'pending_closure', workers: [w.worker1.userId] });
    const { jobId } = await job(h, w, { workers: [w.worker1.userId] });
    await seedItem(h, MILESTONES, w.companyId, jobId, w.ceo.userId, { status: 'completed' });
    await seedItem(h, MILESTONES, w.companyId, jobId, w.ceo.userId, { removedBy: w.ceo.userId });
    await seedItem(h, DELIVERABLES, w.companyId, jobId, w.ceo.userId, { status: 'approved' });
    await seedItem(h, DELIVERABLES, w.companyId, jobId, w.ceo.userId, { removedBy: w.ceo.userId });
    const rate = await seedRateRequest(h, w.companyId, { jobId, workerId: w.worker1.userId, requestedBy: w.pm2.userId });
    await decideRequest(h, 'rate_requests', w.companyId, rate, 'declined', w.ceo.userId);
    const cancellation = await seedCancellationRequest(h, w.companyId, { jobId, requestedBy: w.pm2.userId });
    await decideRequest(h, 'cancellation_requests', w.companyId, cancellation, 'withdrawn', w.pm2.userId);
    await advance(h, w, jobId, 'pending_closure');
    for (const id of [bare.jobId, jobId]) expect(data(await unfinished(g, w.tokens.ceo, id))).toEqual([]);
  });
});

/** `count` items over this module's kinds and the Review Centre's, already in the order of 4.9 (kind, then id). */
function confirmed(count: number): UnfinishedItem[] {
  const kinds = ['rejected_submission', 'withdrawn_submission', 'issue', 'milestone', 'deliverable', 'rate_request', 'cancellation_request'];
  const ids = Array.from({ length: count }, () => randomUUID()).sort();
  return ids.map((id, i) => ({ kind: kinds[Math.floor((i * kinds.length) / count)]!, id }));
}

async function closing() {
  const at = await rows.open();
  const { jobId } = await job(at.h, at.w, { status: 'pending_closure', workers: [at.w.worker1.userId] });
  const close = (items: readonly unknown[], token = at.w.tokens.ceo) => {
    review.acknowledged.set(jobId, items as readonly UnfinishedItem[]);
    review.refusal = undefined;
    return call(at.g, 'post', `/__close/${jobId}`, token, {});
  };
  return { ...at, jobId, close };
}

describe('G3-184 what closing records', () => {
  it.each([500, 501, 5000])('G3-184: %i items: the first 500 and the total in job_closed, the rest in parts from 2', async (count) => {
    const { h, w, jobId, close } = await closing();
    const items = confirmed(count);
    data(await close(items));
    const closed = await auditEntries(h, w.companyId, { type: 'job_closed', sourceObjectId: jobId });
    expect(closed.map((e) => e.new_value)).toEqual([{ status: 'closed', acknowledged: items.slice(0, 500), acknowledgedTotal: count }]);
    const parts = (await auditEntries(h, w.companyId, { type: 'job_acknowledged_items' })).filter((e) => e.job_id === jobId);
    const rest = Array.from({ length: Math.ceil(count / 500) - 1 }, (_, i) => items.slice((i + 1) * 500, (i + 2) * 500));
    expect(parts.map((e) => e.new_value)).toEqual(rest.map((slice, i) => ({ of: 'job_closed', part: i + 2, items: slice })));
    for (const e of parts) expect([e.source_object_id, e.job_id, e.previous_value, e.actor_id]).toEqual([jobId, jobId, null, w.ceo.userId]);
    expect((await recordedEvents(h, w.companyId, { type: 'JobClosed', sourceObjectId: jobId })).length).toBe(1);
  });

  it('G3-184: 5,001 items, an unknown kind and an id that is no UUID are refused as the id parser refuses, and nothing is written', async () => {
    const { h, w, close } = await closing();
    const cases: ReadonlyArray<readonly [string, readonly unknown[]]> = [
      ['5,001 items', confirmed(5001)],
      ['an unknown kind', [{ kind: 'gate_unknown', id: randomUUID() }]],
      ['an id that is no UUID', [{ kind: 'milestone', id: 'gate-not-a-uuid' }]],
    ];
    for (const [label, items] of cases) {
      await unchanged(h, [w.companyId], async () => {
        const res = await close(items);
        // The port gives its refusals as the platform's errors, for a caller in another module (§4.9).
        expect([label, res.status, (review.refusal as Error | undefined)?.name]).toEqual([label, 400, 'ValidationError']);
      });
    }
  });

  it('G3-184: a PM is refused by the port, for the list and for closing', async () => {
    const { h, g, w, jobId, close } = await closing();
    const { token } = await addUser(h, g, w.companyId, 'pm');
    await unchanged(h, [w.companyId], async () => {
      for (const send of [() => call(g, 'post', `/__close/${jobId}`, token, { acknowledged: [], without: 'lock' }), () => unfinished(g, token, jobId, '?without=lock')]) {
        h.logs.clear();
        expect((await send()).status).toBe(500);
        expect(h.logs.raw().join('\n')).toContain('HumanActorRequiredError');
      }
    });
  });

  it('G3-184: a unit with causation is refused by the port, and does not commit', async () => {
    const { h, w, jobId } = await closing();
    // Only a system actor can carry causation (the platform refuses any other).
    const caused = createExecutionContext({
      companyId: toCompanyId(w.companyId),
      actor: createSystemContext(w.companyId, 'script').actor,
      causation: { eventId: randomUUID(), humanActorId: w.ceo.userId },
    });
    const calls: ReadonlyArray<(uow: UnitOfWork) => Promise<unknown>> = [
      (uow) => review.port!.unfinishedForJob(uow, jobId),
      (uow) => review.port!.close(uow, jobId, null, []),
    ];
    await unchanged(h, [w.companyId], async () => {
      for (const work of calls) {
        let refusal: unknown;
        await expect(
          review.deps!.runInTransaction(caused, async (uow) => {
            await work(uow).catch((error: unknown) => (refusal = error));
          }),
        ).rejects.toThrow();
        expect(refusal).toBeInstanceOf(HumanActorRequiredError);
      }
    });
  });
});
