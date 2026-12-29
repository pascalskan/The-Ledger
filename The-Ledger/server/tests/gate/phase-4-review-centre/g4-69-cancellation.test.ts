/**
 * G4-69, 70 and 125: cancelling a job against the real submission store, and who requires the closure port. Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.9 and Phase 3 UC3-23 and 6.4. Job M4a.
 *
 * Red under: a pending item cancelled over, a loss unnamed or missed, or a PM cancelling a job with losses (69, 125);
 * the closure port required by another module or not provided by Operational (70).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { modules as registered } from '../../../modules/registry.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import {
  cancel, jobAudit, readyJob, refusedWith, reportOn, statusOf, untouched, world, type World,
} from '../../support/phase4/closure.ts';
import { jobIn, sent } from '../../support/phase4/intake.ts';
import { reject, reviewBench, sentExpense, timesheet, withdraw, type Bench } from '../../support/phase4/review.ts';

let h: Harness;
let app: Bench;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  app = await reviewBench(h);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const cancelled = (res: { status: number; body: any }) => expect([res.status, res.body.data?.status]).toEqual([200, 'cancelled']);
const namesOf = (losses: ReadonlyArray<{ submissionId: string }>) => losses.map((l) => l.submissionId).sort();

describe('G4-69 cancelling over submissions', () => {
  it.each(['scheduled', 'active'] as const)('G4-69: a %s job with a pending expense is PENDING_SUBMISSIONS', async (status) => {
    const w = await world(h);
    const job = await jobIn(h, w.s, status, [w.s.worker1.userId]);
    await sentExpense(app, w.w1, job.jobId);
    await untouched(h, w, job.jobId, async () => refusedWith(await cancel(app, w.c, job.jobId), 'PENDING_SUBMISSIONS'));
  });

  /** A rejected and a withdrawn expense, and with `shifts` a withdrawn timesheet and report with no live row. */
  async function losing(w: World, jobId: string, assignmentId: string, shifts: boolean) {
    const gone = await sentExpense(app, w.w1, jobId);
    sent(await reject(app, w.c, 'expenses', gone), 200);
    const back = await sentExpense(app, w.w1, jobId);
    sent(await withdraw(app, w.w1, back), 200);
    const losses = [{ submissionId: gone, type: 'expense' }, { submissionId: back, type: 'expense' }];
    if (shifts) {
      const sheet = (await timesheet(h, w.s, { jobId, assignmentId })).id;
      const written = await reportOn(h, app, w, { jobId, assignmentId });
      for (const id of [sheet, written]) sent(await withdraw(app, w.w1, id), 200);
      losses.push({ submissionId: sheet, type: 'timesheet' }, { submissionId: written, type: 'report' });
    }
    return losses;
  }

  it('G4-69: every loss is named to the CEO, who cancels by naming all; a PM is 403 on such a job, named or not', async () => {
    const w = await world(h);
    let losses: Array<{ submissionId: string; type: string }> = [];
    const job = await readyJob(h, w, async (on) => {
      losses = await losing(w, on.jobId, on.assignmentId, true);
    }, 'active');
    const all = namesOf(losses);
    await untouched(h, w, job.jobId, async () => {
      for (const acknowledgedLosses of [[], all.slice(1)]) {
        const details = refusedWith(await cancel(app, w.c, job.jobId, { acknowledgedLosses }), 'UNRESOLVED_LOSSES');
        expect(namesOf(details.losses)).toEqual(all);
        expect(details.losses).toEqual(expect.arrayContaining(losses));
      }
      for (const acknowledgedLosses of [[], all]) refusedWith(await cancel(app, w.p1, job.jobId, { acknowledgedLosses }), 'FORBIDDEN');
    });
    cancelled(await cancel(app, w.c, job.jobId, { acknowledgedLosses: all }));
    const [entry] = await jobAudit(h, job.jobId, 'job_cancelled');
    for (const id of all) expect(JSON.stringify(entry!.new_value)).toContain(id);
  });

  it('G4-69: on a scheduled job with losses the PM is 403, named or not, and the CEO cancels it', async () => {
    const w = await world(h);
    let losses: Array<{ submissionId: string; type: string }> = [];
    const job = await jobIn(h, w.s, 'scheduled', [w.s.worker1.userId]);
    losses = await losing(w, job.jobId, job.assignments[0]!, false);
    const all = namesOf(losses);
    await untouched(h, w, job.jobId, async () => {
      for (const acknowledgedLosses of [[], all]) refusedWith(await cancel(app, w.p1, job.jobId, { acknowledgedLosses }), 'FORBIDDEN');
    });
    cancelled(await cancel(app, w.c, job.jobId, { acknowledgedLosses: all }));
  });
});

describe('G4-125 the only loss is a rejected report', () => {
  it('G4-125: without its id the cancel is UNRESOLVED_LOSSES naming it; with it the job is cancelled and `job_cancelled` holds it', async () => {
    const w = await world(h);
    let id = '';
    const job = await readyJob(h, w, async (on) => {
      id = await reportOn(h, app, w, on);
      sent(await reject(app, w.p1, 'reports', id), 200);
    }, 'active');
    await untouched(h, w, job.jobId, async () => {
      expect(refusedWith(await cancel(app, w.c, job.jobId), 'UNRESOLVED_LOSSES').losses).toEqual([{ submissionId: id, type: 'report' }]);
    });
    cancelled(await cancel(app, w.c, job.jobId, { acknowledgedLosses: [id] }));
    expect(await statusOf(h, job.jobId)).toBe('cancelled');
    expect(JSON.stringify((await jobAudit(h, job.jobId, 'job_cancelled'))[0]!.new_value)).toContain(id);
  });
});

describe('G4-70 the closure port', () => {
  const names = (list: ReadonlyArray<{ name?: string; token?: { name: string } }> | undefined) => (list ?? []).map((t) => t.token?.name ?? t.name);

  it('G4-70: in the registered modules only Operational provides `operational.jobClosure` and only the Review Centre requires it', () => {
    const of = (pick: (m: (typeof registered)[number]) => unknown[]) =>
      registered.filter((m) => names(pick(m) as never).includes('operational.jobClosure')).map((m) => m.name);
    expect(of((m) => [...(m.providesPorts ?? [])])).toEqual(['operational']);
    expect(of((m) => [...(m.requiresPorts ?? [])])).toEqual(['review_centre']);
    expect(of((m) => [...(m.optionalPorts ?? [])])).toEqual([]);
  });
});
