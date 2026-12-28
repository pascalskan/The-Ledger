import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { z } from "zod";
import {
  isAssignableWorker,
  parseAssignmentId,
  parseGraceDays,
  planAssignment,
  planRemoval,
  type AssignmentId,
} from "../domain/assignment";
import type { AssignmentPosition } from "../domain/assignment-repositories";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { parseUserId } from "../domain/ids";
import { parseJobId, type JobId } from "../domain/job-ids";
import type { AssignmentView, AssignmentViews } from "./assignment-view";
import { overriddenClashes, recordOverride } from "./clashes";
import { actorWith, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import { fieldsOf, pageQuery } from "./inputs";
import { datesOf, entityOf, lockedJob, namedPairs, readJob } from "./job-common";
import { assignBody, removeBody } from "./job-inputs";
import { shiftInProgress } from "./open-shifts";

// UC3-25 and 26, Q3-11: who is on a job. No rate is read or written here: the views do that, for a
// CEO only (§4.4).

/** The assignment of this job, or `404` for one that is unknown or another job's. */
async function assignmentOf(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  jobId: JobId,
  assignmentId: AssignmentId,
) {
  const assignment = await deps.assignments.findAssignment(uow, actor.scope, assignmentId);
  if (assignment === null || assignment.jobId !== jobId) throw new NotFoundError();
  return assignment;
}

const assignmentCursor = z
  .strictObject({ workerId: z.string(), assignmentId: z.string() })
  .transform(({ workerId, assignmentId }): AssignmentPosition => ({
    workerId: parseUserId("cursor", workerId),
    assignmentId: parseAssignmentId(assignmentId),
  }));

export function createAssignmentUseCases(deps: OperationalDependencies, views: AssignmentViews) {
  const viewOf = async (
    uow: UnitOfWork,
    actor: Actor,
    jobId: JobId,
    assignmentId: AssignmentId,
  ): Promise<AssignmentView> => {
    const assignment = await assignmentOf(deps, uow, actor, jobId, assignmentId);
    return (await views(uow, actor, jobId, [assignment]))[0]!;
  };

  return Object.freeze({
    async assignWorker(
      context: ExecutionContext,
      id: unknown,
      input: unknown,
    ): Promise<{ readonly assignment: AssignmentView; readonly created: boolean }> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const fields = fieldsOf(assignBody, input);
      const workerId = parseUserId("workerId", fields.workerId);
      const named = namedPairs(fields.overrideConflicts);
      return command(deps, context, MANAGERS, async (uow) => {
        const job = await lockedJob(deps, uow, actor, jobId);
        const profiled = await deps.workers.lockWorkerProfile(uow, workerId, "no_key_update");
        const current = await deps.assignments.findCurrentAssignment(uow, actor.scope, jobId, workerId);
        if (current !== null) {
          return { assignment: await viewOf(uow, actor, jobId, current.assignmentId), created: false };
        }
        const user = await deps.users.getUserContext(uow, workerId);
        if (user === null) throw new NotFoundError();
        // A profile that was not there to lock counts as none, though it may be readable by now.
        const profile = profiled ? await deps.workers.findWorkerProfile(uow, actor.scope, workerId) : null;
        planAssignment(actor.role, job.status, {
          alreadyAssigned: false,
          assignable: isAssignableWorker({ hasWorkerProfile: profile !== null, role: user.role, status: user.status }),
        });
        const clashes = await overriddenClashes(
          deps,
          uow,
          actor.scope,
          { jobId, dates: datesOf(job) },
          [workerId],
          named,
        );
        const assignmentId = await deps.assignments.insertAssignment(uow, {
          jobId,
          workerId,
          assignedBy: actor.userId,
        });
        const about = entityOf(job);
        await uow.audit.append({
          ...about,
          entryType: AUDIT_TYPES.jobWorkerAssigned,
          newValue: { assignmentId, workerId },
        });
        await uow.events.record({
          eventType: EVENT_TYPES.workerAssignedToJob,
          sourceObjectType: about.sourceObjectType,
          sourceObjectId: jobId,
          jobId,
          payload: { jobId, assignmentId, workerId },
        });
        await recordOverride(uow, job, clashes);
        return { assignment: await viewOf(uow, actor, jobId, assignmentId), created: true };
      });
    },

    async removeWorker(context: ExecutionContext, id: unknown, child: unknown, input?: unknown): Promise<AssignmentView> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const assignmentId = parseAssignmentId(child);
      // Judged on a repeat too, which then ignores it: the period is never changed.
      const graceDays = parseGraceDays(fieldsOf(removeBody, input === undefined ? {} : input).graceDays);
      return command(deps, context, MANAGERS, async (uow) => {
        const job = await lockedJob(deps, uow, actor, jobId);
        // Read without a lock for the worker, whose profile is locked before the assignment (§4.10).
        const { workerId } = await assignmentOf(deps, uow, actor, jobId, assignmentId);
        if (!(await deps.workers.lockWorkerProfile(uow, workerId, "no_key_update"))) throw new NotFoundError();
        if (!(await deps.assignments.lockAssignment(uow, assignmentId))) throw new NotFoundError();
        const assignment = await assignmentOf(deps, uow, actor, jobId, assignmentId);
        const crew = await deps.assignments.listCrews(uow, actor.scope, [jobId]);
        const { changed } = planRemoval(actor.role, job.status, {
          alreadyRemoved: assignment.removedAt !== null,
          shiftInProgress: await shiftInProgress(deps.shifts, uow, actor.scope, jobId, workerId),
          currentAssignments: crew.length,
        });
        if (!changed) return viewOf(uow, actor, jobId, assignmentId);
        const itemsUntil = await deps.assignments.removeAssignment(
          uow,
          actor.scope,
          assignmentId,
          actor.userId,
          graceDays,
        );
        const about = entityOf(job);
        await uow.audit.append({
          ...about,
          entryType: AUDIT_TYPES.jobWorkerRemoved,
          newValue: { assignmentId, workerId, itemsUntil: itemsUntil.toISOString() },
        });
        await uow.events.record({
          eventType: EVENT_TYPES.workerRemovedFromJob,
          sourceObjectType: about.sourceObjectType,
          sourceObjectId: jobId,
          jobId,
          payload: { jobId, assignmentId, workerId },
        });
        return viewOf(uow, actor, jobId, assignmentId);
      });
    },

    async listAssignments(
      context: ExecutionContext,
      id: unknown,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<AssignmentView>> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      fieldsOf(pageQuery, query);
      const { limit, cursor } = parsePageQuery(query);
      const after = cursor === undefined ? null : decodeCursor(cursor, assignmentCursor);
      return deps.run(context, async (uow) => {
        await readJob(deps, uow, actor.scope, jobId);
        const rows = await deps.assignments.listAssignments(uow, actor.scope, jobId, after, limit + 1);
        const page = buildPage(rows, limit, ({ workerId, assignmentId }) => ({ workerId, assignmentId }));
        return { data: await views(uow, actor, jobId, page.data), pagination: page.pagination };
      });
    },
  });
}

export type AssignmentUseCases = ReturnType<typeof createAssignmentUseCases>;
