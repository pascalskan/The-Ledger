import { z } from "zod";
import type { EventEnvelope, UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import type { WorkerDependencies } from "./context";

// §7: the portal sessions made before a company was suspended or terminated are marked revoked.
// The version check of every request already refuses them, so this only keeps the record.

const payload = z.object({ lifecycleVersion: z.number().int().positive() });

export async function revokeTenantSessions(
  deps: WorkerDependencies,
  event: EventEnvelope,
  uow: UnitOfWork,
): Promise<void> {
  // The event's version, not the company's now: a session made since a reactivation survives.
  const { lifecycleVersion } = payload.parse(event.payload);
  const reason = event.eventType === "TenantTerminated" ? "tenant_terminated" : "tenant_suspended";
  const count = await deps.sessions.revokeStale(uow, lifecycleVersion, reason, await deps.accounts.readNow(uow));
  if (count === 0) return;
  await uow.audit.append({
    entryType: AUDIT_CATALOGUE.sessionsEnded.type,
    sourceObjectType: "Company",
    sourceObjectId: event.companyId,
    metadata: { count, lifecycleVersion },
  });
}
