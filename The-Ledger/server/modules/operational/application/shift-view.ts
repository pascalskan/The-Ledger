import type { UnitOfWork } from "../../../platform";
import type { HeldStatus } from "../domain/held-hours";
import { lateView } from "../domain/held-hours";
import type { HeldRecord, OwnShiftRecord, ShiftRecord, ShiftStatus } from "../domain/shift-records";
import type { Directory } from "./context";
import { personRefs, type PersonRef } from "./people";

// The shift shapes of §6.3, with no rate in any. A worker's view names no person.

export interface ShiftView {
  readonly shiftId: string;
  readonly jobId: string;
  readonly assignmentId: string;
  readonly assignedAt: Date;
  readonly worker: PersonRef;
  readonly status: ShiftStatus;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  readonly breakMinutes: number;
  readonly notes: string | null;
  readonly deviceId: string | null;
  readonly offlineQueued: boolean;
  readonly startReceivedAt: Date;
  readonly endReceivedAt: Date | null;
  readonly pmClosed: boolean;
  readonly pmClosedBy: PersonRef | null;
  readonly pmCloseReason: string | null;
  readonly recordedBy: PersonRef;
}

export interface HeldRecordView {
  readonly shiftId: string;
  readonly jobId: string;
  readonly assignmentId: string;
  readonly worker: PersonRef;
  readonly status: HeldStatus;
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly breakMinutes: number;
  readonly notes: string | null;
  readonly deviceId: string | null;
  readonly offlineQueued: boolean;
  readonly receivedAt: Date;
  readonly recordedBy: PersonRef;
  readonly entryReason: string | null;
  readonly decidedBy: PersonRef | null;
  readonly decidedAt: Date | null;
}

export interface WorkerShiftView {
  readonly shiftId: string;
  readonly jobId: string;
  readonly status: ShiftStatus;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  readonly breakMinutes: number;
  readonly notes: string | null;
  readonly pmClosed: boolean;
  readonly offlineQueued: boolean;
  readonly startReceivedAt: Date;
  readonly late: HeldStatus | null;
  readonly lateDecisionReason: string | null;
}

export async function shiftViews(
  users: Directory,
  uow: UnitOfWork,
  rows: readonly ShiftRecord[],
): Promise<ShiftView[]> {
  const person = await personRefs(
    users,
    uow,
    rows.flatMap((row) => [row.workerId, row.pmClosedBy, row.recordedBy]),
  );
  return rows.map((row) => ({
    shiftId: row.shiftId,
    jobId: row.jobId,
    assignmentId: row.assignmentId,
    assignedAt: row.assignedAt,
    worker: person(row.workerId),
    status: row.status,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    breakMinutes: row.breakMinutes,
    notes: row.notes,
    deviceId: row.deviceId,
    offlineQueued: row.offlineQueued,
    startReceivedAt: row.startReceivedAt,
    endReceivedAt: row.endReceivedAt,
    pmClosed: row.pmClosed,
    pmClosedBy: row.pmClosedBy === null ? null : person(row.pmClosedBy),
    pmCloseReason: row.pmCloseReason,
    recordedBy: person(row.recordedBy),
  }));
}

/** Field by field: the decision's reason of a `HeldDetailRecord` is not among them. */
export async function heldViews(
  users: Directory,
  uow: UnitOfWork,
  rows: readonly HeldRecord[],
): Promise<HeldRecordView[]> {
  const person = await personRefs(
    users,
    uow,
    rows.flatMap((row) => [row.workerId, row.recordedBy, row.decidedBy]),
  );
  return rows.map((row) => ({
    shiftId: row.shiftId,
    jobId: row.jobId,
    assignmentId: row.assignmentId,
    worker: person(row.workerId),
    status: row.status,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    breakMinutes: row.breakMinutes,
    notes: row.notes,
    deviceId: row.deviceId,
    offlineQueued: row.offlineQueued,
    receivedAt: row.receivedAt,
    recordedBy: person(row.recordedBy),
    entryReason: row.entryReason,
    decidedBy: row.decidedBy === null ? null : person(row.decidedBy),
    decidedAt: row.decidedAt,
  }));
}

export const workerShiftView = (row: OwnShiftRecord): WorkerShiftView => ({
  shiftId: row.shiftId,
  jobId: row.jobId,
  status: row.status,
  startedAt: row.startedAt,
  endedAt: row.endedAt,
  breakMinutes: row.breakMinutes,
  notes: row.notes,
  pmClosed: row.pmClosed,
  offlineQueued: row.offlineQueued,
  startReceivedAt: row.startReceivedAt,
  ...lateView(row.held),
});
