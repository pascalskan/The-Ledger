import type { Subscriber } from "../../../platform";
import { EVENT_CATALOGUE } from "../domain/catalogue";
import type { WorkerDependencies } from "./context";
import { sendPortalLink } from "./delivery";
import { revokeTenantSessions } from "./tenant-sessions";

// §7: the events the portal acts on. Neither depends on the order they arrive in.

export function portalSubscribers(deps: WorkerDependencies): readonly Subscriber[] {
  return [
    {
      name: "portal.sendLink",
      eventTypes: [EVENT_CATALOGUE.passwordLinkRequested.type],
      tenantStatusPolicy: "active_only",
      handle: (event, uow) => sendPortalLink(deps, event, uow),
    },
    {
      name: "portal.revokeTenantSessions",
      eventTypes: ["TenantSuspended", "TenantTerminated"],
      tenantStatusPolicy: "any",
      handle: (event, uow) => revokeTenantSessions(deps, event, uow),
    },
  ];
}
