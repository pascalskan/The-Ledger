/**
 * G3-185 and 186: a serious issue nobody has acknowledged stops a cancellation (D-40). Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.9, 4.10, 4.13, 6 and 9.12. Job A7, with the Review Centre faked.
 *
 * Red under: the issue read skipped, asked after the loss or role checks, or asked before the pending counts (185); asked
 * before the job lock (186).
 */
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { bounded, deferred } from '../../support/latch.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { call, unchanged } from '../../support/phase3/api.ts';
import { bench, data, job, loss, newCancellation, refused } from '../../support/phase3/api-2.ts';
import { seedCancellationRequest, type JobStatus } from '../../support/phase3/part-2.ts';

const rows = bench();

const make = async (status: JobStatus) => {
  const { h, g, w } = await rows.open();
  const { jobId } = await job(h, w, { status, workers: [w.worker1.userId] });
  const cancel = (token = w.tokens.ceo, more: Record<string, unknown> = {}) =>
    call(g, 'post', `/jobs/${jobId}/cancel`, token, { reason: 'Gate reason', ...more });
  return { h, g, w, jobId, cancel };
};
/** The ids as the port gave them; the specification states no order of its own. */
const named = (res: Response, ids: readonly string[]) =>
  expect([...(refused(res, 'ISSUE_UNACKNOWLEDGED').issueIds as string[])].sort()).toEqual([...ids].sort());

describe('G3-185 unacknowledged serious issues', () => {
  it.each(['draft', 'scheduled', 'active'] as const)('G3-185: the CEO does not cancel a %s job; with none reported it is cancelled', async (status) => {
    const { h, g, w, jobId, cancel } = await make(status);
    const issues = [randomUUID(), randomUUID()];
    g.reviewer.issues.set(jobId, issues);
    await unchanged(h, [w.companyId], async () => {
      named(await cancel(), issues);
    });
    g.reviewer.issues.delete(jobId);
    expect(data(await cancel()).status).toBe('cancelled');
  });

  it('G3-185: pending items are named first; the issues come before any loss and before a PM is refused for one', async () => {
    const { h, g, w, jobId, cancel } = await make('draft');
    const issues = [randomUUID(), randomUUID()];
    const lost = loss();
    g.reviewer.issues.set(jobId, issues);
    await unchanged(h, [w.companyId], async () => {
      named(await cancel(w.tokens.pm1), issues);
      g.reviewer.pending.set(jobId, { timesheet: 0, report: 0, expense: 1 });
      refused(await cancel(), 'PENDING_SUBMISSIONS');
      g.reviewer.pending.delete(jobId);
      g.reviewer.losses.set(jobId, [lost]);
      named(await cancel(), issues);
      named(await cancel(w.tokens.ceo, { acknowledgedLosses: [lost.submissionId] }), issues);
      named(await cancel(w.tokens.pm1), issues);
    });
    g.reviewer.issues.delete(jobId);
    refused(await cancel(w.tokens.pm1), 'FORBIDDEN');
    expect(data(await cancel(w.tokens.ceo, { acknowledgedLosses: [lost.submissionId] })).status).toBe('cancelled');
  });

  it('G3-185: a PM on an active job is refused before anything about its issues', async () => {
    const { h, g, w, jobId, cancel } = await make('active');
    g.reviewer.issues.set(jobId, [randomUUID()]);
    await unchanged(h, [w.companyId], async () => {
      refused(await cancel(w.tokens.pm1), 'FORBIDDEN');
    });
  });

  it('G3-185: a PM may still ask; approving is refused and the request stays pending, then cancels', async () => {
    const { h, g, w, jobId } = await make('active');
    const issues = [randomUUID(), randomUUID()];
    g.reviewer.issues.set(jobId, issues);
    data(await call(g, 'post', '/cancellation-requests', w.tokens.pm1, newCancellation(jobId)), 201);
    const other = await make('active');
    const requestId = await seedCancellationRequest(h, other.w.companyId, { jobId: other.jobId, requestedBy: other.w.pm1.userId });
    other.g.reviewer.issues.set(other.jobId, issues);
    const approve = () => call(other.g, 'post', `/cancellation-requests/${requestId}/approve`, other.w.tokens.ceo, {});
    await unchanged(h, [other.w.companyId], async () => {
      named(await approve(), issues);
    });
    const status = async () =>
      (await h.ownerQuery<{ status: string }>('SELECT status FROM operational.cancellation_requests WHERE request_id = $1', [requestId])).rows[0]!.status;
    expect(await status()).toBe('pending');
    other.g.reviewer.issues.delete(other.jobId);
    data(await approve());
    expect(await status()).toBe('approved');
  });
});

describe('G3-186 an issue intake and a cancellation', () => {
  it('G3-186: the issue first: the cancel waits for the job, and then sees it', async () => {
    const { h, g, jobId, cancel } = await make('active');
    const issue = randomUUID();
    const intake = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR SHARE', [jobId]);
    let answer: Promise<Response>;
    try {
      answer = start(cancel());
      await waitForLockWaiters(h, 1);
      expect(g.reviewer.asked.filter((a) => a.jobId === jobId)).toEqual([]);
      g.reviewer.issues.set(jobId, [issue]);
    } finally {
      await intake.release();
    }
    named(await answer, [issue]);
  });

  it('G3-186: the cancel first: the intake waits, and finds the job cancelled', async () => {
    const { h, g, jobId, cancel } = await make('active');
    const asked = deferred<void>();
    const go = deferred<void>();
    g.reviewer.before = async (which) => {
      if (which !== jobId) return;
      asked.resolve();
      await go.promise;
    };
    try {
      const answer = start(cancel());
      await bounded(asked.promise, undefined, 'the port was not asked');
      const intake = h.pools.owner.withClient(async (client) =>
        (await client.query('SELECT status FROM operational.jobs WHERE job_id = $1 FOR SHARE', [jobId])).rows[0] as { status: string });
      await waitForLockWaiters(h, 1);
      go.resolve();
      data(await answer);
      expect((await intake).status).toBe('cancelled');
      expect(g.reviewer.asked.filter((a) => a.jobId === jobId).map((a) => a.method)).toContain('unacknowledgedSeriousIssues');
    } finally {
      go.resolve();
      g.reviewer.before = undefined;
    }
  });
});
