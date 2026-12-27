import { ForbiddenError, type UserAuthorityPort } from "../../../platform";
import { isUuid } from "../domain/user";
import { actorOf, type CoreDependencies } from "./context";

// The platform's question, "who is this signed-in user now?" (§4.9, Phase 0 §4.11.5). The platform
// wraps the refusal so that the caller's unit cannot commit.

const NO_SESSION = "00000000-0000-0000-0000-000000000000";

export function createUserAuthority(deps: Pick<CoreDependencies, "users" | "sessions">): UserAuthorityPort {
  return {
    async check(uow, userId, sessionId) {
      if (!isUuid(userId)) return null;
      // One statement, no lock, no cache.
      const found = await deps.sessions.readAuthority(uow, userId, isUuid(sessionId) ? sessionId : NO_SESSION);
      if (found === null) return null;
      const { status, role, sessionLive, lifecycleVersion } = found;
      return {
        status,
        role,
        session: lifecycleVersion === null ? null : { live: sessionLive, tenantLifecycleVersion: lifecycleVersion },
      };
    },

    async lockAndConfirm(uow, roles) {
      // Refuses an actor that is not a user, and a context with causation, before any SQL.
      const { userId, role } = actorOf(uow.context);
      await deps.users.lockUsers(uow, [userId]);
      // Read in a new statement, after the lock.
      const [facts] = await deps.users.readContexts(uow, [userId]);
      // The caller's rules were built from the context's role: a role changed since is refused, even
      // for another the list holds.
      if (facts === undefined || facts.status !== "active" || facts.role !== role || !roles.includes(facts.role)) {
        throw new ForbiddenError();
      }
    },
  };
}
