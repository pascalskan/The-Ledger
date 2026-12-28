import type { Scope } from "./access-policy";
import type { AssignmentId, AssignmentRecord, LastRemoval } from "./assignment";
import type { DateRange } from "./calendar-date";
import type { Holding } from "./conflicts";
import type { UserId } from "./ids";
import type { JobId } from "./job-ids";

// Data access for assignments (§3.7), under the rules at the head of `repositories.ts`.

export interface NewAssignment {
  readonly jobId: JobId;
  readonly workerId: UserId;
  readonly assignedBy: UserId;
}

/** A holding with what a `Clash` shows of its job (§6.3). */
export interface HoldingRecord extends Holding {
  readonly title: string;
  readonly siteName: string;
  readonly assignedPmId: UserId;
}

/** The sort key of a job's assignments (§6.5). */
export interface AssignmentPosition {
  readonly workerId: UserId;
  readonly assignmentId: AssignmentId;
}

/** The sort key of a worker's grace jobs (§6.5); the time as text to the microsecond. */
export interface GraceJobPosition {
  readonly itemsUntil: string;
  readonly jobId: JobId;
}

export interface GraceJobRecord {
  readonly jobId: JobId;
  readonly title: string;
  readonly itemsUntil: Date;
  readonly position: GraceJobPosition;
}

export interface AssignmentRepository<Unit> {
  /** The caller holds the job's and the worker's locks and has found no current assignment. */
  insertAssignment(unit: Unit, assignment: NewAssignment): Promise<AssignmentId>;
  /** False when no row was there to lock: the command then answers `404`. */
  lockAssignment(unit: Unit, assignmentId: AssignmentId): Promise<boolean>;
  /** By id alone: the caller compares `jobId`. */
  findAssignment(unit: Unit, scope: Scope, assignmentId: AssignmentId): Promise<AssignmentRecord | null>;
  findCurrentAssignment(unit: Unit, scope: Scope, jobId: JobId, workerId: UserId): Promise<AssignmentRecord | null>;
  /** Removed ones included. */
  listAssignments(
    unit: Unit,
    scope: Scope,
    jobId: JobId,
    after: AssignmentPosition | null,
    limit: number,
  ): Promise<AssignmentRecord[]>;
  /** The current assignments of these jobs, in one read. */
  listCrews(unit: Unit, scope: Scope, jobIds: readonly JobId[]): Promise<AssignmentRecord[]>;
  /**
   * The current assignments of these workers on jobs that count for conflicts and share a day with
   * `dates`. It starts from the open jobs in the window, so it does not grow with a worker's history.
   */
  listHoldings(unit: Unit, scope: Scope, workerIds: readonly UserId[], dates: DateRange): Promise<HoldingRecord[]>;
  /** Ends it now, with `graceDays` times 24 hours of grace; answers the end of that period. */
  removeAssignment(
    unit: Unit,
    scope: Scope,
    assignmentId: AssignmentId,
    removedBy: UserId,
    graceDays: number,
  ): Promise<Date>;
  /** Q3-25, for a worker's own scope only. */
  listGraceJobs(unit: Unit, scope: Scope, after: GraceJobPosition | null, limit: number): Promise<GraceJobRecord[]>;
  /** A worker's current assignments on jobs not closed or cancelled (§4.9, the reactivation prompt). */
  listOpenAssignments(unit: Unit, scope: Scope, workerId: UserId, limit: number): Promise<AssignmentRecord[]>;
  wasEverAssigned(unit: Unit, scope: Scope, jobId: JobId, workerId: UserId): Promise<boolean>;
  /** Of the latest assignment; null when one is current or there never was one. */
  findLastRemoval(unit: Unit, scope: Scope, jobId: JobId, workerId: UserId): Promise<LastRemoval | null>;
}
