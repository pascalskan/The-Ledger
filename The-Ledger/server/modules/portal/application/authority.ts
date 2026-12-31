import type { PortalAuthorityPort, UnitOfWork } from "../../../platform";
import type { SessionRepository } from "../domain/repositories";
import type { Clients } from "./context";

// The platform's question, "who is this portal account now?" (PA6a-03, §4.3). No lock and no cache.
// Two statements: the client is Operational's, so it cannot be joined here. It is read second, so
// that a switch off committed between the two is seen.

const NO_SESSION = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPortalAuthority(deps: {
  readonly sessions: SessionRepository<UnitOfWork>;
  readonly clients: Clients;
}): PortalAuthorityPort {
  return {
    async check(uow, accountId, sessionId) {
      if (!UUID.test(accountId)) return null;
      const found = await deps.sessions.readAuthority(uow, accountId, UUID.test(sessionId) ? sessionId : NO_SESSION);
      if (found === null) return null;
      const { clientId, status, session } = found;
      if (session === null) return { clientId, session: null };
      const client = await deps.clients.read(uow, clientId);
      const live =
        session.open &&
        status === "active" &&
        client?.status === "active" &&
        client.switchOffs === session.clientSwitchOffs;
      return { clientId, session: { live, tenantLifecycleVersion: session.lifecycleVersion } };
    },
  };
}
