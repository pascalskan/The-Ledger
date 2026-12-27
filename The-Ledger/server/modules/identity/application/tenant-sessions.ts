import { z } from "zod";
import type { EventEnvelope, UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import type { CoreDependencies } from "./context";

// UC2-20: the sessions made before a company was suspended or terminated are marked revoked. The
// version checks already refuse them, so this only keeps the record.

const payload = z.object({ lifecycleVersion: z.number().int().positive() });

export async function revokeTenantSessions(
  deps: CoreDependencies,
  event: EventEnvelope,
  uow: UnitOfWork,
): Promise<void> {
  // The event's version, not the company's now: a session made since a reactivation survives.
  const { lifecycleVersion } = payload.parse(event.payload);
  const reason = event.eventType === "TenantTerminated" ? "tenant_terminated" : "tenant_suspended";
  const count = await deps.sessions.revokeStaleSessions(uow, lifecycleVersion, reason, await deps.users.readNow(uow));
  if (count === 0) return;
  const source = { sourceObjectType: "Company", sourceObjectId: event.companyId };
  await uow.audit.append({ entryType: AUDIT_TYPES.tenantSessionsRevoked, ...source, metadata: { count, lifecycleVersion } });
  await uow.events.record({
    eventType: EVENT_TYPES.sessionRevoked,
    ...source,
    payload: { userId: null, sessionId: null, reason, count },
  });
}
