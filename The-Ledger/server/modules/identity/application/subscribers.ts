import type { Subscriber } from "../../../platform";
import { EVENT_TYPES } from "../domain/catalogue";
import type { WorkerDependencies } from "./context";
import { sendPasswordLink } from "./delivery";
import { revokeTenantSessions } from "./tenant-sessions";

// §7.2: the two events Identity acts on. Neither depends on the order they arrive in.

export function identitySubscribers(deps: WorkerDependencies): readonly Subscriber[] {
  return [
    {
      name: "identity.sendPasswordLink",
      eventTypes: [EVENT_TYPES.passwordLinkRequested],
      tenantStatusPolicy: "active_only",
      handle: (event, uow) => sendPasswordLink(deps, event, uow),
    },
    {
      name: "identity.revokeTenantSessions",
      eventTypes: ["TenantSuspended", "TenantTerminated"],
      tenantStatusPolicy: "any",
      handle: (event, uow) => revokeTenantSessions(deps, event, uow),
    },
  ];
}
