import { ForbiddenError, type ExecutionContext } from "../../../platform";
import { RefusedError } from "../domain/errors";
import type { SignInFacts } from "../domain/records";
import { actorOf, type IdentityDependencies } from "./context";

// Authority first (§5.2): the context, then the acting user's own row.

export function ceoOf(context: ExecutionContext) {
  const actor = actorOf(context);
  if (actor.role !== "ceo") throw new ForbiddenError();
  return actor;
}

export function activeCeo(facts: SignInFacts | null): SignInFacts {
  if (facts === null || facts.status !== "active" || facts.role !== "ceo") throw new ForbiddenError();
  return facts;
}

/** §6.4's line for a refused invitation or account, written once the unit has rolled back. */
export async function noteInvitationLimit<T>(deps: IdentityDependencies, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof RefusedError && (error.code === "INVITATION_LIMIT" || error.code === "ACCOUNT_LIMIT")) {
      deps.limitedLog("link_limit_reached");
    }
    throw error;
  }
}
