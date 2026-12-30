import { bind, type ModuleRegistration } from "../../platform";
import { approvalEffectsPort } from "../review_centre";
import { createEffectsProvider } from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// The Financial Normalization module's public surface (Phase 5 spec §4.12): its registration and
// nothing else. No command and no read is exported.

export function createFinancialNormalizationModule(): ModuleRegistration {
  return {
    name: "financial_normalization",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    providesPorts: [bind(approvalEffectsPort, createEffectsProvider)],
  };
}
