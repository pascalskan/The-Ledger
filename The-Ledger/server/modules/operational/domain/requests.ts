import type { ActorRole } from "./access-policy";
import { parseUserId, type UserId } from "./ids";
import { isOpenJob, type JobStatus } from "./job";
import type { JobId } from "./job-ids";
import type { BaseRate, Rate } from "./rate";
import { RefusalError } from "./refusals";
import { changesSpecialRate, type SpecialRate } from "./special-rate";
import { cleanText, parseCode } from "./text-rule";

// Requests to the CEO for a rate or a cancellation (§3.13, §4.13, D-26, D-30). A request changes
// nothing until approved. A rate request is money (§4.4).

declare const requestIdBrand: unique symbol;
export type RequestId = string & { readonly [requestIdBrand]: "request" };

export const parseRequestId = (raw: unknown): RequestId => parseUserId("requestId", raw) as string as RequestId;

export const RATE_REQUEST_KINDS = ["normal", "special"] as const;
export type RateRequestKind = (typeof RATE_REQUEST_KINDS)[number];
export const parseRateRequestKind = (raw: unknown): RateRequestKind => parseCode("kind", raw, RATE_REQUEST_KINDS);

export const REQUEST_STATUSES = ["pending", "approved", "declined", "withdrawn"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const parseRequestStatus = (raw: unknown): RequestStatus => parseCode("status", raw, REQUEST_STATUSES);
export type Decision = Exclude<RequestStatus, "pending">;

export class RequestNote {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("note", raw, { max: 1000, multiline: true });
    Object.freeze(this);
  }
}

export class DecisionNote {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("note", raw, { max: 1000, multiline: true });
    Object.freeze(this);
  }
}

interface RequestRecord {
  readonly requestId: RequestId;
  readonly jobId: JobId;
  readonly requestedBy: UserId;
  readonly requestedAt: Date;
  /** `requestedAt` as text to the microsecond, for the cursor (§6.5). */
  readonly position: string;
  readonly status: RequestStatus;
  readonly decidedBy: UserId | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
}

export interface RateRequestRecord extends RequestRecord {
  readonly kind: RateRequestKind;
  readonly workerId: UserId;
  readonly amount: Rate;
  readonly currency: string;
  readonly note: string | null;
  /** The rate row an approval wrote or found in force: the one of its kind, else both null. */
  readonly rateId: string | null;
  readonly jobRateId: string | null;
}

export interface CancellationRequestRecord extends RequestRecord {
  readonly reason: string;
}

/**
 * For a caller-made id already stored (§4.11): the same requester asking the same thing is a repeat
 * and gets the row; anything else is `ID_IN_USE`. The other fields are not compared.
 */
export function requireRepeat(
  stored: { readonly requestedBy: UserId; readonly jobId: JobId; readonly kind?: RateRequestKind; readonly workerId?: UserId },
  sent: { readonly requestedBy: UserId; readonly jobId: JobId; readonly kind?: RateRequestKind; readonly workerId?: UserId },
): void {
  const same =
    stored.requestedBy === sent.requestedBy &&
    stored.jobId === sent.jobId &&
    stored.kind === sent.kind &&
    stored.workerId === sent.workerId;
  if (!same) throw new RefusalError("ID_IN_USE");
}

function requirePm(role: ActorRole | null): void {
  if (role !== "pm") throw new RefusalError("FORBIDDEN");
}

/**
 * UC3-40, for a new id and after the change right on the job. Own pay comes straight after that right
 * (§5), so also for a PM with no profile or assignment; then §4.13's refusals in order. The
 * amount is not looked at: nothing answered may depend on a rate in force. The limit comes last
 * (`overLimit`).
 */
export function checkRateRequest(
  role: ActorRole | null,
  facts: {
    readonly jobStatus: JobStatus;
    readonly workerKnown: boolean;
    readonly workerAssigned: boolean;
    readonly ownPay: boolean;
    readonly pendingOfTheirs: boolean;
  },
): void {
  requirePm(role);
  if (facts.ownPay) throw new RefusalError("OWN_PAY");
  if (!isOpenJob(facts.jobStatus)) throw new RefusalError("JOB_NOT_OPEN");
  if (!facts.workerKnown) throw new RefusalError("NOT_FOUND");
  if (!facts.workerAssigned) throw new RefusalError("NOT_ASSIGNED");
  if (facts.pendingOfTheirs) throw new RefusalError("REQUEST_PENDING");
}

/** UC3-41, likewise. */
export function checkCancellationRequest(
  role: ActorRole | null,
  facts: { readonly jobStatus: JobStatus; readonly presentLosses: number; readonly pendingOfTheirs: boolean },
): void {
  requirePm(role);
  const { jobStatus } = facts;
  if (!isOpenJob(jobStatus)) throw new RefusalError("JOB_NOT_OPEN");
  if (jobStatus === "pending_closure") throw new RefusalError("INVALID_TRANSITION");
  if ((jobStatus === "draft" || jobStatus === "scheduled") && facts.presentLosses === 0) {
    throw new RefusalError("REQUEST_NOT_NEEDED");
  }
  if (facts.pendingOfTheirs) throw new RefusalError("REQUEST_PENDING");
}

