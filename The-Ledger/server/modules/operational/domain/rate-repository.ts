import type { Scope } from "./access-policy";
import type { UserId } from "./ids";
import type { BaseRate, Rate } from "./rate";
import type { JobId } from "./job-ids";
import type { RequestPosition } from "./request-repositories";
import type { Decision, RequestNote, RateRequestKind, RateRequestRecord, RequestId, RequestStatus } from "./requests";
import type { NewSpecialRate, SpecialRate } from "./special-rate";

// The one way to the pay rates (§4.4). Only the files that section names may import this one, type
// imports included: no worker query is handed it. Rows are only added.

/** One page of workers. */
export const BASE_RATE_WORKERS_MAX = 200;

export interface NewBaseRate {
  readonly workerId: UserId;
  readonly rate: Rate;
  readonly setBy: UserId;
}

export interface NewRateRequest {
  readonly requestId: RequestId;
  readonly kind: RateRequestKind;
  readonly jobId: JobId;
  readonly workerId: UserId;
  readonly amount: Rate;
  readonly note: RequestNote | null;
  readonly requestedBy: UserId;
}

export interface RateRequestDecision {
  readonly status: Decision;
  readonly decidedBy: UserId;
  readonly note: RequestNote | null;
  /** The rate row an approval wrote or found: the one of the request's kind; else both null. */
  readonly rateId: string | null;
  readonly jobRateId: string | null;
}

export interface RateRepository<Unit> {
  /** The new row's id. The caller holds the worker's lock, or has just inserted the profile (§3.5). */
  insertBaseRate(unit: Unit, rate: NewBaseRate): Promise<string>;
  /**
   * Every row of the given workers, at most `BASE_RATE_WORKERS_MAX` of them, in one read: for pricing
   * at a past moment alone (§4.4). Rows of one worker are together, oldest first; a worker with no
   * row has none. `baseRateInForce` takes one worker's rows.
   */
  listBaseRates(unit: Unit, workerIds: readonly UserId[]): Promise<BaseRate[]>;
  /**
   * The row in force now of each of those workers, the newest by `set_at` and then `seq`; a worker with
   * no row has none. The same bound.
   */
  listCurrentBaseRates(unit: Unit, workerIds: readonly UserId[]): Promise<BaseRate[]>;
  /** The caller holds the job's and the worker's locks. Gives the new row's id. */
  insertSpecialRate(unit: Unit, rate: NewSpecialRate): Promise<string>;
  /**
   * Every row of the job for the given workers, at most `BASE_RATE_WORKERS_MAX` of them, in one read;
   * one worker's rows are together, oldest first. `resolveRate` takes one worker's rows.
   */
  listSpecialRates(unit: Unit, jobId: JobId, workerIds: readonly UserId[]): Promise<SpecialRate[]>;
  /** One worker's rows on these jobs, one page of them, in one read; one job's together, oldest first. */
  listWorkerSpecialRates(unit: Unit, workerId: UserId, jobIds: readonly JobId[]): Promise<SpecialRate[]>;
  /**
   * False when a row has this id, or one of the requester's is already pending for the same target:
   * read by id again to tell which (§4.11).
   */
  insertRateRequest(unit: Unit, request: NewRateRequest): Promise<boolean>;
  /** False when no row was there to lock: the command then answers `404`. */
  lockRateRequest(unit: Unit, requestId: RequestId): Promise<boolean>;
  /** Whether any row of the company has this id, whoever's it is (§4.11). */
  hasRateRequestId(unit: Unit, requestId: RequestId): Promise<boolean>;
  findRateRequest(unit: Unit, scope: Scope, requestId: RequestId): Promise<RateRequestRecord | null>;
  /** Newest first. */
  listRateRequests(
    unit: Unit,
    scope: Scope,
    filter: { readonly status?: RequestStatus },
    after: RequestPosition | null,
    limit: number,
  ): Promise<RateRequestRecord[]>;
  /** A normal request is for the worker whatever the job; a special one for the job and worker. */
  hasPendingRateRequest(
    unit: Unit,
    scope: Scope,
    requestedBy: UserId,
    target: { readonly kind: RateRequestKind; readonly jobId: JobId; readonly workerId: UserId },
  ): Promise<boolean>;
  /** The job's pending requests, of both kinds, blocked ones included, in id order (§4.9). */
  listPendingRateRequestIds(unit: Unit, scope: Scope, jobId: JobId): Promise<RequestId[]>;
  /** For the limit of §4.13, which counts these with the cancellation requests; as theirs, after a lift. */
  listRateRequestTimes(unit: Unit, scope: Scope, requestedBy: UserId, since: Date): Promise<Date[]>;
  decideRateRequest(unit: Unit, scope: Scope, requestId: RequestId, decision: RateRequestDecision): Promise<void>;
}
