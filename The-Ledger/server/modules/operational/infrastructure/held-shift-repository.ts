import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { AssignmentId } from "../domain/assignment";
import type { HeldStatus } from "../domain/held-hours";
import type { UserId } from "../domain/ids";
import type { JobId } from "../domain/job-ids";
import type { ShiftId } from "../domain/shift";
import type { HeldRecord, OverlapRecord } from "../domain/shift-records";
import { OVERLAPS_MAX, type HeldShiftRepository } from "../domain/shift-repositories";
import { heldShifts, jobAssignments, shifts } from "./schema";
import { onlyRow, shiftsIn } from "./scoped";
import { asMicros, asText } from "./shift-columns";

// T3-17. Inserts are SQL templates because the grants are column by column; an acceptance copies the
// record inside the database, so that no time passes through a `Date`.

const columns = {
  shiftId: heldShifts.shiftId,
  jobId: heldShifts.jobId,
  assignmentId: heldShifts.assignmentId,
  workerId: heldShifts.workerId,
  status: heldShifts.status,
  startedAt: heldShifts.startedAt,
  endedAt: heldShifts.endedAt,
  breakMinutes: heldShifts.breakMinutes,
  notes: heldShifts.notes,
  deviceId: heldShifts.deviceId,
  offlineQueued: heldShifts.offlineQueued,
  receivedAt: heldShifts.receivedAt,
  recordedBy: heldShifts.recordedBy,
  entryReason: heldShifts.entryReason,
  decidedBy: heldShifts.decidedBy,
  decidedAt: heldShifts.decidedAt,
  assignedAt: jobAssignments.assignedAt,
  position: asText(heldShifts.receivedAt),
  startedAtMicros: asMicros(heldShifts.startedAt),
  endedAtMicros: asMicros(heldShifts.endedAt),
  receivedAtMicros: asMicros(heldShifts.receivedAt),
};

const ofAssignment = and(
  eq(jobAssignments.companyId, heldShifts.companyId),
  eq(jobAssignments.assignmentId, heldShifts.assignmentId),
);

const records = (uow: UnitOfWork) =>
  uow.tx.select(columns).from(heldShifts).innerJoin(jobAssignments, ofAssignment);

function toHeld(row: Awaited<ReturnType<typeof records>>[number]): HeldRecord {
  return {
    ...row,
    shiftId: row.shiftId as ShiftId,
    jobId: row.jobId as JobId,
    assignmentId: row.assignmentId as AssignmentId,
    workerId: row.workerId as UserId,
    status: row.status as HeldStatus,
    recordedBy: row.recordedBy as UserId,
    decidedBy: row.decidedBy as UserId | null,
    startedAtMicros: BigInt(row.startedAtMicros!),
    endedAtMicros: BigInt(row.endedAtMicros!),
    receivedAtMicros: BigInt(row.receivedAtMicros!),
  };
}

// A literal, not a parameter, for the partial index of the queue.
const stillHeld = sql`${heldShifts.status} = 'held'`;

interface OverlapRow extends Record<string, unknown> {
  shift_id: string;
  job_id: string;
  started_at: string;
  ended_at: string | null;
  recorded_by: string;
  status: string;
}

