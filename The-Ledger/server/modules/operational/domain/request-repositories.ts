import type { Scope } from "./access-policy";
import type { UserId } from "./ids";
import type { CancellationReason } from "./job";
import type { JobId } from "./job-ids";
import type { CancellationRequestRecord, Decision, DecisionNote, RequestId, RequestStatus } from "./requests";

// Data access for cancellation requests, under the rules at the head of `repositories.ts`. Rate
// requests are money: their access belongs to `rate-repository.ts`, and nowhere else (§4.4).

export interface NewCancellationRequest {
  readonly requestId: RequestId;
  readonly jobId: JobId;
  readonly reason: CancellationReason;
  readonly requestedBy: UserId;
}

/** The sort key of request lists (§6.5), newest first. */
export interface RequestPosition {
  readonly requestedAt: string;
  readonly requestId: RequestId;
}

export interface CancellationRequestRepository<Unit> {
  /**
   * False when a row has this id, or the requester already has one pending for the job: read by id
   * again to tell which (§4.11).
   */
  insertRequest(unit: Unit, request: NewCancellationRequest): Promise<boolean>;
  /** False when no row was there to lock: the command then answers `404`. */
  lockRequest(unit: Unit, requestId: RequestId): Promise<boolean>;
  /** Whether any row of the company has this id, whoever's it is (§4.11). */
  hasRequestId(unit: Unit, requestId: RequestId): Promise<boolean>;
  findRequest(unit: Unit, scope: Scope, requestId: RequestId): Promise<CancellationRequestRecord | null>;
  /** A PM's lists and reads are of their own requests: the caller sends `requestedBy`. */
  listRequests(
    unit: Unit,
    scope: Scope,
    filter: { readonly status?: RequestStatus; readonly requestedBy?: UserId },
    after: RequestPosition | null,
    limit: number,
  ): Promise<CancellationRequestRecord[]>;
  hasPendingRequest(unit: Unit, scope: Scope, requestedBy: UserId, jobId: JobId): Promise<boolean>;
  /** The database's clock now, later within one unit at every call. */
  readClock(unit: Unit): Promise<Date>;
  /** `requested_at` of this requester's rows since a moment, for the limit of §4.13. */
  listRequestTimes(unit: Unit, scope: Scope, requestedBy: UserId, since: Date): Promise<Date[]>;
  /** `decided_at` comes from the database clock. */
  decideRequest(
    unit: Unit,
    scope: Scope,
    requestId: RequestId,
    decision: { readonly status: Decision; readonly decidedBy: UserId; readonly note: DecisionNote | null },
  ): Promise<void>;
}
