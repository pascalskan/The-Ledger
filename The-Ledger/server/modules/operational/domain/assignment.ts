import type { ActorRole } from "./access-policy";
import { parseUserId, type UserId } from "./ids";
import { requireManager, requireOpen, requireStatus, type JobStatus } from "./job";
import type { JobId } from "./job-ids";
import { InvalidValueError, RefusedError } from "./errors";

// Assignments of workers to jobs (§3.7, §4.5, §5.3). A row is history: it is current until it is
// removed, and assigning again makes a new row. It carries no rate (§4.4).

declare const assignmentIdBrand: unique symbol;
export type AssignmentId = string & { readonly [assignmentIdBrand]: "assignment" };

export const parseAssignmentId = (raw: unknown): AssignmentId =>
  parseUserId("assignmentId", raw) as string as AssignmentId;

export interface AssignmentRecord {
  readonly assignmentId: AssignmentId;
  readonly jobId: JobId;
  readonly workerId: UserId;
  readonly assignedBy: UserId;
  readonly assignedAt: Date;
  /** Null while the assignment is current. */
  readonly removedAt: Date | null;
  readonly removedBy: UserId | null;
  /** The end of the grace period (D-34): set with `removedAt`. */
  readonly itemsUntil: Date | null;
}

export interface LastRemoval {
  readonly removedAt: Date;
  readonly itemsUntil: Date;
}

/** The grace period a removal gives, in days of 24 hours (D-34, §4.5). */
export const GRACE_DAYS_DEFAULT = 3;
export const GRACE_DAYS_MAX = 30;

/** Absent is the default; `null`, text and fractions are refused. */
export function parseGraceDays(raw: unknown): number {
  if (raw === undefined) return GRACE_DAYS_DEFAULT;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > GRACE_DAYS_MAX) {
    throw new InvalidValueError("graceDays", "out_of_range", `Enter a whole number of days from 0 to ${GRACE_DAYS_MAX}.`);
  }
  return raw;
}

export const isCurrent = (assignment: Pick<AssignmentRecord, "removedAt">): boolean =>
  assignment.removedAt === null;

/**
 * Whether a person may be given a new assignment (§4.5): they have a worker profile and role
 * `worker`, and are not deactivated. An invited account counts.
 */
export function isAssignableWorker(person: {
  readonly hasWorkerProfile: boolean;
  readonly role: string;
  readonly status: "invited" | "active" | "deactivated";
}): boolean {
  return person.hasWorkerProfile && person.role === "worker" && person.status !== "deactivated";
}

/**
 * UC3-25, after the change right and the person's existence. A worker already assigned keeps that
 * assignment, whatever their state now. Conflicts are checked next, where this says `changed`.
 */
export function planAssignment(
  role: ActorRole | null,
  jobStatus: JobStatus,
  facts: { readonly alreadyAssigned: boolean; readonly assignable: boolean },
): { readonly changed: boolean } {
  requireManager(role);
  if (facts.alreadyAssigned) return { changed: false };
  requireStatus(jobStatus, "draft", "scheduled", "active");
  if (!facts.assignable) throw new RefusedError("NOT_ELIGIBLE");
  return { changed: true };
}

/** UC3-26. `currentAssignments` counts the job's, this one included. */
export function planRemoval(
  role: ActorRole | null,
  jobStatus: JobStatus,
  facts: { readonly alreadyRemoved: boolean; readonly shiftInProgress: boolean; readonly currentAssignments: number },
): { readonly changed: boolean } {
  requireManager(role);
  if (facts.alreadyRemoved) return { changed: false };
  requireOpen(jobStatus);
  if (facts.shiftInProgress) throw new RefusedError("SHIFT_IN_PROGRESS");
  if (jobStatus === "scheduled" && facts.currentAssignments <= 1) throw new RefusedError("LAST_WORKER");
  return { changed: true };
}
