import type { ActorRole } from "./access-policy";
import { lastDay, type CalendarDate, type DateRange } from "./calendar-date";
import type { ClientStatus } from "./client";
import type { ClientId, SiteId, UserId } from "./ids";
import { RefusedError } from "./errors";
import type { SiteStatus } from "./site";
import { cleanText, parseCode } from "./text-rule";

// The Job aggregate's values and state machine (§3.6, §4.2, §5.3, §5.4, JOB_DOMAIN).
//
// Each `plan` function answers what one command does to a job as it is, or throws the refusal. The
// caller has already confirmed that the actor may change this job (§4.3) and reads every fact after
// its locks. `role` settles what only the CEO may do. A request for the state the job already holds
// answers `changed: false`, before any state check (§5, step 4).

export const JOB_STATUSES = ["draft", "scheduled", "active", "pending_closure", "closed", "cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const parseJobStatus = (raw: unknown): JobStatus => parseCode("status", raw, JOB_STATUSES);

/** Not `closed` or `cancelled`: both are final. */
export const isOpenJob = (status: JobStatus): boolean => status !== "closed" && status !== "cancelled";

export class JobTitle {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("title", raw, { max: 200 });
    Object.freeze(this);
  }
}

export class JobDescription {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("description", raw, { max: 4000, multiline: true });
    Object.freeze(this);
  }
}

export const CLOSURE_NOTES_MAX = 4000;

export class ClosureNotes {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("closureNotes", raw, { max: CLOSURE_NOTES_MAX, multiline: true });
    Object.freeze(this);
  }
}

/** §3.6 gives no length for the job's reason; this is the request's (§3.13), which can become it. */
export const CANCELLATION_REASON_MAX = 1000;

export class CancellationReason {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("reason", raw, { max: CANCELLATION_REASON_MAX, multiline: true });
    Object.freeze(this);
  }
}

/** A job past its last day and still waiting to be done (§4.12). */
export function isOverdue(status: JobStatus, dates: DateRange, today: CalendarDate): boolean {
  return (status === "scheduled" || status === "active") && lastDay(dates) < today;
}

export type StatusPlan<Next extends JobStatus = JobStatus> =
  | { readonly changed: false }
  | { readonly changed: true; readonly status: Next };

const UNCHANGED = Object.freeze({ changed: false as const });

export function requireManager(role: ActorRole | null): void {
  if (role !== "ceo" && role !== "pm") throw new RefusedError("FORBIDDEN");
}

function requireCeo(role: ActorRole | null): void {
  if (role !== "ceo") throw new RefusedError("FORBIDDEN");
}

export function requireOpen(status: JobStatus): void {
  if (!isOpenJob(status)) throw new RefusedError("JOB_NOT_OPEN");
}

export function requireStatus(status: JobStatus, ...allowed: readonly JobStatus[]): void {
  requireOpen(status);
  if (!allowed.includes(status)) throw new RefusedError("INVALID_TRANSITION");
}

/** A job's PM (§4.2): an account with role `pm` or `ceo` that is not deactivated. Invited counts. */
export function isEligibleManager(person: {
  readonly role: string;
  readonly status: "invited" | "active" | "deactivated";
}): boolean {
  return (person.role === "pm" || person.role === "ceo") && person.status !== "deactivated";
}

/**
 * For a job id already stored (§4.11): the same creator, client and site is a repeat and gets the
 * job as it is now; anything else is `ID_IN_USE`. Asked before `planCreation`.
 */
export function requireJobRepeat(
  stored: { readonly createdBy: UserId; readonly clientId: ClientId; readonly siteId: SiteId },
  sent: { readonly createdBy: UserId; readonly clientId: ClientId; readonly siteId: SiteId },
): void {
  if (stored.createdBy !== sent.createdBy || stored.clientId !== sent.clientId || stored.siteId !== sent.siteId) {
    throw new RefusedError("ID_IN_USE");
  }
}

