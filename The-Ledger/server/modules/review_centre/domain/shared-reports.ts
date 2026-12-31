import type { ObservationType } from "./codes";
import type { ItemChange } from "./item-correction";

// What may leave this module for sharing with a client (Phase 6a §4.1, §4.5): approved reports only,
// their text and their arrived photos. No sender, worker, hours, materials, money, comments or place.
// A field named `internal…` is for the server alone. A report's own rows hold its job and no site or
// client: those are Operational's to say.

export interface ReportPhoto {
  readonly fileId: string;
  readonly contentType: "image/jpeg" | "image/png";
  readonly byteSize: number;
}

/** One approved report in the list of a job's, enough to choose it. */
export interface ApprovedReportSummary {
  readonly submissionId: string;
  readonly submittedAt: Date;
  /** The sender's own claim; null where none was sent. */
  readonly capturedAt: Date | null;
  readonly photos: readonly ReportPhoto[];
  /** `submittedAt` to the microsecond, for the next page's start. */
  readonly position: string;
}

export interface ReportPosition {
  readonly position: string;
  readonly submissionId: string;
}

export interface SharedObservation {
  readonly lineNo: number;
  readonly type: ObservationType;
  readonly description: string;
}

export interface ApprovedReportContent {
  readonly submissionId: string;
  readonly internalJobId: string;
  readonly submittedAt: Date;
  readonly capturedAt: Date | null;
  /** The last correction applied to the text here; 0 where there is none. */
  readonly correctionNo: number;
  readonly workSummary: string;
  readonly observations: readonly SharedObservation[];
  readonly photos: readonly ReportPhoto[];
}

export interface ApprovedReportPhoto extends ReportPhoto {
  readonly submissionId: string;
  readonly internalJobId: string;
  readonly internalStorageKey: string;
}

export interface ReportCorrectionNumber {
  readonly submissionId: string;
  readonly correctionNo: number;
}

/** A report as stored, with every change of its corrections, oldest first: one snapshot of both. */
export interface StoredApprovedReport extends ApprovedReportContent {
  readonly changes: readonly ItemChange[];
}

/** Every id arrives checked. Nothing that is not an approved report is ever answered. */
export interface SharedReportRepository<Unit> {
  listOfJob(unit: Unit, jobId: string, after: ReportPosition | null, limit: number): Promise<ApprovedReportSummary[]>;
  find(unit: Unit, submissionId: string): Promise<StoredApprovedReport | null>;
  findPhoto(unit: Unit, fileId: string): Promise<ApprovedReportPhoto | null>;
  lastCorrectionNumbers(unit: Unit, submissionIds: readonly string[]): Promise<ReportCorrectionNumber[]>;
}
