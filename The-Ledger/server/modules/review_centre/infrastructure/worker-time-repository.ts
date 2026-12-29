import { and, asc, eq, inArray, ne, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { WorkerTimeRepository } from "../domain/repositories";
import { submissions, timesheetSubmissions } from "./schema";

// One worker's time (§4.7): the lock that makes two approvals of overlapping hours take turns, and
// the two reads that ask what an approval, and later Phase 5, has to know of them.

/**
 * Each starts before the other ends, or both are identical. The one copy of the rule in SQL. The two
 * plain bounds say nothing more, and let an index on the times bound its scan.
 */
export const intersects = (
  started: SQLWrapper,
  ended: SQLWrapper,
  from: Date | SQLWrapper,
  to: Date | SQLWrapper,
): SQL<boolean> => {
  const [since, until] = [from, to].map((bound) => (bound instanceof Date ? bound.toISOString() : bound));
  return sql<boolean>`(${ended} >= ${since} AND ${started} <= ${until}
    AND ((${started} < ${until} AND ${ended} > ${since}) OR (${started} = ${since} AND ${ended} = ${until})))`;
};

const ofCompany = (uow: UnitOfWork) => eq(timesheetSubmissions.companyId, uow.context.companyId);

/** How a header and its hours are joined. */
export const headerOfFacts = and(
  eq(submissions.companyId, timesheetSubmissions.companyId),
  eq(submissions.submissionId, timesheetSubmissions.submissionId),
);

export const workerTimeRepository: WorkerTimeRepository<UnitOfWork> = {
  async lockWorkerTime(uow, workerId) {
    const key = `review.worker_time:${uow.context.companyId}:${workerId}`.toLowerCase();
    await uow.tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  },

  async findApprovedOverlaps(uow, submissionId) {
    const [own] = await uow.tx
      .select({
        workerId: timesheetSubmissions.workerId,
        startedAt: timesheetSubmissions.startedAt,
        endedAt: timesheetSubmissions.endedAt,
      })
      .from(timesheetSubmissions)
      .where(and(ofCompany(uow), eq(timesheetSubmissions.submissionId, submissionId)));
    // Fails closed: an empty answer only ever means that nothing overlaps.
    if (own === undefined) throw new Error("No such timesheet");
    return uow.tx
      .select({
        submissionId: timesheetSubmissions.submissionId,
        jobId: submissions.jobId,
        startedAt: timesheetSubmissions.startedAt,
        endedAt: timesheetSubmissions.endedAt,
      })
      .from(timesheetSubmissions)
      .innerJoin(submissions, headerOfFacts)
      .where(
        and(
          ofCompany(uow),
          eq(timesheetSubmissions.workerId, own.workerId),
          ne(timesheetSubmissions.submissionId, submissionId),
          eq(submissions.status, "approved"),
          intersects(timesheetSubmissions.startedAt, timesheetSubmissions.endedAt, own.startedAt, own.endedAt),
        ),
      )
      .orderBy(asc(timesheetSubmissions.startedAt), asc(timesheetSubmissions.submissionId));
  },

  async findEnteredByActor(uow, actorId, submissionIds) {
    const ids = [...new Set(submissionIds.map((id) => id.toLowerCase()))];
    if (ids.length === 0) return [];
    const found = await uow.tx
      .select({
        submissionId: timesheetSubmissions.submissionId,
        // A shift of one's own that one clocked was not entered by hand.
        entered: sql<boolean>`coalesce((${timesheetSubmissions.recordedBy} = ${actorId}
          AND ${timesheetSubmissions.recordedBy} <> ${timesheetSubmissions.workerId})
          OR ${timesheetSubmissions.pmClosedBy} = ${actorId}, false)`,
      })
      .from(timesheetSubmissions)
      .where(and(ofCompany(uow), inArray(timesheetSubmissions.submissionId, ids)));
    if (found.length !== ids.length) throw new Error("No such timesheet");
    return found.filter((row) => row.entered).map((row) => row.submissionId);
  },
};
