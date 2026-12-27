import { ForbiddenError, type ExecutionContext } from "../../../platform";
import type { SignInFacts } from "../domain/records";
import { actorOf } from "./context";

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
