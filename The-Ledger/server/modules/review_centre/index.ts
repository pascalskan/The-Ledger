import { Router } from "express";
import { bind, userAuthorityPort, type ModuleRegistration, type UnitOfWork } from "../../platform";
import { jobClosurePort, pendingSubmissionsPort, shiftEndedPort } from "../operational";
import { createAdvisoryRouter } from "./api/advisory-router";
import { createClosureRouter } from "./api/closure-router";
import { createFilesRouter } from "./api/files-router";
import { createIssueRouter } from "./api/issue-router";
import { createReviewRouter } from "./api/review-router";
import { createSubmitterRouter } from "./api/submitter-router";
import { approvalEffectsPort } from "./application/approval-effects";
import { createReadApprovalForEffects } from "./application/approval-read";
import { unfinishedAssetsPort } from "./application/unfinished-assets";
import { unfinishedCorrectionsPort } from "./application/unfinished-corrections";
import { usageCataloguePort, type UsageCatalogue } from "./application/usage-catalogue";
import {
  createClosureUseCases,
  createAdvisory,
  createFileDependencies,
  createPendingSubmissionsProvider,
  createReviewDependencies,
  createReviewUseCases,
  createShiftEndedProvider,
  createTimesheetCorrection,
  publicReads,
  sharedReports,
} from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import { reviewRepository } from "./infrastructure/review-repository";

// The Review Centre's public surface (Phase 4 spec §4.8).

export { usageCataloguePort };
export type {
  DescribedUsage,
  NamedLocationRefusal,
  NamedLocations,
  ResolvedAsset,
  ResolvedStock,
  StockLocationSuggestion,
  UsageCatalogue,
  UsageQuery,
} from "./application/usage-catalogue";

export { approvalEffectsPort, unfinishedAssetsPort, unfinishedCorrectionsPort };
export type { UnfinishedAsset, UnfinishedAssets } from "./application/unfinished-assets";
export type { UnfinishedCorrection, UnfinishedCorrections } from "./application/unfinished-corrections";
export { ApprovalRefused } from "./application/effects-answers";
export type { ApprovedHere } from "./domain/repositories";
export type {
  AppliedReport,
  ApprovalEffects,
  ApprovedExpense,
  ApprovedReport,
  ApprovedSubmission,
  ApprovedTimesheet,
  FinancialRecordRef,
} from "./application/approval-effects";

/** For a handler of the port: the approval this unit made, or an error (§4.7). */
export const readApprovalForEffects = createReadApprovalForEffects(reviewRepository);

/** For Phase 5 (§4.7). */
export const { lockWorkerTime, findApprovedOverlaps, findEnteredByActor, isOnlyCeoForCorrection } = publicReads;

/** Approved reports and their arrived photos, for sharing with a client (Phase 6a §4.5). */
export const { listApprovedReports, getApprovedReport, getApprovedReportPhoto, getReportCorrectionNumbers } =
  sharedReports;
export type {
  ApprovedReportContent,
  ApprovedReportPhoto,
  ApprovedReportSummary,
  ReportCorrectionNumber,
  ReportPhoto,
  ReportPosition,
  SharedObservation,
} from "./domain/shared-reports";
export type { ReportPage } from "./application/shared-reports";

/** Of the users given, those with a submission waiting that they sent or whose work it is. No lock. */
export const submittersInReview = (uow: UnitOfWork, userIds: readonly string[]) =>
  reviewRepository.listSubmittersInReview(uow, userIds);

export interface ReviewCentreOptions {
  /** A catalogue and register of a test's own (§4.6). Without it `usageCataloguePort` is required. */
  readonly usageCatalogue?: UsageCatalogue;
  /** On unless a test turns it off: with no provider of the approval port, approval is refused. */
  readonly requireApprovalEffects?: boolean;
  /** Set from Phase 4a: start-up then fails without a provider of the equipment still on a job. */
  readonly requireUnfinishedAssets?: boolean;
  /** Set from Phase 5: start-up then fails without a provider of the corrections still waiting. */
  readonly requireUnfinishedCorrections?: boolean;
}

export function createReviewCentreModule(options: ReviewCentreOptions = {}): ModuleRegistration {
  const ownCatalogue = options.usageCatalogue;
  const ports = [
    // With a catalogue of the test's own the port is still listed, so that Inventory may be registered beside it.
    { token: usageCataloguePort, required: ownCatalogue === undefined },
    { token: approvalEffectsPort, required: options.requireApprovalEffects !== false },
    { token: unfinishedAssetsPort, required: options.requireUnfinishedAssets === true },
    { token: unfinishedCorrectionsPort, required: options.requireUnfinishedCorrections === true },
  ];
  return {
    name: "review_centre",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    requiresPorts: [userAuthorityPort, jobClosurePort, ...ports.filter((port) => port.required).map((port) => port.token)],
    optionalPorts: ports.filter((port) => !port.required).map((port) => port.token),
    apiRouters: {
      "/review-centre": (deps) => {
        // A port can be taken only while the routers are built, so this is done inside the factory.
        const shared = createReviewDependencies(deps, ownCatalogue ?? deps.ports.get(usageCataloguePort));
        const review = createReviewUseCases(deps, shared);
        return Router().use(
          createSubmitterRouter(deps, shared, createTimesheetCorrection(shared)),
          createFilesRouter(deps, createFileDependencies(deps, shared)),
          createIssueRouter(deps, shared),
          createReviewRouter(deps, review),
          createClosureRouter(deps, createClosureUseCases(deps, shared, review.reads)),
          createAdvisoryRouter(deps, createAdvisory(shared, review.reads)),
        );
      },
    },
    providesPorts: [
      bind(shiftEndedPort, createShiftEndedProvider, { uses: [userAuthorityPort, approvalEffectsPort] }),
      bind(pendingSubmissionsPort, createPendingSubmissionsProvider),
    ],
  };
}
