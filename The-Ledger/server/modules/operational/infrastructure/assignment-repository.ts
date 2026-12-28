import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import { GRACE_JOB_STATUSES } from "../domain/access-policy";
import type { AssignmentId, AssignmentRecord } from "../domain/assignment";
import type { AssignmentRepository } from "../domain/assignment-repositories";
import { addDays, JOB_RANGE_MAX_DAYS, lastDay, type CalendarDate } from "../domain/calendar-date";
import { CONFLICT_STATUSES } from "../domain/conflicts";
import type { UserId } from "../domain/ids";
import { isOpenJob, JOB_STATUSES, type JobStatus } from "../domain/job";
import type { JobId } from "../domain/job-ids";
import { assignmentsIn } from "./job-scoped";
import { jobAssignments, jobs, sites } from "./schema";
import { anyOf, onlyRow, sameCompany } from "./scoped";

// T3-9. The insert is a SQL template because the grants are column by column.

const assignmentColumns = {
  assignmentId: jobAssignments.assignmentId,
  jobId: jobAssignments.jobId,
  workerId: jobAssignments.workerId,
  assignedBy: jobAssignments.assignedBy,
  assignedAt: jobAssignments.assignedAt,
  removedAt: jobAssignments.removedAt,
  removedBy: jobAssignments.removedBy,
  itemsUntil: jobAssignments.itemsUntil,
};

/** Every read joins the job: a worker's scope asks its status. */
const assignments = (uow: UnitOfWork) =>
  uow.tx
    .select(assignmentColumns)
    .from(jobAssignments)
    .innerJoin(jobs, and(eq(jobs.companyId, jobAssignments.companyId), eq(jobs.jobId, jobAssignments.jobId)));

function toAssignment(row: Awaited<ReturnType<typeof assignments>>[number]): AssignmentRecord {
  return {
    ...row,
    assignmentId: row.assignmentId as AssignmentId,
    jobId: row.jobId as JobId,
    workerId: row.workerId as UserId,
    assignedBy: row.assignedBy as UserId,
    removedBy: row.removedBy as UserId | null,
  };
}

const current: SQL = isNull(jobAssignments.removedAt);
const ofPair = (jobId: JobId, workerId: UserId): SQL | undefined =>
  and(eq(jobAssignments.jobId, jobId), eq(jobAssignments.workerId, workerId));

/**
 * The assignments of the outer row's job that match, to join after `jobs`. `OFFSET 0` keeps it a probe of
 * `(company_id, job_id, worker_id)` for each job: as a plain join, the planner starts from the workers'
 * current assignments, which closed jobs keep for good (§4.5).
 */
const ofEachJob = (...conditions: (SQL | undefined)[]): SQL =>
  sql`LATERAL (SELECT * FROM ${jobAssignments}
       WHERE ${and(eq(jobAssignments.companyId, jobs.companyId), eq(jobAssignments.jobId, jobs.jobId), ...conditions)}
       OFFSET 0) AS held`;

/** A column of `ofEachJob`'s rows. `mapWith` keeps the column's conversion, a timestamp to a `Date`. */
const held = <T>(column: AnyPgColumn) => sql`held.${sql.identifier(column.name)}`.mapWith(column) as SQL<T>;

