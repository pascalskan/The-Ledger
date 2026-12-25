import type { ModuleRegistration } from "../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "./domain/catalogue";

// The tenant module's public surface (Phase 1 spec §4.5). `admin.ts` is deliberately not part of it.

const registrations = (types: Readonly<Record<string, string>>) =>
  Object.values(types).map((type) => ({ type, jobRequired: false }));

export const tenantModule: ModuleRegistration = {
  name: "tenant",
  auditEntryTypes: registrations(AUDIT_TYPES),
  producesEvents: registrations(EVENT_TYPES),
};
