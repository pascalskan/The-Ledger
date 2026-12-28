import type { Scope } from "./access-policy";
import type { LiftId, UserId } from "./ids";

// Data access for the lifts of an account's limits (§4.15, D-41), under the rules at the head of
// `repositories.ts`. A lift is never changed or removed.

export interface NewLimitLift {
  readonly liftId: LiftId;
  /** The account lifted. */
  readonly userId: UserId;
  readonly liftedBy: UserId;
}

export interface LimitLiftRecord extends NewLimitLift {
  readonly liftedAt: Date;
}

export interface LimitLiftRepository<Unit> {
  /** False when the id is already a lift's. The time is the database's clock. */
  insertLift(unit: Unit, lift: NewLimitLift): Promise<boolean>;
  findLift(unit: Unit, scope: Scope, liftId: LiftId): Promise<LimitLiftRecord | null>;
  /**
   * When the account's limits were last lifted, or null. For other modules: this module's counts
   * compare inside their own statements, so that no time passes through a `Date`.
   */
  readLiftedAt(unit: Unit, scope: Scope, userId: UserId): Promise<Date | null>;
}
