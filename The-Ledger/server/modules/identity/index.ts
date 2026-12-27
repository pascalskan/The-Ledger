import type { ModuleRegistration } from "../../platform";
import { archivedEquipmentPort, archivedWorkPort } from "./application/ports";
import { identitySubscribers } from "./application/subscribers";
import { createWorkerDependencies } from "./dependencies";
import { AUDIT_TYPES, EVENT_TYPES } from "./domain/catalogue";

// The identity module's public surface (Phase 2 spec §4.10). Not in the registry yet.

const registrations = (types: Readonly<Record<string, string>>) =>
  Object.values(types).map((type) => ({ type, jobRequired: false }));

/** A function, so that later phases can pass options (§4.10, §4.14). */
export function createIdentityModule(): ModuleRegistration {
  return {
    name: "identity",
    auditEntryTypes: registrations(AUDIT_TYPES),
    producesEvents: registrations(EVENT_TYPES),
    optionalPorts: [archivedWorkPort, archivedEquipmentPort],
    capabilities: ["auth", "email"],
    subscribers: (deps) => identitySubscribers(createWorkerDependencies(deps)),
  };
}