/**
 * `→ draft` (UC3-17), for a new id, in that order. `site` is null when there is no such site of the
 * client named. `mayOpenHere` is the access policy's answer (§4.3).
 */
export function planCreation(
  role: ActorRole | null,
  facts: {
    readonly site: { readonly status: SiteStatus } | null;
    readonly mayOpenHere: boolean;
    readonly clientStatus: ClientStatus;
    readonly managerEligible: boolean;
  },
): { readonly changed: true; readonly status: "draft" } {
  requireManager(role);
  if (facts.site === null) throw new RefusedError("NOT_FOUND");
  if (!facts.mayOpenHere) throw new RefusedError("FORBIDDEN");
  if (facts.site.status !== "active") throw new RefusedError("SITE_NOT_ACTIVE");
  if (facts.clientStatus !== "active") throw new RefusedError("NOT_ELIGIBLE");
  if (!facts.managerEligible) throw new RefusedError("NOT_ELIGIBLE");
  return { changed: true, status: "draft" };
}

/** `draft → scheduled`, with at least one current assignment. */
export function planSchedule(
  role: ActorRole | null,
  status: JobStatus,
  currentAssignments: number,
): StatusPlan<"scheduled"> {
  requireManager(role);
  if (status === "scheduled") return UNCHANGED;
  requireStatus(status, "draft");
  if (currentAssignments < 1) throw new RefusedError("NO_ASSIGNED_WORKER");
  return { changed: true, status: "scheduled" };
}

/**
 * `scheduled → active`, on the first shift start, completed record or hand entry. No command of its
 * own: whoever sent the shift is the actor. A job already under way, or completed, stays as it is.
 */
export function planActivation(status: JobStatus): StatusPlan<"active"> {
  if (status === "active" || status === "pending_closure") return UNCHANGED;
  requireStatus(status, "scheduled");
  return { changed: true, status: "active" };
}

/** `active → pending_closure`: sets `completed_at`. */
export function planPendingClosure(
  role: ActorRole | null,
  status: JobStatus,
  shiftInProgress: boolean,
): StatusPlan<"pending_closure"> {
  requireManager(role);
  if (status === "pending_closure") return UNCHANGED;
  requireStatus(status, "active");
  if (shiftInProgress) throw new RefusedError("SHIFT_IN_PROGRESS");
  return { changed: true, status: "pending_closure" };
}

/** `pending_closure → active`: clears `completed_at`. The caller then checks conflicts (§4.5). */
export function planReopen(role: ActorRole | null, status: JobStatus): StatusPlan<"active"> {
  requireManager(role);
  if (status === "active") return UNCHANGED;
  requireStatus(status, "pending_closure");
  return { changed: true, status: "active" };
}

export interface PendingCounts {
  readonly timesheet: number;
  readonly report: number;
  readonly expense: number;
}

/**
 * What closing a job asks the CEO to confirm, by kind, in the order it is listed (D-39, §4.9). The one
 * list: the type and `close`'s parser come from it, and no other module keeps one.
 */
export const UNFINISHED_KINDS = [
  "rejected_submission",
  "withdrawn_submission",
  "issue",
  "milestone",
  "deliverable",
  "rate_request",
  "cancellation_request",
  "asset_assignment",
  "correction_request",
] as const;

export type UnfinishedKind = (typeof UNFINISHED_KINDS)[number];

/** A type, not an interface: it goes into an audit value as it is. */
export type UnfinishedItem = { readonly kind: UnfinishedKind; readonly id: string };

/** A submission that cancelling would lose for good (§4.9). */
export interface Loss {
  readonly submissionId: string;
  readonly type: string;
}

export interface CancellationFacts {
  readonly shiftInProgress: boolean;
  readonly reasonGiven: boolean;
  readonly pending: PendingCounts;
  /** Open safety and critical problems (D-40). */
  readonly unacknowledgedIssues: readonly string[];
  /** The losses present now, read under the job lock. */
  readonly losses: readonly Loss[];
  /** The submission ids the CEO named, in lower case. An id that is no present loss is ignored. */
  readonly acknowledgedLosses: readonly string[];
}

