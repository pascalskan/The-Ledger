import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { AssignmentId } from "../domain/assignment";
import type { HeldStatus } from "../domain/held-hours";
import type { ClientId, SiteId, UserId } from "../domain/ids";
import type { JobStatus } from "../domain/job";
import type { JobId } from "../domain/job-ids";
import type { ShiftId } from "../domain/shift";
import type { OwnShiftRecord, ShiftRecord, ShiftStatus } from "../domain/shift-records";
import { OPEN_SHIFT_IDS_MAX, type ShiftRepository } from "../domain/shift-repositories";
import { afterLatestLift } from "./lift-repository";
import { heldShifts, jobAssignments, jobs, shiftKeys, shifts } from "./schema";
import { anyOf, onlyRow, sameCompany, shiftsIn } from "./scoped";
import { asMicros, asText } from "./shift-columns";

// T3-10 and T3-16. Inserts are SQL templates because the grants are column by column.

const columns = {
  shiftId: shifts.shiftId,
  jobId: shifts.jobId,
  assignmentId: shifts.assignmentId,
  workerId: shifts.workerId,
  status: shifts.status,
  startedAt: shifts.startedAt,
  endedAt: shifts.endedAt,
  breakMinutes: shifts.breakMinutes,
  notes: shifts.notes,
  deviceId: shifts.deviceId,
  offlineQueued: shifts.offlineQueued,
  startReceivedAt: shifts.startReceivedAt,
  endReceivedAt: shifts.endReceivedAt,
  pmClosed: shifts.pmClosed,
  pmClosedBy: shifts.pmClosedBy,
  pmCloseReason: shifts.pmCloseReason,
  recordedBy: shifts.recordedBy,
  assignedAt: jobAssignments.assignedAt,
  position: asText(shifts.startedAt),
  startedAtMicros: asMicros(shifts.startedAt),
  endedAtMicros: asMicros(shifts.endedAt),
  endReceivedAtMicros: asMicros(shifts.endReceivedAt),
};

/** A shift with its assignment's start, which its views show. */
const records = (uow: UnitOfWork) =>
  uow.tx
    .select(columns)
    .from(shifts)
    .innerJoin(
      jobAssignments,
      and(
        eq(jobAssignments.companyId, shifts.companyId),
        eq(jobAssignments.assignmentId, shifts.assignmentId),
      ),
    );

const micros = (text: string | null): bigint | null => (text === null ? null : BigInt(text));

function toShift(row: Awaited<ReturnType<typeof records>>[number]): ShiftRecord {
  return {
    ...row,
    shiftId: row.shiftId as ShiftId,
    jobId: row.jobId as JobId,
    assignmentId: row.assignmentId as AssignmentId,
    workerId: row.workerId as UserId,
    status: row.status as ShiftStatus,
    pmClosedBy: row.pmClosedBy as UserId | null,
    recordedBy: row.recordedBy as UserId,
    startedAtMicros: BigInt(row.startedAtMicros!),
    endedAtMicros: micros(row.endedAtMicros),
    endReceivedAtMicros: micros(row.endReceivedAtMicros),
  };
}

const theShift = (uow: UnitOfWork, ...conditions: (SQL | undefined)[]) =>
  tenantWhere(shifts, uow.context, ...conditions);

// A literal, not a parameter: the planner uses the partial index of open shifts only for a condition it
// can prove.
const inProgress = sql`${shifts.status} = 'in_progress'`;

interface OwnRow extends Record<string, unknown> {
  shift_id: string;
  job_id: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  break_minutes: number;
  notes: string | null;
  pm_closed: boolean;
  offline_queued: boolean;
  start_received_at: string;
  late: string | null;
  decision_reason: string | null;
}

function toOwn(row: OwnRow): OwnShiftRecord {
  return {
    shiftId: row.shift_id as ShiftId,
    jobId: row.job_id as JobId,
    status: row.status as ShiftStatus,
    startedAt: new Date(row.started_at),
    endedAt: row.ended_at === null ? null : new Date(row.ended_at),
    breakMinutes: row.break_minutes,
    notes: row.notes,
    pmClosed: row.pm_closed,
    offlineQueued: row.offline_queued,
    startReceivedAt: new Date(row.start_received_at),
    held: row.late === null ? null : { status: row.late as HeldStatus, decisionReason: row.decision_reason },
    position: row.started_at,
  };
}

