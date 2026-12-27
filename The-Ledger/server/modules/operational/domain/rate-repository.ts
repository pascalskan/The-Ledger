import type { UserId } from "./ids";
import type { BaseRate, Rate } from "./rate";

// The one way to the pay rates (§4.4). Only the files that section names may import this one, type
// imports included: no worker query is handed it. Rows are only added.

/** One page of workers. */
export const BASE_RATE_WORKERS_MAX = 200;

export interface NewBaseRate {
  readonly workerId: UserId;
  readonly rate: Rate;
  readonly setBy: UserId;
}

export interface RateRepository<Unit> {
  /** The new row's id. The caller holds the worker's lock, or has just inserted the profile (§3.5). */
  insertBaseRate(unit: Unit, rate: NewBaseRate): Promise<string>;
  /**
   * Every row of the given workers, at most `BASE_RATE_WORKERS_MAX` of them, in one read. Rows of
   * one worker are together, oldest first; a worker with no row has none. `baseRateInForce` takes
   * one worker's rows.
   */
  listBaseRates(unit: Unit, workerIds: readonly UserId[]): Promise<BaseRate[]>;
  /**
   * The row in force now of each of those workers, the newest by `set_at` and then `seq`; a worker with
   * no row has none. The same bound.
   */
  listCurrentBaseRates(unit: Unit, workerIds: readonly UserId[]): Promise<BaseRate[]>;
}
