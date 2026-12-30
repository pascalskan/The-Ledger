/**
 * The closure port and cancellation: G3-38 to 42, 95, 117, 119. Spec: docs/backend/phases/PHASE-3-operational.md 4.2,
 * 4.9, 5.3, 5.4, 9.1, 9.6. The Review Centre's side is faked, and a test-owned module requires the port.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { HumanActorRequiredError } from '../../../platform/errors/platform-errors.ts';
import { call, once, unchanged } from '../../support/phase3/api.ts';
import { bench, closer, data, GATE_AUDIT, GATE_EVENT, gate32, job, loss, refused, type Closer, type Gate32 } from '../../support/phase3/api-2.ts';
import { auditEntries, loadOperational, recordedEvents, requiresCeoReentry } from '../../support/phase3/part-1.ts';
import { portFakes } from '../../support/phase3/ports.ts';
import type { JobStatus } from '../../support/phase3/part-2.ts';

let review: Closer;
const rows = bench(async (h): Promise<Gate32> => {
  review = await closer();
  return gate32(h, { operational: { exposeClosurePort: true }, extraModules: [review.module] });
});

const make = async (status: JobStatus) => {
  const { h, g, w } = await rows.open();
  const { jobId } = await job(h, w, { status, workers: [w.worker1.userId] });
  return { h, g, w, jobId };
};
const close = (g: Gate32, token: string, jobId: string, body: Record<string, unknown> = {}) =>
  call(g, 'post', `/__close/${jobId}`, token, body);
const statusOf = async (jobId: string) =>
  (await rows.harness().ownerQuery<Record<string, unknown>>('SELECT * FROM operational.jobs WHERE job_id = $1', [jobId])).rows[0]!;

describe('G3-38, 95 one way to closed', () => {
  const index = once(loadOperational);

  it('G3-95: the factory with fakes provides identity.archivedWork and, only when asked, the closure port', async () => {
    const { createOperationalModule } = await index();
    expect((createOperationalModule(portFakes()).providesPorts ?? []).map((binding) => binding.token.name)).toEqual(['identity.archivedWork']);
    expect((createOperationalModule({ ...portFakes(), exposeClosurePort: true }).providesPorts ?? []).map((b) => b.token.name).sort()).toEqual([
      'identity.archivedWork',
      'operational.jobClosure',
    ]);
  });

  it('G3-38: the index exports no function that closes or moves a job, and no route closes one', async () => {
    const exported = Object.entries(await index()).filter(([, value]) => typeof value === 'function').map(([name]) => name);
    expect(exported.filter((name) => /clos(e|ing)(?!.*port)|transition|setjobstatus/i.test(name))).toEqual([]);
    const { h, g, w, jobId } = await make('pending_closure');
    await unchanged(h, [w.companyId], async () => {
      for (const path of [`/jobs/${jobId}/close`, `/jobs/${jobId}/closed`, `/jobs/${jobId}/status`]) {
        const res = await call(g, 'post', path, w.tokens.ceo, { status: 'closed' });
        expect([path, res.status]).toEqual([path, 404]);
      }
      refused(await call(g, 'patch', `/jobs/${jobId}`, w.tokens.ceo, { status: 'closed' }), 'VALIDATION_ERROR');
    });
  });
});

describe('G3-39 the port is for a CEO', () => {
  it('G3-39: a PM is refused', async () => {
    const { h, g, w, jobId } = await make('pending_closure');
    await unchanged(h, [w.companyId], async () => {
      for (const body of [{}, { without: 'lock' }, { without: 'lock', blocked: { timesheet: 1, report: 0, expense: 0 } }]) {
        // The port is for a CEO: the platform refuses the call and the unit is poisoned, which the test route does not map.
        h.logs.clear();
        const res = await close(g, w.tokens.pm1, jobId, body);
        expect(res.status).toBe(500);
        expect(h.logs.raw().join('\n')).toContain('HumanActorRequiredError');
      }
    });
  });

  it('G3-39: a system unit is refused, and a unit that catches the refusal does not commit', async () => {
    const { h, w, jobId } = await make('pending_closure');
    await unchanged(h, [w.companyId], async () => {
      await expect(
        review.system(w.companyId, async (uow) => {
          await uow.audit.append({ entryType: GATE_AUDIT, sourceObjectType: 'job', sourceObjectId: jobId });
          await review.port!.close(uow, jobId, null, []).catch(() => undefined);
        }),
      ).rejects.toBeInstanceOf(HumanActorRequiredError);
      await expect(review.system(w.companyId, (uow) => review.port!.lockForClosure(uow, jobId))).rejects.toBeInstanceOf(HumanActorRequiredError);
    });
  });

  it('G3-39: a subscriber is refused: a worker with one that requires the port is not built', async () => {
    const { h } = await make('pending_closure');
    const { createOperationalModule } = await loadOperational();
    const operational = createOperationalModule({ ...portFakes(), exposeClosurePort: true });
    const identity = createIdentityModule({ requireArchivedWork: true, provideCeoReentry: requiresCeoReentry(operational) });
    await expect(
      h.createTestWorker({
        modules: [identity, tenantModule, operational, review.module],
      }),
    ).rejects.toThrow(/human-only port "operational\.jobClosure"/);
  });
});

describe('G3-40, 41 closing and a blocked closure', () => {
  it('G3-40: the entry lists exactly the items given, one of each kind, or none; the job holds who, when and the notes', async () => {
    const { UNFINISHED_KINDS } = (await loadOperational()) as unknown as { UNFINISHED_KINDS?: readonly string[] };
    // The list of 4.9, at least and in its order: a later phase adds kinds of its own (Phase 4a, `asset_assignment`).
    const known = ['rejected_submission', 'withdrawn_submission', 'issue', 'milestone', 'deliverable', 'rate_request', 'cancellation_request'];
    expect(UNFINISHED_KINDS?.filter((kind) => known.includes(kind))).toEqual(known);
    const one = UNFINISHED_KINDS!.map((kind) => ({ kind, id: randomUUID() }));
    for (const acknowledged of [one, []]) {
      const { h, g, w, jobId } = await make('pending_closure');
      const locked = data(await close(g, w.tokens.ceo, jobId, { notes: 'Gate notes\nsecond line', acknowledged }));
      expect(locked).toMatchObject({ jobId });
      expect(await statusOf(jobId)).toMatchObject({ status: 'closed', closed_by: w.ceo.userId, closure_notes: 'Gate notes\nsecond line' });
      const entries = await auditEntries(h, w.companyId, { type: 'job_closed', sourceObjectId: jobId });
      expect(entries.length).toBe(1);
      expect(entries[0]!.new_value).toEqual({ status: 'closed', acknowledged, acknowledgedTotal: acknowledged.length });
      expect((await auditEntries(h, w.companyId, { type: 'job_acknowledged_items' })).filter((e) => e.job_id === jobId)).toEqual([]);
      const events = await recordedEvents(h, w.companyId, { sourceObjectId: jobId });
      expect(events.map((e) => e.event_type)).toEqual(['JobClosed']);
      expect(Object.keys(events[0]!.payload).sort()).toEqual(['clientId', 'closedAt', 'jobId', 'siteId']);
      await unchanged(h, [w.companyId], async () => {
        refused(await close(g, w.tokens.ceo, jobId, { without: 'lock' }), 'JOB_NOT_OPEN');
        refused(await close(g, w.tokens.ceo, jobId, { acknowledged }), 'JOB_NOT_OPEN');
        refused(await close(g, w.tokens.ceo, jobId, { without: 'lock', blocked: { timesheet: 1, report: 0, expense: 0 } }), 'JOB_NOT_OPEN');
      });
    }
  });

  it('G3-40: `close` and `recordBlocked` check the state themselves, and an unknown job is 404', async () => {
    const { h, g, w, jobId } = await make('active');
    const blocked = { timesheet: 1, report: 0, expense: 0 };
    await unchanged(h, [w.companyId], async () => {
      for (const body of [{}, { without: 'lock' }, { without: 'lock', blocked }]) {
        refused(await close(g, w.tokens.ceo, jobId, body), 'INVALID_TRANSITION', JSON.stringify(body));
        refused(await close(g, w.tokens.ceo, randomUUID(), body), 'NOT_FOUND', JSON.stringify(body));
      }
    });
  });

  it('G3-41: a blocked closure commits job_closure_blocked with the counts and leaves the job', async () => {
    const { h, g, w, jobId } = await make('pending_closure');
    const before = await statusOf(jobId);
    data(await close(g, w.tokens.ceo, jobId, { blocked: { timesheet: 2, report: 0, expense: 1 } }));
    expect(await statusOf(jobId)).toEqual(before);
    const entries = await auditEntries(h, w.companyId, { type: 'job_closure_blocked', sourceObjectId: jobId });
    expect(entries.length).toBe(1);
    expect(entries[0]!.new_value).toMatchObject({ timesheet: 2, report: 0, expense: 1 });
    expect(await recordedEvents(h, w.companyId, { sourceObjectId: jobId })).toEqual([]);
  });
});

describe('G3-42, 117, 119 what stops a cancellation', () => {
  const cancel = (g: Gate32, token: string, jobId: string, body: Record<string, unknown> = {}) =>
    call(g, 'post', `/jobs/${jobId}/cancel`, token, { reason: 'Gate reason', ...body });

  it.each(['draft', 'scheduled', 'active'] as const)('G3-42: a %s job with an item of any kind pending is 422', async (status) => {
    const { h, g, w, jobId } = await make(status);
    await unchanged(h, [w.companyId], async () => {
      for (const kind of ['timesheet', 'report', 'expense'] as const) {
        g.reviewer.pending.set(jobId, { timesheet: 0, report: 0, expense: 0, [kind]: 1 });
        refused(await cancel(g, w.tokens.ceo, jobId), 'PENDING_SUBMISSIONS', kind);
      }
    });
  });

  it('G3-42: an active job is not cancelled without a reason; the reason then stays in the history', async () => {
    const { h, g, w, jobId } = await make('active');
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', `/jobs/${jobId}/cancel`, w.tokens.ceo, {}), 'REASON_REQUIRED');
    });
    expect(data(await cancel(g, w.tokens.ceo, jobId)).cancellationReason).toBe('Gate reason');
    const [entry] = await auditEntries(h, w.companyId, { type: 'job_cancelled', sourceObjectId: jobId });
    expect(JSON.stringify([entry!.new_value, entry!.metadata])).toContain('Gate reason');
    expect(entry!.new_value).toMatchObject({ acknowledgedTotal: 0 });
  });

  it.each(['draft', 'scheduled', 'active'] as const)('G3-117: every loss of a %s job is named, pending items first', async (status) => {
    const { h, g, w, jobId } = await make(status);
    const losses = [loss('timesheet'), loss('expense')];
    g.reviewer.losses.set(jobId, losses);
    const junk = randomUUID();
    await unchanged(h, [w.companyId], async () => {
      for (const acknowledgedLosses of [[], [losses[0]!.submissionId]]) {
        const details = refused(await cancel(g, w.tokens.ceo, jobId, { acknowledgedLosses }), 'UNRESOLVED_LOSSES');
        expect(details.losses).toEqual(expect.arrayContaining(losses));
        expect(details.losses.length).toBe(2);
      }
      g.reviewer.pending.set(jobId, { timesheet: 1, report: 0, expense: 0 });
      refused(await cancel(g, w.tokens.ceo, jobId), 'PENDING_SUBMISSIONS');
      g.reviewer.pending.delete(jobId);
    });
    const ids = losses.map((l) => l.submissionId);
    expect(data(await cancel(g, w.tokens.ceo, jobId, { acknowledgedLosses: [...ids, junk] })).status).toBe('cancelled');
    const [entry] = await auditEntries(h, w.companyId, { type: 'job_cancelled', sourceObjectId: jobId });
    const written = JSON.stringify([entry!.new_value, entry!.metadata]);
    expect([...ids, junk].filter((id) => written.includes(id))).toEqual(ids);
    // The total counts the losses acknowledged, not what was sent.
    expect(entry!.new_value).toMatchObject({ acknowledgedTotal: ids.length });
    expect(g.reviewer.asked.filter((a) => a.jobId === jobId).map((a) => a.method)).toEqual(expect.arrayContaining(['countForJob', 'lossesForJob', 'unacknowledgedSeriousIssues']));
  });

  it.each(['draft', 'scheduled'] as const)('G3-119: a PM does not cancel a %s job with losses; with none they do', async (status) => {
    const { h, g, w, jobId } = await make(status);
    const found = loss();
    g.reviewer.losses.set(jobId, [found]);
    await unchanged(h, [w.companyId], async () => {
      for (const acknowledgedLosses of [[found.submissionId], []]) refused(await cancel(g, w.tokens.pm1, jobId, { acknowledgedLosses }), 'FORBIDDEN');
      g.reviewer.pending.set(jobId, { timesheet: 0, report: 1, expense: 0 });
      refused(await cancel(g, w.tokens.pm1, jobId), 'PENDING_SUBMISSIONS');
      g.reviewer.pending.delete(jobId);
    });
    expect(data(await cancel(g, w.tokens.ceo, jobId, { acknowledgedLosses: [found.submissionId] })).status).toBe('cancelled');
    const clean = await make(status);
    expect(data(await cancel(clean.g, clean.w.tokens.pm1, clean.jobId)).status).toBe('cancelled');
  });

});
