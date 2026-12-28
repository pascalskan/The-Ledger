import { z } from "zod";
import { NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { ceoReentryBounds, type ApiRequest, type CeoReentry } from "../../identity";
import { AUDIT_TYPES } from "../domain/catalogue";
import { parseLiftId, parseUserId } from "../domain/ids";
import type { LimitLiftRecord, LimitLiftRepository, NewLimitLift } from "../domain/lift-repository";
import { RefusedError } from "../domain/errors";
import { actorWith, CEO_ONLY, command, type Actor, type OperationalDependencies } from "./context";
import { fieldsOf } from "./inputs";
import { personRefs, type PersonRef } from "./people";

// UC3-46: the CEO lifts every submission limit of one account (§4.15, D-41), with their password and
// an authenticator code again. Neither value is kept, logged, audited or put in an event.

/** The two values are optional here, so that a missing one is Identity's refusal and not a `400`. */
const liftBody = z.strictObject({
  liftId: z.string(),
  userId: z.string(),
  currentPassword: ceoReentryBounds.currentPassword,
  code: ceoReentryBounds.code,
});

export interface LimitLiftView {
  readonly liftId: string;
  readonly userId: string;
  readonly liftedBy: PersonRef;
  readonly liftedAt: Date;
}

export interface LimitLiftAnswer {
  readonly lift: LimitLiftView;
  /** False for a repeat. */
  readonly created: boolean;
}

export function createLimitLiftUseCases(
  deps: OperationalDependencies,
  lifts: LimitLiftRepository<UnitOfWork>,
  reentry: CeoReentry,
) {
  async function view(uow: UnitOfWork, row: LimitLiftRecord, created: boolean): Promise<LimitLiftAnswer> {
    const person = await personRefs(deps.users, uow, [row.liftedBy]);
    const { liftId, userId, liftedAt } = row;
    return { lift: { liftId, userId, liftedBy: person(row.liftedBy), liftedAt }, created };
  }

  /** The answer to a lift already made, or null: the id of another account's or CEO's lift is in use. */
  async function repeat(uow: UnitOfWork, actor: Actor, sent: NewLimitLift): Promise<LimitLiftAnswer | null> {
    const found = await lifts.findLift(uow, actor.scope, sent.liftId);
    if (found === null) return null;
    if (found.userId !== sent.userId || found.liftedBy !== sent.liftedBy) throw new RefusedError("ID_IN_USE");
    return view(uow, found, false);
  }

  return Object.freeze({
    /**
     * Phase 5 §4.15's order: a short unit, the comparison with no unit open, then the writing unit.
     * The one `context` serves both, as the proof is of the request it was made in.
     */
    async liftLimits(context: ExecutionContext, req: ApiRequest, input: unknown): Promise<LimitLiftAnswer> {
      const actor = actorWith(context, CEO_ONLY);
      // Copied before the comparison, which drops the request's body.
      const { currentPassword, code, ...ids } = fieldsOf(liftBody, input);
      const sent: NewLimitLift = {
        liftId: parseLiftId(ids.liftId),
        userId: parseUserId("userId", ids.userId),
        liftedBy: actor.userId,
      };

      const first = await command(deps, context, CEO_ONLY, async (uow) => {
        const answered = await repeat(uow, actor, sent);
        if (answered !== null) return { answered };
        // Any account of the company, in any status.
        if ((await deps.users.getUserContext(uow, sent.userId)) === null) throw new NotFoundError();
        return { prepared: await reentry.prepare(uow) };
      });
      if (first.answered !== undefined) return first.answered;
      const proof = await first.prepared.compare(req, { currentPassword, code });

      // The actor's row is locked first: `confirm` takes no lock of its own.
      return command(deps, context, CEO_ONLY, async (uow) => {
        await reentry.confirm(uow, proof);
        const answered = await repeat(uow, actor, sent);
        if (answered !== null) return answered;
        const inserted = await lifts.insertLift(uow, sent);
        // Not inserted: another CEO's unit, which this one did not wait for, took the id.
        if (!inserted) {
          const taken = await repeat(uow, actor, sent);
          if (taken !== null) return taken;
        }
        const row = await lifts.findLift(uow, actor.scope, sent.liftId);
        if (row === null) throw new Error("The lift just written cannot be read");
        await uow.audit.append({
          entryType: AUDIT_TYPES.submissionLimitLifted,
          sourceObjectType: "User",
          sourceObjectId: row.userId,
          newValue: { liftId: row.liftId },
        });
        return view(uow, row, true);
      });
    },
  });
}

export type LimitLiftUseCases = ReturnType<typeof createLimitLiftUseCases>;