export const shiftRepository: ShiftRepository<UnitOfWork> = {
  async insertShiftKey(uow, shiftId) {
    const row = tenantValues(shiftKeys, uow.context, { shiftId });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${shiftKeys} (company_id, shift_id) VALUES (${row.companyId}, ${row.shiftId})
          ON CONFLICT DO NOTHING RETURNING shift_id`,
    );
    return result.rows.length === 1;
  },

  async isShiftKeyUsed(uow, shiftId) {
    const rows = await uow.tx
      .select({ shiftId: shiftKeys.shiftId })
      .from(shiftKeys)
      .where(tenantWhere(shiftKeys, uow.context, eq(shiftKeys.shiftId, shiftId)));
    return rows.length === 1;
  },

  async insertShift(uow, shift) {
    const row = tenantValues(shifts, uow.context, {
      shiftId: shift.shiftId,
      assignmentId: shift.assignmentId,
      jobId: shift.jobId,
      workerId: shift.workerId,
      status: shift.end === null ? "in_progress" : "ended",
      startedAt: shift.startedAt,
      endedAt: shift.end?.endedAt ?? null,
      breakMinutes: shift.end?.breakMinutes ?? 0,
      notes: shift.notes?.value ?? null,
      deviceId: shift.deviceId?.value ?? null,
      offlineQueued: shift.offlineQueued,
      pmClosed: shift.pmClose !== null,
      pmClosedBy: shift.pmClose?.by ?? null,
      pmCloseReason: shift.pmClose?.reason.value ?? null,
      recordedBy: shift.recordedBy,
    });
    const received = shift.end === null ? sql`NULL` : sql`clock_timestamp()`;
    // No ON CONFLICT: it would hide a second open shift.
    await uow.tx.execute(
      sql`INSERT INTO ${shifts}
            (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at, break_minutes,
             notes, device_id, offline_queued, end_received_at, pm_closed, pm_closed_by, pm_close_reason, recorded_by)
          VALUES (${row.companyId}, ${row.shiftId}, ${row.assignmentId}, ${row.jobId}, ${row.workerId},
                  ${row.status}, ${row.startedAt.toISOString()}, ${row.endedAt?.toISOString() ?? null},
                  ${row.breakMinutes}, ${row.notes}, ${row.deviceId}, ${row.offlineQueued}, ${received},
                  ${row.pmClosed}, ${row.pmClosedBy}, ${row.pmCloseReason}, ${row.recordedBy})`,
    );
  },

  async lockShift(uow, shiftId) {
    const rows = await uow.tx
      .select({ shiftId: shifts.shiftId })
      .from(shifts)
      .where(theShift(uow, eq(shifts.shiftId, shiftId)))
      .for("no key update");
    return rows.length === 1;
  },

  async findShift(uow, scope, shiftId) {
    const [row] = await records(uow).where(
      theShift(uow, shiftsIn(uow, scope, shifts.workerId), eq(shifts.shiftId, shiftId)),
    );
    return row === undefined ? null : toShift(row);
  },

  async findOpenShift(uow, scope, workerId) {
    const [row] = await records(uow).where(
      theShift(uow, shiftsIn(uow, scope, shifts.workerId), eq(shifts.workerId, workerId), inProgress),
    );
    return row === undefined ? null : toShift(row);
  },

  async endShift(uow, scope, shiftId, end) {
    onlyRow(
      await uow.tx
        .update(shifts)
        .set({
          status: "ended",
          endedAt: end.end.endedAt,
          breakMinutes: end.end.breakMinutes,
          // Drizzle leaves out a column whose value is undefined.
          notes: end.notes?.value,
          deviceId: end.deviceId?.value,
          offlineQueued: sql`${shifts.offlineQueued} OR ${end.offlineQueued}`,
          endReceivedAt: sql`clock_timestamp()`,
          ...(end.pmClose === null
            ? {}
            : { pmClosed: true, pmClosedBy: end.pmClose.by, pmCloseReason: end.pmClose.reason.value }),
          updatedAt: sql`clock_timestamp()`,
        })
        .where(theShift(uow, shiftsIn(uow, scope, shifts.workerId), eq(shifts.shiftId, shiftId), inProgress))
        .returning({ shiftId: shifts.shiftId }),
    );
  },

  async shiftInProgress(uow, scope, jobId, workerId) {
    const rows = await uow.tx
      .select({ shiftId: shifts.shiftId })
      .from(shifts)
      .where(
        theShift(
          uow,
          shiftsIn(uow, scope, shifts.workerId),
          eq(shifts.jobId, jobId),
          workerId === undefined ? undefined : eq(shifts.workerId, workerId),
          inProgress,
        ),
      )
      .limit(1);
    return rows.length === 1;
  },

  async listOpenShifts(uow, scope, { jobIds, workerIds }) {
    if (jobIds.length > OPEN_SHIFT_IDS_MAX || workerIds.length > OPEN_SHIFT_IDS_MAX) {
      throw new Error("listOpenShifts takes at most 200 ids each");
    }
    if (jobIds.length === 0 && workerIds.length === 0) return [];
    const rows = await uow.tx
      .select({ shiftId: shifts.shiftId, jobId: shifts.jobId, workerId: shifts.workerId })
      .from(shifts)
      .where(
        theShift(
          uow,
          shiftsIn(uow, scope, shifts.workerId),
          inProgress,
          sql`(${anyOf(shifts.jobId, jobIds)} OR ${anyOf(shifts.workerId, workerIds)})`,
        ),
      );
    return rows.map((row) => ({
      shiftId: row.shiftId as ShiftId,
      jobId: row.jobId as JobId,
      workerId: row.workerId as UserId,
    }));
  },

  async listShiftsInProgress(uow, scope, jobId) {
    const rows = await uow.tx
      .select({ shiftId: shifts.shiftId, workerId: shifts.workerId, startedAt: shifts.startedAt })
      .from(shifts)
      .where(theShift(uow, shiftsIn(uow, scope, shifts.workerId), eq(shifts.jobId, jobId), inProgress))
      .orderBy(asc(shifts.startedAt), asc(shifts.shiftId));
    return rows.map((row) => ({
      shiftId: row.shiftId as ShiftId,
      workerId: row.workerId as UserId,
      startedAt: row.startedAt,
    }));
  },

  async listJobShifts(uow, scope, jobId, { status }, after, limit) {
    const rows = await records(uow)
      .where(
        theShift(
          uow,
          shiftsIn(uow, scope, shifts.workerId),
          eq(shifts.jobId, jobId),
          status === undefined ? undefined : status === "in_progress" ? inProgress : eq(shifts.status, status),
          after === null
            ? undefined
            : sql`(${shifts.startedAt}, ${shifts.shiftId}) < (${after.startedAt}::timestamptz, ${after.shiftId}::uuid)`,
        ),
      )
      .orderBy(desc(shifts.startedAt), desc(shifts.shiftId))
      .limit(limit);
    return rows.map(toShift);
  },

  async listOwnShifts(uow, scope, workerId, { status }, after, limit) {
    // Each branch is cut to the page before the union, so that neither reads past it.
    const past = (startedAt: SQL, shiftId: SQL) =>
      after === null
        ? undefined
        : sql`(${startedAt}, ${shiftId}) < (${after.startedAt}::timestamptz, ${after.shiftId}::uuid)`;
    const ofShifts = sql`
      (SELECT ${shifts.shiftId} AS shift_id, ${shifts.jobId} AS job_id, ${shifts.status} AS status,
              ${shifts.startedAt} AS started, ${shifts.endedAt} AS ended, ${shifts.breakMinutes} AS break_minutes,
              ${shifts.notes} AS notes, ${shifts.pmClosed} AS pm_closed, ${shifts.offlineQueued} AS offline_queued,
              ${shifts.startReceivedAt} AS received, ${heldShifts.status} AS late,
              ${heldShifts.decisionReason} AS decision_reason
         FROM ${shifts}
         LEFT JOIN ${heldShifts}
           ON ${heldShifts.companyId} = ${shifts.companyId} AND ${heldShifts.shiftId} = ${shifts.shiftId}
        WHERE ${theShift(
          uow,
          shiftsIn(uow, scope, shifts.workerId),
          eq(shifts.workerId, workerId),
          status === undefined ? undefined : status === "in_progress" ? inProgress : eq(shifts.status, status),
          past(sql`${shifts.startedAt}`, sql`${shifts.shiftId}`),
        )}
        ORDER BY ${shifts.startedAt} DESC, ${shifts.shiftId} DESC
        LIMIT ${limit})`;
    // An accepted record is its shift, above.
    const ofHeld = sql`
      (SELECT ${heldShifts.shiftId}, ${heldShifts.jobId}, 'ended', ${heldShifts.startedAt}, ${heldShifts.endedAt},
              ${heldShifts.breakMinutes}, ${heldShifts.notes}, ${heldShifts.recordedBy} <> ${heldShifts.workerId},
              ${heldShifts.offlineQueued}, ${heldShifts.receivedAt}, ${heldShifts.status},
              ${heldShifts.decisionReason}
         FROM ${heldShifts}
        WHERE ${tenantWhere(
          heldShifts,
          uow.context,
          shiftsIn(uow, scope, heldShifts.workerId),
          eq(heldShifts.workerId, workerId),
          sql`${heldShifts.status} <> 'accepted'`,
          past(sql`${heldShifts.startedAt}`, sql`${heldShifts.shiftId}`),
        )}
        ORDER BY ${heldShifts.startedAt} DESC, ${heldShifts.shiftId} DESC
        LIMIT ${limit})`;
    const branches = status === "in_progress" ? ofShifts : sql`${ofShifts} UNION ALL ${ofHeld}`;
    const result = await uow.tx.execute<OwnRow>(sql`
      SELECT shift_id, job_id, status, ${asText(sql`started`)} AS started_at, ${asText(sql`ended`)} AS ended_at,
             break_minutes, notes, pm_closed, offline_queued, ${asText(sql`received`)} AS start_received_at,
             late, decision_reason
        FROM (${branches}) AS mine
       ORDER BY started DESC, shift_id DESC
       LIMIT ${limit}`);
    return result.rows.map(toOwn);
  },

  async listRecordTimes(uow, scope, { kind, userId }, withinMs) {
    // By hand says `recorded_by <> worker_id` in so many words, for the partial indexes.
    const counted = (workerId: SQL, recordedBy: SQL) =>
      kind === "own"
        ? sql`${workerId} = ${userId} AND ${recordedBy} = ${userId}`
        : sql`${recordedBy} = ${userId} AND ${recordedBy} <> ${workerId}`;
    const since = sql`clock.moment - ${withinMs}::double precision * interval '1 millisecond'`;
    // One row even with nothing counted, so that the clock is always answered. An accepted record is
    // counted as the held one.
    const result = await uow.tx.execute<{ moment: string; received: string | null }>(sql`
      SELECT ${asText(sql`clock.moment`)} AS moment, ${asText(sql`counted.received`)} AS received
        FROM (SELECT clock_timestamp() AS moment) AS clock
        LEFT JOIN LATERAL (
          SELECT ${shifts.startReceivedAt} AS received
            FROM ${shifts}
           WHERE ${theShift(
             uow,
             shiftsIn(uow, scope, shifts.workerId),
             counted(sql`${shifts.workerId}`, sql`${shifts.recordedBy}`),
             sql`${shifts.startReceivedAt} >= ${since}`,
             afterLatestLift(uow, shifts.startReceivedAt, userId),
             sql`NOT EXISTS (SELECT 1 FROM ${heldShifts}
                   WHERE ${heldShifts.companyId} = ${shifts.companyId} AND ${heldShifts.shiftId} = ${shifts.shiftId})`,
           )}
          UNION ALL
          SELECT ${heldShifts.receivedAt}
            FROM ${heldShifts}
           WHERE ${tenantWhere(
             heldShifts,
             uow.context,
             shiftsIn(uow, scope, heldShifts.workerId),
             counted(sql`${heldShifts.workerId}`, sql`${heldShifts.recordedBy}`),
             sql`${heldShifts.receivedAt} >= ${since}`,
             afterLatestLift(uow, heldShifts.receivedAt, userId),
           )}
        ) AS counted ON true`);
    return {
      now: new Date(result.rows[0]!.moment),
      times: result.rows.flatMap((row) => (row.received === null ? [] : [new Date(row.received)])),
    };
  },

  async findRecordJob(uow, scope, jobId) {
    sameCompany(uow, scope);
    if (scope.shifts === "none") return null;
    const [row] = await uow.tx
      .select({ jobId: jobs.jobId, siteId: jobs.siteId, clientId: jobs.clientId, status: jobs.status, completedAt: jobs.completedAt, assignedPmId: jobs.assignedPmId })
      .from(jobs)
      .where(tenantWhere(jobs, uow.context, eq(jobs.jobId, jobId)));
    return row === undefined
      ? null
      : {
          ...row,
          jobId: row.jobId as JobId,
          siteId: row.siteId as SiteId,
          clientId: row.clientId as ClientId,
          status: row.status as JobStatus,
          assignedPmId: row.assignedPmId as UserId,
        };
  },

  async listAssignmentSpans(uow, scope, jobId, workerId) {
    const rows = await uow.tx
      .select({
        assignmentId: jobAssignments.assignmentId,
        assignedAt: jobAssignments.assignedAt,
        removedAt: jobAssignments.removedAt,
      })
      .from(jobAssignments)
      .where(
        tenantWhere(
          jobAssignments,
          uow.context,
          shiftsIn(uow, scope, jobAssignments.workerId),
          eq(jobAssignments.jobId, jobId),
          eq(jobAssignments.workerId, workerId),
        ),
      );
    return rows.map((row) => ({ ...row, assignmentId: row.assignmentId as AssignmentId }));
  },
};
