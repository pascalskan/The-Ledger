import { and, eq, exists, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import { SCHEDULE_STATUSES } from "../domain/schedule";
import { jobAssignments, jobs } from "./schema";
import { accountsIn } from "./scoped";

// A scope as a condition on jobs, assignments and requests (§4.3), beside `tenantWhere` and never
// instead of it. A CEO and every PM see every job (D-25), as they see the accounts; a worker sees
// the `scheduled`, `active` and `pending_closure` jobs they hold a current assignment on.

/** Whether the job of the outer row, `jobs`, is held now by this worker. */
export const heldBy = (uow: UnitOfWork, workerId: string): SQL =>
  exists(
    uow.tx
      .select({ one: sql`1` })
      .from(jobAssignments)
      .where(
        and(
          eq(jobAssignments.companyId, jobs.companyId),
          eq(jobAssignments.jobId, jobs.jobId),
          eq(jobAssignments.workerId, workerId),
          isNull(jobAssignments.removedAt),
        ),
      ),
  );

export function jobsIn(uow: UnitOfWork, scope: Scope): SQL | undefined {
  // Also the check that the scope is of the unit's company.
  const accounts = accountsIn(uow, scope);
  if (scope.role !== "worker" || scope.userId === null) return accounts;
  return and(inArray(jobs.status, [...SCHEDULE_STATUSES]), heldBy(uow, scope.userId));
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
