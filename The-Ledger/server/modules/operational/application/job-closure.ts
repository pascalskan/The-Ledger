import { NotFoundError, type UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { ClosureNotes, planClosure, type UnfinishedItem, type UnfinishedKind } from "../domain/job";
import type { Scope } from "../domain/access-policy";
import type { JobId } from "../domain/job-ids";
import type { ShiftRepository } from "../domain/shift-repositories";
import type { JobRepository } from "../domain/job-repositories";
import { appendAcknowledgedEntry } from "./acknowledged-entry";
import { actorWith, CEO_ONLY, type Actor } from "./context";
import { parseUnfinishedItems } from "./inputs";
import { entityOf } from "./job-common";
import { knownJobId } from "./known-ids";
import { shiftInProgress } from "./open-shifts";
import type { JobClosure } from "./ports";

// UC3-28, behind `operational.jobClosure` (§5.4). `lockForClosure`, `close` and `recordBlocked` each take
// the job's lock and check the state themselves. `unfinishedForJob` does neither: its list holds only
// after `lockForClosure`. Nothing is kept between calls.

/**
 * The ids of one kind that a job has unfinished. A function and not a repository, so that the rate
 * repository stays where §4.4 lets it go.
 */
export type UnfinishedSource = readonly [
  UnfinishedKind,
  (uow: UnitOfWork, scope: Scope, jobId: JobId) => Promise<readonly string[]>,
];

export function createJobClosure(
  jobs: JobRepository<UnitOfWork>,
  shifts: ShiftRepository<UnitOfWork>,
  /** In the order of `UNFINISHED_KINDS`, which is the order of the list. */
  sources: readonly UnfinishedSource[],
): JobClosure {
  /** For a read: the job, which must be there, under no lock. */
  async function readable(uow: UnitOfWork, id: string) {
    const actor: Actor = actorWith(uow.context, CEO_ONLY);
    const jobId = knownJobId(id);
    if (jobId === null || (await jobs.findJob(uow, actor.scope, jobId)) === null) throw new NotFoundError();
    return { actor, jobId };
  }

  /** The job under its lock, if it may be closed now. */
  async function closable(uow: UnitOfWork, id: string) {
    const actor: Actor = actorWith(uow.context, CEO_ONLY);
    const jobId = knownJobId(id);
    if (jobId === null || !(await jobs.lockJob(uow, jobId, "no_key_update"))) throw new NotFoundError();
    const job = await jobs.findJob(uow, actor.scope, jobId);
    if (job === null) throw new NotFoundError();
    planClosure(actor.role, job.status, await shiftInProgress(shifts, uow, actor.scope, jobId));
    return { actor, job };
  }

  return Object.freeze({
    async lockForClosure(uow: UnitOfWork, id: string) {
      const { actor, job } = await closable(uow, id);
      const [context] = await jobs.readJobContexts(uow, actor.scope, [job.jobId]);
      return context!;
    },

    async unfinishedForJob(uow: UnitOfWork, id: string) {
      const { actor, jobId } = await readable(uow, id);
      const unfinished: UnfinishedItem[] = [];
      // One after another: one unit, one connection.
      for (const [kind, list] of sources) {
        for (const itemId of await list(uow, actor.scope, jobId)) unfinished.push({ kind, id: itemId });
      }
      return unfinished;
    },

    async shiftsInProgress(uow: UnitOfWork, id: string) {
      const { actor, jobId } = await readable(uow, id);
      return shifts.listShiftsInProgress(uow, actor.scope, jobId);
    },

    async close(uow: UnitOfWork, id: string, notes: string | null, acknowledged: readonly UnfinishedItem[]) {
      const closingNotes = notes === null ? null : new ClosureNotes(notes);
      // These go into the history for good.
      const items = parseUnfinishedItems(acknowledged);
      const { actor, job } = await closable(uow, id);
      await jobs.closeJob(uow, actor.scope, job.jobId, actor.userId, closingNotes);
      const after = (await jobs.findJob(uow, actor.scope, job.jobId))!;
      const about = entityOf(job);
      // Recorded and not checked: the Review Centre compares them with what there is, under this lock.
      await appendAcknowledgedEntry(
        uow,
        job,
        {
          entryType: AUDIT_TYPES.jobClosed,
          previousValue: { status: job.status },
          newValue: { status: after.status },
        },
        items,
      );
      await uow.events.record({
        eventType: EVENT_TYPES.jobClosed,
        sourceObjectType: about.sourceObjectType,
        sourceObjectId: job.jobId,
        jobId: job.jobId,
        payload: {
          jobId: job.jobId,
          siteId: job.siteId,
          clientId: job.clientId,
          closedAt: after.closedAt!.toISOString(),
        },
      });
    },

    async recordBlocked(uow: UnitOfWork, id: string, { timesheet, report, expense }) {
      const { job } = await closable(uow, id);
      await uow.audit.append({
        ...entityOf(job),
        entryType: AUDIT_TYPES.jobClosureBlocked,
        newValue: { timesheet, report, expense },
      });
    },
  } satisfies JobClosure);
}