export const assignmentRepository: AssignmentRepository<UnitOfWork> = {
  async insertAssignment(uow, assignment) {
    const row = tenantValues(jobAssignments, uow.context, {
      jobId: assignment.jobId,
      workerId: assignment.workerId,
      assignedBy: assignment.assignedBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${jobAssignments} (company_id, assignment_id, job_id, worker_id, assigned_by)
          VALUES (${row.companyId}, gen_random_uuid(), ${row.jobId}, ${row.workerId}, ${row.assignedBy})
          RETURNING assignment_id`,
    );
    return result.rows[0]!.assignment_id as AssignmentId;
  },

  async lockAssignment(uow, assignmentId) {
    const rows = await uow.tx
      .select({ assignmentId: jobAssignments.assignmentId })
      .from(jobAssignments)
      .where(tenantWhere(jobAssignments, uow.context, eq(jobAssignments.assignmentId, assignmentId)))
      .for("no key update");
    return rows.length === 1;
  },

  async findAssignment(uow, scope, assignmentId) {
    const [row] = await assignments(uow).where(
      tenantWhere(
        jobAssignments,
        uow.context,
        assignmentsIn(uow, scope),
        eq(jobAssignments.assignmentId, assignmentId),
      ),
    );
    return row === undefined ? null : toAssignment(row);
  },

  async findCurrentAssignment(uow, scope, jobId, workerId) {
    const [row] = await assignments(uow).where(
      tenantWhere(jobAssignments, uow.context, assignmentsIn(uow, scope), ofPair(jobId, workerId), current),
    );
    return row === undefined ? null : toAssignment(row);
  },

  async listAssignments(uow, scope, jobId, after, limit) {
    const rows = await assignments(uow)
      .where(
        tenantWhere(
          jobAssignments,
          uow.context,
          assignmentsIn(uow, scope),
          eq(jobAssignments.jobId, jobId),
          after === null
            ? undefined
            : sql`(${jobAssignments.workerId}, ${jobAssignments.assignmentId}) > (${after.workerId}::uuid, ${after.assignmentId}::uuid)`,
        ),
      )
      .orderBy(asc(jobAssignments.workerId), asc(jobAssignments.assignmentId))
      .limit(limit);
    return rows.map(toAssignment);
  },

  async listCrews(uow, scope, jobIds) {
    if (jobIds.length === 0) return [];
    const rows = await assignments(uow)
      .where(
        tenantWhere(
          jobAssignments,
          uow.context,
          assignmentsIn(uow, scope),
          anyOf(jobAssignments.jobId, jobIds),
          current,
        ),
      )
      .orderBy(asc(jobAssignments.jobId), asc(jobAssignments.workerId));
    return rows.map(toAssignment);
  },

  async listHoldings(uow, scope, workerIds, dates) {
    if (workerIds.length === 0) return [];
    // From the open jobs of the window (§4.5). The lateral rows go by the table's name, so that its
    // columns name them.
    const rows = await uow.tx
      .select({
        workerId: held<string>(jobAssignments.workerId),
        jobId: jobs.jobId,
        status: jobs.status,
        start: jobs.scheduledDate,
        end: jobs.scheduledEndDate,
        title: jobs.title,
        siteName: sites.name,
        assignedPmId: jobs.assignedPmId,
      })
      .from(jobs)
      .innerJoin(
        ofEachJob(assignmentsIn(uow, scope), anyOf(jobAssignments.workerId, workerIds), current),
        sql`true`,
      )
      .innerJoin(sites, and(eq(sites.companyId, jobs.companyId), eq(sites.siteId, jobs.siteId)))
      .where(
        tenantWhere(
          jobs,
          uow.context,
          inArray(jobs.status, [...CONFLICT_STATUSES]),
          // No job is longer than 1,096 days, which bounds the start from below.
          gte(jobs.scheduledDate, addDays(dates.start, -(JOB_RANGE_MAX_DAYS - 1))),
          lte(jobs.scheduledDate, lastDay(dates)),
          sql`coalesce(${jobs.scheduledEndDate}, ${jobs.scheduledDate}) >= ${dates.start}::date`,
        ),
      )
      .orderBy(asc(held(jobAssignments.workerId)), asc(jobs.scheduledDate), asc(jobs.jobId));
    return rows.map(({ start, end, ...row }) => ({
      ...row,
      workerId: row.workerId as UserId,
      jobId: row.jobId as JobId,
      status: row.status as JobStatus,
      assignedPmId: row.assignedPmId as UserId,
      dates: { start: start as CalendarDate, end: end as CalendarDate | null },
      removedAt: null,
    }));
  },

  async removeAssignment(uow, scope, assignmentId, removedBy, graceDays) {
    // An update cannot join: only a CEO or a PM removes, whose scope needs no job.
    if (scope.assignments !== "all") throw new Error("A worker removes no assignment");
    // One reading of the clock for both times, so that the period is exactly the days asked for.
    const rows = await uow.tx
        .update(jobAssignments)
        .set({
          removedAt: sql`removal.at`,
          removedBy,
          itemsUntil: sql`removal.at + make_interval(hours => ${24 * graceDays}::int)`,
          updatedAt: sql`removal.at`,
        })
        .from(sql`(SELECT clock_timestamp() AS at) AS removal`)
        .where(
          tenantWhere(
            jobAssignments,
            uow.context,
            assignmentsIn(uow, scope),
            eq(jobAssignments.assignmentId, assignmentId),
            current,
          ),
        )
        .returning({ itemsUntil: jobAssignments.itemsUntil });
    onlyRow(rows);
    return rows[0].itemsUntil!;
  },

  async listGraceJobs(uow, scope, after, limit) {
    sameCompany(uow, scope);
    if (scope.role !== "worker" || scope.userId === null) throw new Error("Grace jobs are a worker's own");
    const rows = await uow.tx
      .select({
        jobId: jobs.jobId,
        title: jobs.title,
        itemsUntil: jobAssignments.itemsUntil,
        position: sql<string>`to_char(${jobAssignments.itemsUntil} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(jobAssignments)
      .innerJoin(jobs, and(eq(jobs.companyId, jobAssignments.companyId), eq(jobs.jobId, jobAssignments.jobId)))
      .where(
        tenantWhere(
          jobAssignments,
          uow.context,
          eq(jobAssignments.workerId, scope.userId),
          isNotNull(jobAssignments.removedAt),
          sql`${jobAssignments.itemsUntil} > statement_timestamp()`,
          inArray(jobs.status, [...GRACE_JOB_STATUSES]),
          // Their latest removal of this job, and they are not on it again.
          sql`NOT EXISTS (SELECT 1 FROM ${jobAssignments} AS later
                WHERE later.company_id = ${jobAssignments.companyId} AND later.job_id = ${jobAssignments.jobId}
                  AND later.worker_id = ${jobAssignments.workerId}
                  AND (later.removed_at IS NULL OR later.removed_at > ${jobAssignments.removedAt}))`,
          after === null
            ? undefined
            : sql`(${jobAssignments.itemsUntil}, ${jobAssignments.jobId}) > (${after.itemsUntil}::timestamptz, ${after.jobId}::uuid)`,
        ),
      )
      .orderBy(asc(jobAssignments.itemsUntil), asc(jobAssignments.jobId))
      .limit(limit);
    return rows.map((row) => ({
      jobId: row.jobId as JobId,
      title: row.title,
      itemsUntil: row.itemsUntil!,
      position: { itemsUntil: row.position, jobId: row.jobId as JobId },
    }));
  },

  async listOpenAssignments(uow, scope, workerId, limit) {
    // From the open jobs, as `listHoldings`.
    const rows = await uow.tx
      .select({
        assignmentId: held<string>(jobAssignments.assignmentId),
        jobId: jobs.jobId,
        workerId: held<string>(jobAssignments.workerId),
        assignedBy: held<string>(jobAssignments.assignedBy),
        assignedAt: held<Date>(jobAssignments.assignedAt),
        removedAt: held<Date | null>(jobAssignments.removedAt),
        removedBy: held<string | null>(jobAssignments.removedBy),
        itemsUntil: held<Date | null>(jobAssignments.itemsUntil),
      })
      .from(jobs)
      .innerJoin(ofEachJob(assignmentsIn(uow, scope), eq(jobAssignments.workerId, workerId), current), sql`true`)
      .where(tenantWhere(jobs, uow.context, inArray(jobs.status, JOB_STATUSES.filter(isOpenJob))))
      .orderBy(asc(jobs.scheduledDate), asc(jobs.jobId))
      .limit(limit);
    return rows.map(toAssignment);
  },

  async wasEverAssigned(uow, scope, jobId, workerId) {
    const rows = await assignments(uow)
      .where(tenantWhere(jobAssignments, uow.context, assignmentsIn(uow, scope), ofPair(jobId, workerId)))
      .limit(1);
    return rows.length === 1;
  },

  async findLastRemoval(uow, scope, jobId, workerId) {
    // The current one, if any, sorts first and has no removal.
    const [row] = await assignments(uow)
      .where(tenantWhere(jobAssignments, uow.context, assignmentsIn(uow, scope), ofPair(jobId, workerId)))
      .orderBy(sql`${jobAssignments.removedAt} DESC NULLS FIRST`)
      .limit(1);
    if (row === undefined || row.removedAt === null) return null;
    return { removedAt: row.removedAt, itemsUntil: row.itemsUntil! };
  },
};
