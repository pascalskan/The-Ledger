import { bind, userAuthorityPort, type ModuleRegistration } from "../../platform";
import { ceoReentryPort } from "../identity";
import { approvalEffectsPort, unfinishedCorrectionsPort } from "../review_centre";
import { addPayrollRoutes } from "./api/payroll-router";
import { createRecordRouter } from "./api/record-router";
import { createEffectsProvider, createUnfinishedCorrections } from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import { createCommands, createPayroll, createReads } from "./read-dependencies";

// The Financial Normalization module's public surface (Phase 5 spec §4.12): its registration and
// nothing else. No command and no read is exported.

export function createFinancialNormalizationModule(): ModuleRegistration {
  return {
    name: "financial_normalization",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    providesPorts: [
      bind(approvalEffectsPort, createEffectsProvider),
      bind(unfinishedCorrectionsPort, createUnfinishedCorrections),
    ],
    // The CEO's password and code again, for an export (§4.15).
    requiresPorts: [userAuthorityPort, ceoReentryPort],
    apiRouters: {
      "/financial": (deps) => {
        const reads = createReads(deps);
        const router = createRecordRouter(deps, reads, createCommands(deps, reads));
        const payroll = createPayroll(deps);
        addPayrollRoutes(deps, router, payroll.reads, payroll.commands);
        return router;
      },
    },
  };
}
