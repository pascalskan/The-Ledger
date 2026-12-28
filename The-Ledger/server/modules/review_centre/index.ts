import { bind, type ModuleRegistration } from "../../platform";
import { pendingSubmissionsPort, shiftEndedPort } from "../operational";
import { createPendingSubmissionsProvider, createShiftEndedProvider } from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// The Review Centre's public surface (Phase 4 spec §4.9).

export function createReviewCentreModule(): ModuleRegistration {
  return {
    name: "review_centre",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    providesPorts: [
      bind(shiftEndedPort, createShiftEndedProvider),
      bind(pendingSubmissionsPort, createPendingSubmissionsProvider),
    ],
  };
}
