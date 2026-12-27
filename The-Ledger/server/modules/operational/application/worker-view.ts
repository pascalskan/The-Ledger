import type { UnitOfWork } from "../../../platform";
import type { BaseRate } from "../domain/rate";
import type { RateRepository } from "../domain/rate-repository";
import type { WorkerProfileRecord } from "../domain/records";
import type { Classification } from "../domain/worker";
import type { Actor, OperationalDependencies } from "./context";
import { personRefs } from "./people";

// The Worker view (§6.3), one of the files that may name the pay rates (§4.4). A CEO's view carries
// the base rate; a PM's path reads no rate and its view has no key for one.

export interface WorkerView {
  readonly userId: string;
  readonly displayName: string;
  readonly archived: boolean;
  readonly profileLabel: string | null;
  readonly classification: Classification;
  /** A CEO's only, both of them. */
  readonly baseRate?: string;
  readonly rateCurrency?: string;
}

/** What a view shows of the rate in force. */
export type RateNow = Pick<BaseRate, "rate" | "currency">;

async function baseRates(
  rates: RateRepository<UnitOfWork>,
  uow: UnitOfWork,
  profiles: readonly WorkerProfileRecord[],
): Promise<(userId: string) => RateNow> {
  const found = await rates.listCurrentBaseRates(uow, profiles.map((profile) => profile.userId));
  const byWorker = new Map<string, RateNow>(found.map((rate) => [rate.workerId, rate]));
  return (userId) => {
    const rate = byWorker.get(userId);
    // A profile is created with its first rate, in one unit (§3.5).
    if (rate === undefined) throw new Error("A worker profile has no rate");
    return rate;
  };
}

/** For at most one page of profiles. A command that already holds a profile's rate passes it. */
export function createWorkerViews(deps: OperationalDependencies, rates: RateRepository<UnitOfWork>) {
  return async (
    uow: UnitOfWork,
    actor: Actor,
    profiles: readonly WorkerProfileRecord[],
    known?: RateNow,
  ): Promise<WorkerView[]> => {
    const person = await personRefs(deps.users, uow, profiles.map((profile) => profile.userId));
    const rateOf =
      actor.role !== "ceo" ? null : known === undefined ? await baseRates(rates, uow, profiles) : () => known;
    return profiles.map((profile) => {
      const view = {
        ...person(profile.userId),
        profileLabel: profile.profileLabel,
        classification: profile.classification,
      };
      if (rateOf === null) return view;
      const rate = rateOf(profile.userId);
      return { ...view, baseRate: rate.rate.value, rateCurrency: rate.currency };
    });
  };
}

export type WorkerViews = ReturnType<typeof createWorkerViews>;
