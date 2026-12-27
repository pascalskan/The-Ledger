import type { ActorRole } from "./access-policy";
import type { UserId } from "./ids";
import { isOpenJob, type JobStatus } from "./job";
import type { JobId } from "./job-ids";
import { baseRateInForce, type BaseRate, type Rate } from "./rate";
import { RefusalError } from "./refusals";

// The special rate of a job and a worker (§3.5, D-26), and the rate that prices their work. It
// belongs to the pair, not to an assignment. Rows are only added; a row with no rate removes it.

export interface SpecialRate {
  readonly jobRateId: string;
  readonly jobId: JobId;
  readonly workerId: UserId;
  /** Null: the special rate was removed. */
  readonly rate: Rate | null;
  readonly currency: string;
  readonly setBy: UserId;
  readonly setAtMicros: bigint;
  readonly seq: bigint;
}

export interface NewSpecialRate {
  readonly jobId: JobId;
  readonly workerId: UserId;
  readonly rate: Rate | null;
  readonly setBy: UserId;
}

function requireOnePair(rows: readonly SpecialRate[]): void {
  if (rows.some((row) => row.jobId !== rows[0]!.jobId || row.workerId !== rows[0]!.workerId)) {
    throw new Error("The special rates given are of more than one job or worker");
  }
}

/**
 * The newest row set at or before the moment, or null. Unlike a base rate, no row applies before it
 * was set. "Newest" is `baseRateInForce`'s (`rate.ts`), which reads only the worker and the order of
 * a row, so the rows go through it as they are: only those already set, so that its first-row rule
 * cannot apply.
 */
function newestSpecial(rows: readonly SpecialRate[], atMicros: bigint): SpecialRate | null {
  requireOnePair(rows);
  const set = rows.filter((row) => row.setAtMicros <= atMicros);
  return baseRateInForce(set as unknown as readonly BaseRate[], atMicros) as unknown as SpecialRate | null;
}

/** The latest row of the job and worker, a removal included: what a change is compared with. */
export function latestSpecialRate(rows: readonly SpecialRate[]): SpecialRate | null {
  const last = rows.reduce((max, row) => (row.setAtMicros > max ? row.setAtMicros : max), BigInt(0));
  return newestSpecial(rows, last);
}

export type RateSource = "worker_profile" | "job_assignment_override";

export interface ResolvedRate {
  readonly rate: Rate;
  readonly currency: string;
  readonly source: RateSource;
  readonly setBy: UserId;
}

/**
 * The rate of a job and worker at a moment (§3.5): the special rate if one is in force, else the
 * base rate. A newest row that removes the special rate gives the base rate, never an older special
 * one. Null only if there is neither, which a worker with a profile cannot be.
 */
export function resolveRate(
  baseRates: readonly BaseRate[],
  specialRates: readonly SpecialRate[],
  atMicros: bigint,
): ResolvedRate | null {
  if (baseRates.length > 0 && specialRates.length > 0 && baseRates[0]!.workerId !== specialRates[0]!.workerId) {
    throw new Error("The base and special rates given are of different workers");
  }
  const special = newestSpecial(specialRates, atMicros);
  if (special !== null && special.rate !== null) {
    return { rate: special.rate, currency: special.currency, source: "job_assignment_override", setBy: special.setBy };
  }
  const base = baseRateInForce(baseRates, atMicros);
  if (base === null) return null;
  return { rate: base.rate, currency: base.currency, source: "worker_profile", setBy: base.setBy };
}

/**
 * Whether setting `requested` (null removes) changes the special rate. It is compared with the job
 * and worker's own special rows only, never with the base rate, or the answer would reveal it (§3.5).
 */
export function changesSpecialRate(latest: SpecialRate | null, requested: Rate | null): boolean {
  const held = latest?.rate ?? null;
  if (held === null || requested === null) return held !== requested;
  return !held.equals(requested);
}

/** UC3-27. */
export function planSpecialRate(
  role: ActorRole | null,
  jobStatus: JobStatus,
  facts: {
    readonly ownPay: boolean;
    readonly assignmentIsCurrent: boolean;
    readonly latest: SpecialRate | null;
    readonly requested: Rate | null;
  },
): { readonly changed: boolean } {
  if (role !== "ceo") throw new RefusalError("FORBIDDEN");
  if (facts.ownPay) throw new RefusalError("OWN_PAY");
  if (!changesSpecialRate(facts.latest, facts.requested)) return { changed: false };
  if (!isOpenJob(jobStatus)) throw new RefusalError("JOB_NOT_OPEN");
  if (!facts.assignmentIsCurrent) throw new RefusalError("NOT_ASSIGNED");
  return { changed: true };
}