export const heldShiftRepository: HeldShiftRepository<UnitOfWork> = {
  async insertHeld(uow, record) {
    const row = tenantValues(heldShifts, uow.context, {
      shiftId: record.shiftId,
      assignmentId: record.assignmentId,
      jobId: record.jobId,
      workerId: record.workerId,
      startedAt: record.startedAt,
      endedAt: record.end.endedAt,
      breakMinutes: record.end.breakMinutes,
      notes: record.notes?.value ?? null,
      deviceId: record.deviceId?.value ?? null,
      offlineQueued: record.offlineQueued,
      recordedBy: record.recordedBy,
      entryReason: record.entryReason?.value ?? null,
    });
    await uow.tx.execute(
      sql`INSERT INTO ${heldShifts}
            (company_id, shift_id, assignment_id, job_id, worker_id, started_at, ended_at, break_minutes, notes,
             device_id, offline_queued, recorded_by, entry_reason)
          VALUES (${row.companyId}, ${row.shiftId}, ${row.assignmentId}, ${row.jobId}, ${row.workerId},
                  ${row.startedAt.toISOString()}, ${row.endedAt.toISOString()}, ${row.breakMinutes}, ${row.notes},
                  ${row.deviceId}, ${row.offlineQueued}, ${row.recordedBy}, ${row.entryReason})`,
    );
  },

  async lockHeld(uow, shiftId) {
    const rows = await uow.tx
      .select({ shiftId: heldShifts.shiftId })
      .from(heldShifts)
      .where(tenantWhere(heldShifts, uow.context, eq(heldShifts.shiftId, shiftId)))
      .for("no key update");
    return rows.length === 1;
  },

  async findHeld(uow, scope, shiftId) {
    const [row] = await uow.tx
      .select({ ...columns, decisionReason: heldShifts.decisionReason })
      .from(heldShifts)
      .innerJoin(jobAssignments, ofAssignment)
      .where(
        tenantWhere(
          heldShifts,
          uow.context,
          shiftsIn(uow, scope, heldShifts.workerId),
          eq(heldShifts.shiftId, shiftId),
        ),
      );
    return row === undefined ? null : { ...toHeld(row), decisionReason: row.decisionReason };
  },

  async listHeld(uow, scope, { status, jobId }, after, limit) {
    const rows = await records(uow)
      .where(
        tenantWhere(
          heldShifts,
          uow.context,
          shiftsIn(uow, scope, heldShifts.workerId),
          status === undefined ? undefined : status === "held" ? stillHeld : eq(heldShifts.status, status),
          jobId === undefined ? undefined : eq(heldShifts.jobId, jobId),
          after === null
            ? undefined
            : sql`(${heldShifts.receivedAt}, ${heldShifts.shiftId}) < (${after.receivedAt}::timestamptz, ${after.shiftId}::uuid)`,
        ),
      )
      .orderBy(desc(heldShifts.receivedAt), desc(heldShifts.shiftId))
      .limit(limit);
    return rows.map(toHeld);
  },

  async readClock(uow) {
    const result = await uow.tx.execute<{ now: string }>(sql`SELECT ${asText(sql`clock_timestamp()`)} AS now`);
    const text = result.rows[0]!.now;
    return { at: new Date(text), text };
  },

  async decideHeld(uow, scope, shiftId, { status, decidedBy, reason, decidedAt }) {
    onlyRow(
      await uow.tx
        .update(heldShifts)
        .set({
          status,
          decidedBy,
          decidedAt: decidedAt === undefined ? sql`clock_timestamp()` : sql`${decidedAt}::timestamptz`,
          decisionReason: reason.value,
          updatedAt: sql`clock_timestamp()`,
        })
        .where(
          tenantWhere(
            heldShifts,
            uow.context,
            shiftsIn(uow, scope, heldShifts.workerId),
            eq(heldShifts.shiftId, shiftId),
            stillHeld,
          ),
        )
        .returning({ shiftId: heldShifts.shiftId }),
    );
  },

  async insertAcceptedShift(uow, scope, shiftId, close) {
    // `start_received_at` is not granted: the insert trigger copies it from the record.
    const result = await uow.tx.execute(
      sql`INSERT INTO ${shifts}
            (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at, break_minutes,
             notes, device_id, offline_queued, end_received_at, pm_closed, pm_closed_by, pm_close_reason, recorded_by)
          SELECT ${heldShifts.companyId}, ${heldShifts.shiftId}, ${heldShifts.assignmentId}, ${heldShifts.jobId},
                 ${heldShifts.workerId}, 'ended', ${heldShifts.startedAt}, ${heldShifts.endedAt},
                 ${heldShifts.breakMinutes}, ${heldShifts.notes}, ${heldShifts.deviceId},
                 ${heldShifts.offlineQueued}, ${heldShifts.receivedAt}, ${close.pmClosed}::boolean,
                 ${close.pmClosedBy}::uuid, ${close.pmCloseReason}::text, ${heldShifts.recordedBy}
            FROM ${heldShifts}
           WHERE ${tenantWhere(
             heldShifts,
             uow.context,
             shiftsIn(uow, scope, heldShifts.workerId),
             eq(heldShifts.shiftId, shiftId),
             stillHeld,
           )}
          RETURNING shift_id`,
    );
    onlyRow(result.rows);
  },

  async listOverlaps(uow, scope, shiftId) {
    const me = (column: typeof heldShifts.workerId | typeof heldShifts.startedAt | typeof heldShifts.endedAt) =>
      sql`(SELECT ${column} FROM ${heldShifts} WHERE ${tenantWhere(
        heldShifts,
        uow.context,
        shiftsIn(uow, scope, heldShifts.workerId),
        eq(heldShifts.shiftId, shiftId),
      )})`;
    // Each starts before the other ends; an open shift counts from its start on. Records with the same
    // times are among these, as none is empty. No record has a longest length, so nothing bounds the
    // start from below.
    const theirs = sql`
      SELECT shift_id, job_id, ${asText(sql`started`)} AS started_at, ${asText(sql`ended`)} AS ended_at,
             recorded_by, status
        FROM (
          (SELECT ${shifts.shiftId} AS shift_id, ${shifts.jobId} AS job_id, ${shifts.startedAt} AS started,
                  ${shifts.endedAt} AS ended, ${shifts.recordedBy} AS recorded_by, ${shifts.status} AS status
             FROM ${shifts}
            WHERE ${tenantWhere(
              shifts,
              uow.context,
              shiftsIn(uow, scope, shifts.workerId),
              eq(shifts.workerId, me(heldShifts.workerId)),
              sql`${shifts.shiftId} <> ${shiftId}`,
              sql`${shifts.startedAt} < ${me(heldShifts.endedAt)}`,
              sql`(${shifts.endedAt} IS NULL OR ${shifts.endedAt} > ${me(heldShifts.startedAt)})`,
            )}
            ORDER BY ${shifts.startedAt} DESC, ${shifts.shiftId} DESC
            LIMIT ${OVERLAPS_MAX + 1})
          UNION ALL
          (SELECT ${heldShifts.shiftId}, ${heldShifts.jobId}, ${heldShifts.startedAt}, ${heldShifts.endedAt},
                  ${heldShifts.recordedBy}, ${heldShifts.status}
             FROM ${heldShifts}
            WHERE ${tenantWhere(
              heldShifts,
              uow.context,
              shiftsIn(uow, scope, heldShifts.workerId),
              eq(heldShifts.workerId, me(heldShifts.workerId)),
              // Declined ones too: hours refused before are shown (an accepted one is among the shifts).
              inArray(heldShifts.status, ["held", "declined"]),
              sql`${heldShifts.shiftId} <> ${shiftId}`,
              sql`${heldShifts.startedAt} < ${me(heldShifts.endedAt)}`,
              sql`${heldShifts.endedAt} > ${me(heldShifts.startedAt)}`,
            )}
            ORDER BY ${heldShifts.startedAt} DESC, ${heldShifts.shiftId} DESC
            LIMIT ${OVERLAPS_MAX + 1})
        ) AS found
       ORDER BY started DESC, shift_id DESC
       LIMIT ${OVERLAPS_MAX + 1}`;
    const { rows } = await uow.tx.execute<OverlapRow>(theirs);
    const overlaps = rows.slice(0, OVERLAPS_MAX).map(
      (row): OverlapRecord => ({
        shiftId: row.shift_id as ShiftId,
        jobId: row.job_id as JobId,
        startedAt: new Date(row.started_at),
        endedAt: row.ended_at === null ? null : new Date(row.ended_at),
        recordedBy: row.recorded_by as UserId,
        status: row.status as OverlapRecord["status"],
      }),
    );
    return { overlaps, truncated: rows.length > OVERLAPS_MAX };
  },
};
