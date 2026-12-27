import { NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { parseAssignmentId } from "../domain/assignment";
import { JOB_AUDIT_TYPES } from "../domain/catalogue";
import { parseJobId } from "../domain/job-ids";
import { Rate, RATE_CURRENCY } from "../domain/rate";
import type { RateRepository } from "../domain/rate-repository";
import { latestSpecialRate, planSpecialRate } from "../domain/special-rate";
import type { AssignmentView, AssignmentViews } from "./assignment-view";
import { actorWith, CEO_ONLY, command, type OperationalDependencies } from "./context";
import { fieldsOf } from "./inputs";
import { entityOf, lockedJob } from "./job-common";
import { specialRateBody } from "./job-inputs";

// UC3-27: the special rate of a job and a worker, the CEO's alone (D-26).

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
        await deps.workers.lockWorkerProfile(uow, workerId, "no_key_update");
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
          await rates.insertSpecialRate(uow, { jobId, workerId, rate: requested, setBy: actor.userId });
          const before = latest?.rate ?? null;
          await uow.audit.append({
            ...entityOf(job),
            entryType: JOB_AUDIT_TYPES.jobAssignmentRateChanged,
            // Never the base rate: with no special rate, there was none (§8.2).
            previousValue: { rate: before?.value ?? null, currency: before === null ? null : latest!.currency },
            newValue: {
              workerId,
              rate: requested?.value ?? null,
              currency: requested === null ? null : RATE_CURRENCY,
            },
            metadata: { assignmentId },
          });
        }
        return (await views(uow, actor, jobId, [locked]))[0]!;
      });
    },
  });
}

export type AssignmentRateUseCases = ReturnType<typeof createAssignmentRateUseCases>;
