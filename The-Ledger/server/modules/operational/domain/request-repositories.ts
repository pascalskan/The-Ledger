import type { Scope } from "./access-policy";
import type { UserId } from "./ids";
import type { CancellationReason } from "./job";
import type { JobId } from "./job-ids";
import type { CancellationRequestRecord, Decision, RequestNote, RequestId, RequestStatus } from "./requests";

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
  listRequests(
    unit: Unit,
    scope: Scope,
    filter: { readonly status?: RequestStatus },
    after: RequestPosition | null,
    limit: number,
  ): Promise<CancellationRequestRecord[]>;
  hasPendingRequest(unit: Unit, scope: Scope, requestedBy: UserId, jobId: JobId): Promise<boolean>;
  /** The job's pending requests, blocked ones included, in id order (§4.9). */
  listPendingIds(unit: Unit, scope: Scope, jobId: JobId): Promise<RequestId[]>;
  /** The database's clock now, later within one unit at every call. */
  readClock(unit: Unit): Promise<Date>;
  /** `requested_at` of this requester's rows since a moment and their latest limit lift (§4.13, §4.15). */
  listRequestTimes(unit: Unit, scope: Scope, requestedBy: UserId, since: Date): Promise<Date[]>;
  /** `decided_at` comes from the database clock. */
  decideRequest(
    unit: Unit,
    scope: Scope,
    requestId: RequestId,
    decision: { readonly status: Decision; readonly decidedBy: UserId; readonly note: RequestNote | null },
  ): Promise<void>;
}
