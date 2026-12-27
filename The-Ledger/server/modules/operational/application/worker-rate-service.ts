import { NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { AUDIT_TYPES } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { parseUserId, type UserId } from "../domain/ids";
import { Rate, RATE_CURRENCY } from "../domain/rate";
import type { RateRepository } from "../domain/rate-repository";
import type { WorkerProfileRecord } from "../domain/records";
import { parseClassification, ProfileLabel } from "../domain/worker";
import { actorWith, CEO_ONLY, command, type Actor, type OperationalDependencies } from "./context";
import { createWorkerBody, fieldsOf, rateBody } from "./inputs";
import type { WorkerView, WorkerViews } from "./worker-view";

// UC3-12 and 14: a worker's profile with its first rate, and later base rates. The CEO only. Rates are
// only ever added, and appear in the audit values of `worker_rate_changed` and nowhere else.

/**
 * Adds a base rate and records it, after the profile's insert or lock: the CEO's own change, or the
 * approval of a request (§4.13). The new row's id.
 */
export async function writeBaseRate(
  rates: RateRepository<UnitOfWork>,
  uow: UnitOfWork,
  change: { workerId: UserId; rate: Rate; previous: Rate | null; setBy: UserId; requestId?: string },
): Promise<string> {
  const { workerId, rate, previous, setBy, requestId } = change;
  const rateId = await rates.insertBaseRate(uow, { workerId, rate, setBy });
  await uow.audit.append({
    entryType: AUDIT_TYPES.workerRateChanged,
    sourceObjectType: "WorkerProfile",
    sourceObjectId: workerId,
    ...(previous === null ? {} : { previousValue: { rate: previous.value, currency: RATE_CURRENCY } }),
    newValue: { rate: rate.value, currency: RATE_CURRENCY },
    ...(requestId === undefined ? {} : { metadata: { rateRequestId: requestId } }),
  });
  return rateId;
}

export function createWorkerRateUseCases(
  deps: OperationalDependencies,
  rates: RateRepository<UnitOfWork>,
  views: WorkerViews,
) {
  const rateInForce = async (uow: UnitOfWork, workerId: UserId) => {
    const [current] = await rates.listCurrentBaseRates(uow, [workerId]);
    if (current === undefined) throw new Error("A worker profile has no rate");
    return current.rate;
  };

  /** `rate` is the one now in force, which every command here has just read or written. */
  const viewOf = async (uow: UnitOfWork, actor: Actor, workerId: UserId, rate: Rate): Promise<WorkerView> => {
    const profile = await deps.workers.findWorkerProfile(uow, actor.scope, workerId);
    if (profile === null) throw new Error("The profile just written cannot be read");
    return (await views(uow, actor, [profile], { rate, currency: RATE_CURRENCY }))[0]!;
  };

  const setRate = (uow: UnitOfWork, actor: Actor, workerId: UserId, rate: Rate, previous: Rate | null) =>
    writeBaseRate(rates, uow, { workerId, rate, previous, setBy: actor.userId });

  return {
    async createWorkerProfile(
      context: ExecutionContext,
      input: unknown,
    ): Promise<{ readonly worker: WorkerView; readonly created: boolean }> {
      const actor = actorWith(context, CEO_ONLY);
      const fields = fieldsOf(createWorkerBody, input);
      const profile = {
        userId: parseUserId("userId", fields.userId),
        classification: parseClassification(fields.classification),
        profileLabel: fields.profileLabel == null ? null : new ProfileLabel(fields.profileLabel),
        createdBy: actor.userId,
      };
      const rate = new Rate(fields.rate);
      return command(deps, context, CEO_ONLY, async (uow) => {
        const find = () => deps.workers.findWorkerProfile(uow, actor.scope, profile.userId);
        /** §4.11: a repeat has the creator, and the classification and rate now held. */
        const repeat = async (found: WorkerProfileRecord) => {
          const same =
            found.createdBy === actor.userId &&
            found.classification === profile.classification &&
            (await rateInForce(uow, found.userId)).equals(rate);
          if (!same) throw new RefusedError("PROFILE_EXISTS");
          return { worker: await viewOf(uow, actor, found.userId, rate), created: false };
        };
        const existing = await find();
        if (existing !== null) return repeat(existing);

        const user = await deps.users.getUserContext(uow, profile.userId);
        if (user === null) throw new NotFoundError();
        if (user.role !== "worker" || user.status === "deactivated") throw new RefusedError("NOT_ELIGIBLE");

        // The insert is the arbiter between two creations; no lock comes before it (UC3-12).
        if (!(await deps.workers.insertWorkerProfile(uow, profile))) {
          const row = await find();
          if (row === null) throw new Error("The profile that was there cannot be read");
          return repeat(row);
        }
        await uow.audit.append({
          entryType: AUDIT_TYPES.workerCreated,
          sourceObjectType: "WorkerProfile",
          sourceObjectId: profile.userId,
          newValue: { classification: profile.classification },
        });
        await setRate(uow, actor, profile.userId, rate, null);
        return { worker: await viewOf(uow, actor, profile.userId, rate), created: true };
      });
    },

    async setBaseRate(context: ExecutionContext, id: unknown, input: unknown): Promise<WorkerView> {
      const actor = actorWith(context, CEO_ONLY);
      const workerId = parseUserId("userId", id);
      const rate = new Rate(fieldsOf(rateBody, input).rate);
      return command(deps, context, CEO_ONLY, async (uow) => {
        if (!(await deps.workers.lockWorkerProfile(uow, workerId, "no_key_update"))) throw new NotFoundError();
        const profile = await deps.workers.findWorkerProfile(uow, actor.scope, workerId);
        if (profile === null) throw new NotFoundError();
        // Nobody acts on their own pay (§4.5).
        if (workerId === actor.userId) throw new RefusedError("OWN_PAY");
        const previous = await rateInForce(uow, workerId);
        if (!previous.equals(rate)) await setRate(uow, actor, workerId, rate, previous);
        return viewOf(uow, actor, workerId, rate);
      });
    },
  };
}

export type WorkerRateUseCases = ReturnType<typeof createWorkerRateUseCases>;
