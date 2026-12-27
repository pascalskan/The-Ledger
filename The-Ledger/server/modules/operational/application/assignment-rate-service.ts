import { NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { parseAssignmentId } from "../domain/assignment";
import { AUDIT_TYPES } from "../domain/catalogue";
import type { UserId } from "../domain/ids";
import { parseJobId } from "../domain/job-ids";
import { Rate, RATE_CURRENCY } from "../domain/rate";
import type { RateRepository } from "../domain/rate-repository";
import { latestSpecialRate, planSpecialRate, type SpecialRate } from "../domain/special-rate";
import type { AssignmentView, AssignmentViews } from "./assignment-view";
import { actorWith, CEO_ONLY, command, type OperationalDependencies } from "./context";
import { fieldsOf } from "./inputs";
import { entityOf, lockedJob, type JobRefs } from "./job-common";
import { specialRateBody } from "./job-inputs";

// UC3-27: the special rate of a job and a worker, the CEO's alone (D-26).

/**
 * Adds a special rate row, or a removal, and records it, under the job's and the worker's locks: the
 * CEO's own change, or the approval of a request (§4.13). The new row's id.
 */
export async function writeSpecialRate(
  rates: RateRepository<UnitOfWork>,
  uow: UnitOfWork,
  change: {
    job: JobRefs;
    assignmentId: string;
    workerId: UserId;
    latest: SpecialRate | null;
    rate: Rate | null;
    setBy: UserId;
    requestId?: string;
  },
): Promise<string> {
  const { job, assignmentId, workerId, latest, rate, setBy, requestId } = change;
  const jobRateId = await rates.insertSpecialRate(uow, { jobId: job.jobId, workerId, rate, setBy });
  const before = latest?.rate ?? null;
  await uow.audit.append({
    ...entityOf(job),
    entryType: AUDIT_TYPES.jobAssignmentRateChanged,
    // Never the base rate: with no special rate, there was none (§8.2).
    previousValue: { rate: before?.value ?? null, currency: before === null ? null : latest!.currency },
    newValue: { workerId, rate: rate?.value ?? null, currency: rate === null ? null : RATE_CURRENCY },
    metadata: { assignmentId, ...(requestId === undefined ? {} : { rateRequestId: requestId }) },
  });
  return jobRateId;
}

export function createAssignmentRateUseCases(
  deps: OperationalDependencies,
  rates: RateRepository<UnitOfWork>,
  views: AssignmentViews,
) {
  return Object.freeze({
    async setSpecialRate(
      context: ExecutionContext,
      id: unknown,
      child: unknown,
      input: unknown,
    ): Promise<AssignmentView> {
      const actor = actorWith(context, CEO_ONLY);
      const jobId = parseJobId(id);
      const assignmentId = parseAssignmentId(child);
      const { rate: raw } = fieldsOf(specialRateBody, input);
      const requested = raw === null ? null : new Rate(raw);
      return command(deps, context, CEO_ONLY, async (uow) => {
        const job = await lockedJob(deps, uow, actor, jobId, "share");
        const assignment = await deps.assignments.findAssignment(uow, actor.scope, assignmentId);
        if (assignment === null || assignment.jobId !== jobId) throw new NotFoundError();
        const { workerId } = assignment;
        if (!(await deps.workers.lockWorkerProfile(uow, workerId, "no_key_update"))) throw new NotFoundError();
        // Read again, in a statement after the worker's lock.
        const locked = (await deps.assignments.findAssignment(uow, actor.scope, assignmentId))!;
        const latest = latestSpecialRate(await rates.listSpecialRates(uow, jobId, [workerId]));
        const { changed } = planSpecialRate(actor.role, job.status, {
          ownPay: workerId === actor.userId,
          assignmentIsCurrent: locked.removedAt === null,
          latest,
          requested,
        });
        if (changed) {
          await writeSpecialRate(rates, uow, {
            job,
            assignmentId,
            workerId,
            latest,
            rate: requested,
            setBy: actor.userId,
          });
        }
        return (await views(uow, actor, jobId, [locked]))[0]!;
      });
    },
  });
}

export type AssignmentRateUseCases = ReturnType<typeof createAssignmentRateUseCases>;
