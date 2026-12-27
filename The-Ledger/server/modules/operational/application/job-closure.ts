import { NotFoundError, type UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { ClosureNotes, planClosure } from "../domain/job";
import { parseJobId, type JobId } from "../domain/job-ids";
import type { ShiftRepository } from "../domain/shift-repositories";
import type { JobRepository } from "../domain/job-repositories";
import { actorWith, CEO_ONLY, type Actor } from "./context";
import { parseLossIds } from "./inputs";
import { entityOf } from "./job-common";
import { shiftInProgress } from "./open-shifts";
import type { JobClosure } from "./ports";

// UC3-28, behind `operational.jobClosure` (§5.4). Each method takes the job's lock and checks the
// state itself, so none depends on having been preceded, and nothing is kept between calls.

export function createJobClosure(jobs: JobRepository<UnitOfWork>, shifts: ShiftRepository<UnitOfWork>): JobClosure {
  /** The job under its lock, if it may be closed now. */
  async function closable(uow: UnitOfWork, id: string) {
    const actor: Actor = actorWith(uow.context, CEO_ONLY);
    const jobId = knownJobId(id);
    if (!(await jobs.lockJob(uow, jobId, "no_key_update"))) throw new NotFoundError();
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

    async close(uow: UnitOfWork, id: string, notes: string | null, acknowledgedLosses: readonly string[]) {
      const closingNotes = notes === null ? null : new ClosureNotes(notes);
      // These go into the history for good.
      const losses = parseLossIds(acknowledgedLosses);
      const { actor, job } = await closable(uow, id);
      await jobs.closeJob(uow, actor.scope, job.jobId, actor.userId, closingNotes);
      const after = (await jobs.findJob(uow, actor.scope, job.jobId))!;
      const about = entityOf(job);
      // Recorded and not checked: the Review Centre checks the losses under this lock.
      await uow.audit.append({
        ...about,
        entryType: AUDIT_TYPES.jobClosed,
        previousValue: { status: job.status },
        newValue: { status: after.status, acknowledgedLosses: losses },
      });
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

/** An id that is no UUID names no job. */
function knownJobId(raw: string): JobId {
  try {
    return parseJobId(raw);
  } catch {
    throw new NotFoundError();
  }
}
