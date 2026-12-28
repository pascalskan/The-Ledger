import { Router } from "express";
import { bind, userAuthorityPort, type ModuleRegistration } from "../../platform";
import { pendingSubmissionsPort, shiftEndedPort } from "../operational";
import { createFilesRouter } from "./api/files-router";
import { createIssueRouter } from "./api/issue-router";
import { createReviewRouter } from "./api/review-router";
import { createSubmitterRouter } from "./api/submitter-router";
import type { UsageCatalogue } from "./application/usage-catalogue";
import {
  createFileDependencies,
  createPendingSubmissionsProvider,
  createReviewDependencies,
  createShiftEndedProvider,
} from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// The Review Centre's public surface (Phase 4 spec §4.8).

export type {
  DescribedUsage,
  ResolvedAsset,
  ResolvedStock,
  StockLocationSuggestion,
  UsageCatalogue,
  UsageQuery,
} from "./application/usage-catalogue";

export interface ReviewCentreOptions {
  /** The catalogue and register (§4.6). Without one no stock item or asset is known. */
  readonly usageCatalogue?: UsageCatalogue;
}

export function createReviewCentreModule(options: ReviewCentreOptions = {}): ModuleRegistration {
  return {
    name: "review_centre",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    requiresPorts: [userAuthorityPort],
    apiRouters: {
      "/review-centre": (deps) => {
        // A port can be taken only while the routers are built, so this is done inside the factory.
        const shared = createReviewDependencies(deps, options.usageCatalogue);
        return Router().use(
          createSubmitterRouter(deps, shared),
          createFilesRouter(deps, createFileDependencies(deps, shared)),
          createIssueRouter(deps, shared),
          createReviewRouter(deps, shared),
        );
      },
    },
    providesPorts: [
      bind(shiftEndedPort, createShiftEndedProvider),
      bind(pendingSubmissionsPort, createPendingSubmissionsProvider),
    ],
  };
}
