import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { UnitOfWork } from "../../../platform";
import { HELD_JOB_STATUSES, type Scope } from "../domain/access-policy";
import { jobAssignments, jobs } from "./schema";
import { sameCompany } from "./scoped";

// A scope as a condition on jobs, assignments and requests, beside `tenantWhere` and never instead of
// it. What each role reaches is `domain/access-policy.ts`'s; this only writes it as SQL.

/**
 * Whether the job of the outer row, `jobs`, is held now by this worker. `OFFSET 0` keeps it a probe of
 * `(company_id, job_id, worker_id)` for each job looked at: as a join, the planner reads every current
 * assignment of the worker, which closed jobs keep for good.
 */
export const heldBy = (workerId: string): SQL =>
  sql`EXISTS (SELECT 1 FROM ${jobAssignments}
       WHERE ${and(
         eq(jobAssignments.companyId, jobs.companyId),
         eq(jobAssignments.jobId, jobs.jobId),
         eq(jobAssignments.workerId, workerId),
         isNull(jobAssignments.removedAt),
       )} OFFSET 0)`;

export function jobsIn(uow: UnitOfWork, scope: Scope): SQL | undefined {
  sameCompany(uow, scope);
  if (scope.jobs === "all") return undefined;
  if (scope.jobs !== "held" || scope.userId === null) return sql`false`;
  return and(inArray(jobs.status, [...HELD_JOB_STATUSES]), heldBy(scope.userId));
}

/**
 * On `job_assignments`. A worker's are their own current ones on jobs they see: no crew. The query
 * must have `jobs` joined when the actor may be a worker.
 */
export function assignmentsIn(uow: UnitOfWork, scope: Scope): SQL | undefined {
  sameCompany(uow, scope);
  if (scope.assignments === "all") return undefined;
  if (scope.assignments !== "own" || scope.userId === null) return sql`false`;
  return and(
    eq(jobAssignments.workerId, scope.userId),
    isNull(jobAssignments.removedAt),
    inArray(jobs.status, [...HELD_JOB_STATUSES]),
  );
}

export function requestsIn(uow: UnitOfWork, scope: Scope, requestedBy: AnyPgColumn): SQL | undefined {
  sameCompany(uow, scope);
  if (scope.requests === "all") return undefined;
  return scope.requests === "own" && scope.userId !== null ? eq(requestedBy, scope.userId) : sql`false`;
}