/** UC3-23, and the approval of a cancellation request as the CEO (§4.13). */
export function planCancellation(
  role: ActorRole | null,
  status: JobStatus,
  facts: CancellationFacts,
): StatusPlan<"cancelled"> {
  requireManager(role);
  // Before anything about the job's state (UC3-23).
  if (role === "pm" && status === "active") throw new RefusedError("FORBIDDEN");
  if (status === "cancelled") return UNCHANGED;
  requireStatus(status, "draft", "scheduled", "active");
  if (facts.shiftInProgress) throw new RefusedError("SHIFT_IN_PROGRESS");
  if (status === "active" && !facts.reasonGiven) throw new RefusedError("REASON_REQUIRED");
  const { timesheet, report, expense } = facts.pending;
  if (timesheet > 0 || report > 0 || expense > 0) throw new RefusedError("PENDING_SUBMISSIONS");
  if (facts.unacknowledgedIssues.length > 0) {
    throw new RefusedError("ISSUE_UNACKNOWLEDGED", { issueIds: [...facts.unacknowledgedIssues] });
  }
  if (facts.losses.length > 0) {
    // A PM is refused only after the pending count (§6.4).
    if (role === "pm") throw new RefusedError("FORBIDDEN");
    const named = new Set(facts.acknowledgedLosses);
    if (facts.losses.some((loss) => !named.has(loss.submissionId))) {
      throw new RefusedError("UNRESOLVED_LOSSES", {
        losses: facts.losses.map(({ submissionId, type }) => ({ submissionId, type })),
      });
    }
  }
  return { changed: true, status: "cancelled" };
}

/**
 * `pending_closure → closed`, for the closure port alone (§4.9): `lockForClosure`, `close` and
 * `recordBlocked` all ask it. A second close is `JOB_NOT_OPEN`, not a repeat (§5.4).
 */
export function planClosure(
  role: ActorRole | null,
  status: JobStatus,
  shiftInProgress: boolean,
): { readonly changed: true; readonly status: "closed" } {
  requireCeo(role);
  requireStatus(status, "pending_closure");
  if (shiftInProgress) throw new RefusedError("SHIFT_IN_PROGRESS");
  return { changed: true, status: "closed" };
}

/** UC3-19. The caller then checks every assigned worker for conflicts (§4.5). */
export function planDateChange(
  role: ActorRole | null,
  status: JobStatus,
  current: DateRange,
  next: DateRange,
): { readonly changed: boolean } {
  requireManager(role);
  if (current.start === next.start && current.end === next.end) return UNCHANGED;
  requireStatus(status, "draft", "scheduled", "active");
  return { changed: true };
}

export interface JobDetails {
  readonly title: string;
  readonly description: string | null;
}

/** UC3-18. A field left out is kept; `null` clears the description. */
export function planDetailsChange(
  role: ActorRole | null,
  status: JobStatus,
  current: JobDetails,
  change: Partial<JobDetails>,
): { readonly changed: boolean } {
  requireManager(role);
  const changed =
    (change.title !== undefined && change.title !== current.title) ||
    (change.description !== undefined && change.description !== current.description);
  if (!changed) return UNCHANGED;
  requireOpen(status);
  return { changed: true };
}

/** UC3-24, the CEO's alone. `nextPmEligible` is `isEligibleManager`; a PM already named is not asked. */
export function planManagerChange(
  role: ActorRole | null,
  status: JobStatus,
  currentPmId: UserId,
  nextPmId: UserId,
  nextPmEligible: boolean,
): { readonly changed: boolean } {
  requireCeo(role);
  if (currentPmId === nextPmId) return UNCHANGED;
  requireOpen(status);
  if (!nextPmEligible) throw new RefusedError("NOT_ELIGIBLE");
  return { changed: true };
}
