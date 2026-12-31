import type { UnitOfWork } from "../../../platform";
import { correctedValue } from "../domain/item-correction";
import type {
  ApprovedReportContent,
  ApprovedReportPhoto,
  ApprovedReportSummary,
  ReportCorrectionNumber,
  ReportPosition,
  SharedReportRepository,
  StoredApprovedReport,
} from "../domain/shared-reports";
import { reviewerOf } from "./review-context";

// The public reads for sharing approved reports with a client (Phase 6a §4.5), called inside the
// portal's units for a CEO or a PM in person: which PM may share is the caller's rule. An id that is
// no UUID, another company's, or of anything but an approved report answers as one that names nothing.

/** The most rows of one page: one more than the platform's largest, to see whether there is more. */
const PAGE_MAX = 201;
const IDS_MAX = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** As the repository writes a position. */
const POSITION = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;

/** A moment that exists: 30 February would be refused by the database, not here. */
function isMoment(position: string): boolean {
  if (!POSITION.test(position) || position.startsWith("0000")) return false;
  const toMilliseconds = position.slice(0, 23);
  const parsed = new Date(`${toMilliseconds}Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(toMilliseconds);
}

export interface SharedReportDependencies {
  readonly shared: SharedReportRepository<UnitOfWork>;
}

export interface ReportPage {
  readonly after: ReportPosition | null;
  /** From 1 to 201. */
  readonly limit: number;
}

/** The report's text as its corrections leave it (§4.16a). */
function corrected({ changes, ...report }: StoredApprovedReport): ApprovedReportContent {
  const text = (field: string, lineNo: number | null, stored: string) =>
    correctedValue(changes, field, lineNo, stored) as string;
  return {
    ...report,
    workSummary: text("workSummary", null, report.workSummary),
    observations: report.observations.map((o) => ({
      lineNo: o.lineNo,
      type: text("observations.type", o.lineNo, o.type) as typeof o.type,
      description: text("observations.description", o.lineNo, o.description),
    })),
  };
}

export function createSharedReports(deps: SharedReportDependencies) {
  return Object.freeze({
    /** The job's approved reports, the latest sent first. */
    async listApprovedReports(
      uow: UnitOfWork,
      jobId: string,
      { after, limit }: ReportPage,
    ): Promise<ApprovedReportSummary[]> {
      reviewerOf(uow.context);
      if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX) throw new Error("Ask for 1 to 201 rows");
      if (after !== null && !(UUID.test(after.submissionId) && isMoment(after.position))) {
        throw new Error("A page starts after a report's position and id");
      }
      return UUID.test(jobId) ? deps.shared.listOfJob(uow, jobId, after, limit) : [];
    },

    async getApprovedReport(uow: UnitOfWork, submissionId: string): Promise<ApprovedReportContent | null> {
      reviewerOf(uow.context);
      if (!UUID.test(submissionId)) return null;
      const stored = await deps.shared.find(uow, submissionId);
      return stored === null ? null : corrected(stored);
    },

    async getApprovedReportPhoto(uow: UnitOfWork, fileId: string): Promise<ApprovedReportPhoto | null> {
      reviewerOf(uow.context);
      return UUID.test(fileId) ? deps.shared.findPhoto(uow, fileId) : null;
    },

    /** Those of the ids that are approved reports; the rest are absent. */
    async getReportCorrectionNumbers(
      uow: UnitOfWork,
      submissionIds: readonly string[],
    ): Promise<ReportCorrectionNumber[]> {
      reviewerOf(uow.context);
      if (submissionIds.length > IDS_MAX) throw new Error("Ask for at most 200 reports at a time");
      const ids = submissionIds.filter((id) => UUID.test(id));
      return ids.length === 0 ? [] : deps.shared.lastCorrectionNumbers(uow, ids);
    },
  });
}
