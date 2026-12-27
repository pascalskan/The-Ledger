import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import { SCHEDULE_STATUSES } from "../domain/schedule";
import { jobAssignments, jobs } from "./schema";
import { accountsIn } from "./scoped";

// A scope as a condition on jobs, assignments and requests (§4.3), beside `tenantWhere` and never
// instead of it. A CEO and every PM see every job (D-25), as they see the accounts; a worker sees
// the `scheduled`, `active` and `pending_closure` jobs they hold a current assignment on.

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
  // Also the check that the scope is of the unit's company.
  const accounts = accountsIn(uow, scope);
  if (scope.role !== "worker" || scope.userId === null) return accounts;
  return and(inArray(jobs.status, [...SCHEDULE_STATUSES]), heldBy(scope.userId));
}

/**
 * On `job_assignments`. A worker's are their own current ones on jobs they see: no crew. The query
 * must have `jobs` joined when the actor may be a worker.
 */
export function assignmentsIn(uow: UnitOfWork, scope: Scope): SQL | undefined {
  const accounts = accountsIn(uow, scope);
  if (scope.role !== "worker" || scope.userId === null) return accounts;
  return and(
    eq(jobAssignments.workerId, scope.userId),
    isNull(jobAssignments.removedAt),
    inArray(jobs.status, [...SCHEDULE_STATUSES]),
  );
}

/** A request is seen by CEOs and by the PM who made it (§4.3); by nobody else. */
export function requestsIn(uow: UnitOfWork, scope: Scope, requestedBy: AnyPgColumn): SQL | undefined {
  accountsIn(uow, scope);
  if (scope.role === "ceo") return undefined;
  return scope.role === "pm" && scope.userId !== null ? eq(requestedBy, scope.userId) : sql`false`;
}
