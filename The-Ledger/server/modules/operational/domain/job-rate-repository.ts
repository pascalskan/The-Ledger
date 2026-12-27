import type { Scope } from "./access-policy";
import type { UserId } from "./ids";
import type { JobId } from "./job-ids";
import type { Rate } from "./rate";
import type { RequestPosition } from "./request-repositories";
import type { Decision, DecisionNote, RateRequestKind, RateRequestRecord, RequestId, RequestNote, RequestStatus } from "./requests";
import type { NewSpecialRate, SpecialRate } from "./special-rate";

// Part 3.2's half of the one way to money (§4.4): special rates and rate requests. It joins
// `RateRepository` in `rate-repository.ts` once part 3.1 is merged, under that file's import rules.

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
  readonly note: DecisionNote | null;
  /** The rate row an approval wrote or found: the one of the request's kind; else both null. */
  readonly rateId: string | null;
  readonly jobRateId: string | null;
}

export interface JobRateRepository<Unit> {
  /** The caller holds the job's and the worker's locks. Gives the new row's id. */
  insertSpecialRate(unit: Unit, rate: NewSpecialRate): Promise<string>;
  /**
   * Every row of the job for the given workers, at most `BASE_RATE_WORKERS_MAX` of them, in one read;
   * one worker's rows are together, oldest first. `resolveRate` takes one worker's rows.
   */
  listSpecialRates(unit: Unit, jobId: JobId, workerIds: readonly UserId[]): Promise<SpecialRate[]>;
  /**
   * False when a row has this id, or one of the requester's is already pending for the same target:
   * read by id again to tell which (§4.11).
   */
  insertRateRequest(unit: Unit, request: NewRateRequest): Promise<boolean>;
  lockRateRequest(unit: Unit, requestId: RequestId): Promise<void>;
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
  /** For the limit of §4.13, which counts these with the cancellation requests. */
  listRateRequestTimes(unit: Unit, scope: Scope, requestedBy: UserId, since: Date): Promise<Date[]>;
  decideRateRequest(unit: Unit, scope: Scope, requestId: RequestId, decision: RateRequestDecision): Promise<void>;
}