export const BLOCKERS = [
  "job_closed",
  "job_cancelled",
  "job_pending_closure",
  "requester_inactive",
  "requester_not_manager",
  "worker_removed",
  "worker_archived",
] as const;
export type Blocker = (typeof BLOCKERS)[number];

export type BlockerFacts = {
  readonly status: RequestStatus;
  readonly jobStatus: JobStatus;
  readonly jobPmId: UserId;
  readonly requestedBy: UserId;
  /** The requester's account as it is now. */
  readonly requester: { readonly status: "invited" | "active" | "deactivated"; readonly role: string };
} & (
  | { readonly type: "cancellation" }
  | { readonly type: "rate"; readonly workerAssigned: boolean; readonly workerDeactivated: boolean }
);

/** Why a pending request can no longer be approved: the first that applies. Stored nowhere. */
export function blockerOf(facts: BlockerFacts): Blocker | null {
  if (facts.status !== "pending") return null;
  if (facts.jobStatus === "closed") return "job_closed";
  if (facts.jobStatus === "cancelled") return "job_cancelled";
  if (facts.type === "cancellation" && facts.jobStatus === "pending_closure") return "job_pending_closure";
  if (facts.requester.status !== "active" || facts.requester.role === "worker") return "requester_inactive";
  if (facts.jobPmId !== facts.requestedBy) return "requester_not_manager";
  if (facts.type === "rate") {
    if (!facts.workerAssigned) return "worker_removed";
    if (facts.workerDeactivated) return "worker_archived";
  }
  return null;
}

export interface DecisionFacts {
  readonly status: RequestStatus;
  readonly requestedBy: UserId;
  readonly decidedBy: UserId | null;
  /** The worker of a rate request is the actor. */
  readonly ownPay: boolean;
  /** `blockerOf`; asked of an approval only. */
  readonly blocker: Blocker | null;
  /** `seenRatesAreCurrent` is false; asked of the approval of a rate only. */
  readonly rateChanged: boolean;
}

/**
 * UC3-42 and 43, in the order of §4.13: the same decision repeated, not pending, own pay, blocker,
 * `RATE_CHANGED`. The CEO approves and declines; only the requester withdraws, and to another PM the
 * request is not there.
 */
export function planDecision(
  role: ActorRole | null,
  actorId: UserId,
  decision: Decision,
  facts: DecisionFacts,
): { readonly changed: boolean } {
  if (role !== (decision === "withdrawn" ? "pm" : "ceo")) throw new RefusalError("FORBIDDEN");
  if (decision === "withdrawn" && facts.requestedBy !== actorId) throw new RefusalError("NOT_FOUND");
  if (facts.status === decision && facts.decidedBy === actorId) return { changed: false };
  if (facts.status !== "pending") throw new RefusalError("REQUEST_NOT_PENDING");
  if (decision !== "withdrawn" && facts.ownPay) throw new RefusalError("OWN_PAY");
  if (decision === "approved") {
    if (facts.blocker !== null) throw new RefusalError("REQUEST_BLOCKED", { blocker: facts.blocker });
    if (facts.rateChanged) throw new RefusalError("RATE_CHANGED");
  }
  return { changed: true };
}

export interface SeenRates {
  readonly normalRateId: string;
  /** The latest row of the job and worker, a removal included; null when there is none. */
  readonly specialRateRowId: string | null;
}

/** Whether what the CEO was shown is still in force. A normal request looks at the normal row only. */
export function seenRatesAreCurrent(kind: RateRequestKind, seen: SeenRates, current: SeenRates): boolean {
  if (seen.normalRateId.toLowerCase() !== current.normalRateId.toLowerCase()) return false;
  if (kind === "normal") return true;
  return (seen.specialRateRowId?.toLowerCase() ?? null) === (current.specialRateRowId?.toLowerCase() ?? null);
}

export type ApprovedRate =
  | { readonly writes: true }
  | { readonly writes: false; readonly rateId: string; readonly jobRateId: null }
  | { readonly writes: false; readonly rateId: null; readonly jobRateId: string };

/**
 * What approving writes: a new row, or, when the amount is already in force, none, and the request
 * links the row found. A special rate is compared with the special rows only, so an amount equal to
 * the normal rate still writes one.
 */
export function planApprovedRate(
  amount: Rate,
  found: { readonly kind: "normal"; readonly inForce: BaseRate } | { readonly kind: "special"; readonly latest: SpecialRate | null },
): ApprovedRate {
  if (found.kind === "normal") {
    return found.inForce.rate.equals(amount)
      ? { writes: false, rateId: found.inForce.rateId, jobRateId: null }
      : { writes: true };
  }
  if (found.latest !== null && !changesSpecialRate(found.latest, amount)) {
    return { writes: false, rateId: null, jobRateId: found.latest.jobRateId };
  }
  return { writes: true };
}
