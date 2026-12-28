import type {
  ExpenseCategory,
  IssueStatus,
  IssueType,
  ObservationType,
  Severity,
  SubmissionStatus,
  SubmissionType,
} from "./codes";
import type { FirstHours } from "./review-flags";
import type { EnteredHours, NoticedLimit, Warned, WarningThreshold } from "./warnings";
import type { StoredFlags } from "./shift-timesheet";

// What the use cases need of the store. Rows are of the company of the unit's context.

/** A timesheet as made at shift end: header, facts and price. */
export interface NewTimesheet extends StoredFlags {
  readonly submissionId: string;
  readonly jobId: string;
  readonly workerId: string;
  readonly shiftId: string;
  readonly offlineQueued: boolean;
  readonly deviceId: string | null;
  readonly assignmentId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly breakMinutes: number;
  readonly workedSeconds: number;
  readonly notes: string | null;
  readonly pmClosed: boolean;
  readonly pmClosedBy: string | null;
  readonly pmCloseReason: string | null;
  readonly recordedBy: string;
  readonly startReceivedAt: Date;
  readonly endReceivedAt: Date;
  readonly removedAt: Date | null;
  /** Decimal text, frozen with the submission. */
  readonly rate: string;
  readonly rateCurrency: string;
  readonly rateSource: string;
  readonly rateSetBy: string;
  readonly requiresCeo: boolean;
}

export interface TimesheetRepository<Unit> {
  /**
   * Writes the header, the facts and the price: there is no way to write one without the others. All
   * the worked time is billable, and the database computes the value.
   */
  insertTimesheet(unit: Unit, timesheet: NewTimesheet): Promise<void>;
}

/** A submission of a job that keeps it from closing: waiting, or lost for good by closing. */
export interface UnsettledSubmission {
  readonly submissionId: string;
  readonly type: SubmissionType;
  /** True while it waits for review; false for a loss. */
  readonly pending: boolean;
}

export interface SubmissionRepository<Unit> {
  /** The pending rows and the losses of §4.9 step 3, oldest first, from one statement. No lock. */
  listUnsettled(unit: Unit, jobId: string): Promise<readonly UnsettledSubmission[]>;
}

// Part 4.2: reports, expenses, issues, their files and the limit notices. Insert and read only.

export type FilePurpose = "receipt" | "report_photo" | "qa_photo" | "issue_photo";

/** A file as declared with its submission or issue. A carried one comes with its key and its time. */
export interface NewFile {
  readonly fileId: string;
  readonly purpose: FilePurpose;
  readonly observationNo: number | null;
  readonly position: number;
  readonly contentType: string;
  readonly byteSize: number;
  readonly copiedFromFileId: string | null;
  readonly storageKey: string | null;
  readonly uploadedAt: Date | null;
}

export interface StoredFile extends NewFile {
  readonly submissionId: string | null;
  readonly issueId: string | null;
  readonly uploadedBy: string;
  readonly createdAt: Date;
}

/** What the sender states about a submission that is not a timesheet. */
export interface NewHeader {
  readonly submissionId: string;
  readonly jobId: string;
  readonly submitterId: string;
  readonly requiresCeo: boolean;
  readonly rejectedSubmissionRef: string | null;
  readonly capturedAt: Date | null;
  readonly offlineQueued: boolean;
  readonly deviceId: string | null;
}

export interface StockLine {
  readonly stockItemId: string;
  /** Decimal text. */
  readonly quantity: string;
  readonly unit: string;
  readonly notes: string | null;
}

export interface EquipmentLine {
  readonly assetId: string;
  readonly durationMinutes: number;
  readonly notes: string | null;
}

export interface Observation {
  readonly observationType: ObservationType;
  readonly description: string;
}

export interface ReportContent {
  readonly workSummary: string;
  /** In order: a line's number is its place, from 1. */
  readonly stockLines: readonly StockLine[];
  readonly equipmentLines: readonly EquipmentLine[];
  readonly observations: readonly Observation[];
}

export interface NewReport extends NewHeader, ReportContent {
  readonly shiftId: string;
  readonly files: readonly NewFile[];
}

export interface ExpenseContent {
  /** Decimal text. */
  readonly amount: string;
  readonly currency: string;
  readonly category: ExpenseCategory;
  /** A calendar date, `YYYY-MM-DD`. */
  readonly dateIncurred: string;
  readonly description: string;
  readonly billableToClient: boolean;
  readonly sourceIssueId: string | null;
  readonly assignmentRemovedAt: Date | null;
}

export interface NewExpense extends NewHeader, ExpenseContent {
  readonly files: readonly NewFile[];
}

export interface StoredExpense extends ExpenseContent {
  readonly receiptOverrideReason: string | null;
}

export interface NewIssue {
  readonly issueId: string;
  readonly jobId: string;
  readonly siteId: string;
  readonly reportedBy: string;
  readonly issueType: IssueType;
  readonly severity: Severity;
  readonly title: string;
  readonly description: string;
  readonly costRequest: boolean;
  readonly capturedAt: Date | null;
  readonly offlineQueued: boolean;
  readonly deviceId: string | null;
  readonly assignmentRemovedAt: Date | null;
  readonly files: readonly NewFile[];
}

export interface StoredIssue extends Omit<NewIssue, "files"> {
  readonly status: IssueStatus;
  readonly createdAt: Date;
  readonly acknowledgedAt: Date | null;
  readonly acknowledgedBy: string | null;
  readonly inProgressAt: Date | null;
  readonly inProgressBy: string | null;
  readonly resolvedAt: Date | null;
  readonly resolvedBy: string | null;
  readonly resolutionNote: string | null;
  readonly closedAt: Date | null;
  readonly closedBy: string | null;
  readonly closeReason: string | null;
}

/**
 * What an insert with its files did. `id_taken`: the row's id, or another uniqueness rule of the
 * header, refused it, and nothing was written. `file_id_taken`: the caller must roll its unit back.
 */
export type Inserted = "inserted" | "id_taken" | "file_id_taken";

export interface ReportRepository<Unit> {
  insertReport(unit: Unit, report: NewReport): Promise<Inserted>;
  findReport(unit: Unit, submissionId: string): Promise<ReportContent | null>;
}

export interface ExpenseRepository<Unit> {
  insertExpense(unit: Unit, expense: NewExpense): Promise<Inserted>;
  findExpense(unit: Unit, submissionId: string): Promise<StoredExpense | null>;
}

export interface IssueRepository<Unit> {
  insertIssue(unit: Unit, issue: NewIssue): Promise<Inserted>;
  findIssue(unit: Unit, issueId: string): Promise<StoredIssue | null>;
  /** The job's `open` safety and critical problems, oldest first (D-40). */
  listUnacknowledgedSerious(unit: Unit, jobId: string): Promise<readonly string[]>;
}

/** The files of one owner, by position and then id. Declarations are written with their owner. */
export interface FileRepository<Unit> {
  listForSubmission(unit: Unit, submissionId: string): Promise<readonly StoredFile[]>;
  listForIssue(unit: Unit, issueId: string): Promise<readonly StoredFile[]>;
}

export type LimitCode =
  | "items_day"
  | "items_week"
  | "job_items_day"
  | "job_items_week"
  | "files_day"
  | "files_week"
  | "bytes_day"
  | "bytes_week";

export interface LimitNotice {
  readonly noticeId: string;
  readonly accountId: string;
  readonly jobId: string;
  /** The UTC day of the refusal, `YYYY-MM-DD`. */
  readonly noticeDate: string;
  readonly limitCode: LimitCode;
  readonly firstHitAt: Date;
}

export interface LimitNoticeRepository<Unit> {
  /** One row for an account, job, day and limit, however many refusals follow. */
  recordNotice(unit: Unit, notice: Pick<LimitNotice, "noticeId" | "accountId" | "jobId" | "limitCode">): Promise<void>;
  /** Newest first. */
  listNotices(unit: Unit, limit: number): Promise<readonly LimitNotice[]>;
}

// Part 4.3: what a reviewer reads, and the writes of a decision.

/** A header as read. `position` is `submittedAt` in full, for a cursor. */
export interface SubmissionHeader {
  readonly submissionId: string;
  readonly type: SubmissionType;
  readonly jobId: string;
  readonly submitterId: string;
  readonly shiftId: string | null;
  readonly status: SubmissionStatus;
  readonly requiresCeo: boolean;
  readonly rejectedSubmissionRef: string | null;
  readonly capturedAt: Date | null;
  readonly offlineQueued: boolean;
  readonly submittedAt: Date;
  readonly position: string;
  readonly openedAt: Date | null;
  readonly openedBy: string | null;
  readonly decidedAt: Date | null;
  readonly decidedBy: string | null;
  readonly withdrawnAt: Date | null;
  readonly arrivedLate: boolean;
  readonly workOf: string | null;
  /** A timesheet of hours accepted late; else null. */
  readonly heldShiftId: string | null;
}

/** The rows of a list: of the company, or only those on the jobs of one or both lists. */
export type ListedJobs =
  | { readonly kind: "company" }
  | { readonly kind: "jobs"; readonly all: readonly string[]; readonly lateOnly: readonly string[] };

export interface SubmissionPage {
  readonly jobs: ListedJobs;
  readonly statuses: readonly SubmissionStatus[] | null;
  readonly type: SubmissionType | null;
  readonly jobId: string | null;
  readonly submitterId: string | null;
  readonly order: "oldest" | "newest";
  readonly after: { readonly position: string; readonly id: string } | null;
  readonly limit: number;
}

export interface ChainEntry {
  readonly submissionId: string;
  readonly jobId: string;
  readonly status: SubmissionStatus;
  readonly submittedAt: Date;
}

/** What a download needs of a file. */
export interface ReviewedFile {
  readonly submissionId: string | null;
  readonly issueId: string | null;
  readonly contentType: string;
  /** Null until the file has arrived. */
  readonly storageKey: string | null;
}

export interface ReviewRepository<Unit> {
  findFile(unit: Unit, fileId: string): Promise<ReviewedFile | null>;
  findHeader(unit: Unit, submissionId: string): Promise<SubmissionHeader | null>;
  /** `FOR NO KEY UPDATE` on the header, read after the job's lock (§4.12). */
  lockHeader(unit: Unit, submissionId: string): Promise<SubmissionHeader | null>;
  /** By `submittedAt` and then id. */
  listPage(unit: Unit, page: SubmissionPage): Promise<readonly SubmissionHeader[]>;
  /** The jobs of the company's pending late costs, each once. */
  listLateJobIds(unit: Unit): Promise<readonly string[]>;
  /** The submission with every entry it corrects and every entry that corrects it, oldest first. */
  listChain(unit: Unit, submissionId: string): Promise<readonly ChainEntry[]>;
  findRejectionReason(unit: Unit, submissionId: string): Promise<string | null>;
  markOpened(unit: Unit, submissionId: string, openedBy: string): Promise<void>;
  markRejected(unit: Unit, submissionId: string, decidedBy: string, reason: string): Promise<void>;
  markWithdrawn(unit: Unit, submissionId: string): Promise<void>;
  /** Of those given, the ones with a waiting submission they sent or whose work it is. No lock. */
  listSubmittersInReview(unit: Unit, userIds: readonly string[]): Promise<readonly string[]>;
}

/** What a reviewer is told of a timesheet's hours. No money: that is the pricing repository's. */
export interface TimesheetFacts {
  readonly submissionId: string;
  readonly workerId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly breakMinutes: number;
  readonly workedSeconds: number;
  readonly notes: string | null;
  readonly pmClosed: boolean;
  readonly pmClosedBy: string | null;
  readonly pmCloseReason: string | null;
  readonly recordedBy: string;
  readonly startReceivedAt: Date;
  readonly endReceivedAt: Date | null;
  readonly heldShiftId: string | null;
  readonly startsBeforeAssignment: boolean;
  readonly endsAfterRemoval: boolean;
  readonly endsAfterCompletion: boolean;
}

/** The latest timesheet of another shift of the same worker whose times intersect. */
export interface IntersectingShift {
  readonly submissionId: string;
  readonly jobId: string;
  readonly status: SubmissionStatus;
  readonly startedAt: Date;
  readonly endedAt: Date;
}

/** Another expense of the same job that one or more of the flags of §4.5 names. */
export interface RelatedExpense {
  readonly submissionId: string;
  readonly status: SubmissionStatus;
  readonly requiresCeo: boolean;
  readonly sameDay: boolean;
  readonly sameCost: boolean;
  readonly uncorrectedCeo: boolean;
}

export interface ReviewFactsRepository<Unit> {
  findTimesheet(unit: Unit, submissionId: string): Promise<TimesheetFacts | null>;
  /** The shift's first timesheet. */
  findFirstHours(unit: Unit, shiftId: string): Promise<FirstHours | null>;
  listIntersecting(unit: Unit, submissionId: string): Promise<readonly IntersectingShift[]>;
  listRelatedExpenses(unit: Unit, submissionId: string): Promise<readonly RelatedExpense[]>;
}

/** A timesheet's frozen price. Decimal text. */
export interface TimesheetPrice {
  readonly rate: string;
  readonly rateCurrency: string;
  readonly rateSource: string;
  readonly rateSetBy: string;
  readonly billableSeconds: number;
  readonly grossValue: string;
  readonly billableAdjustmentReason: string | null;
}

export interface PricingRepository<Unit> {
  findPrice(unit: Unit, submissionId: string): Promise<TimesheetPrice | null>;
}

/** What the queue's warnings are made of (§4.15): the last 7 days of the company's rows. No lock. */
export interface WarningRepository<Unit> {
  /** Accounts over the threshold on one job, counting submissions and problems. */
  listWarnedOnOneJob(unit: Unit, threshold: WarningThreshold): Promise<readonly Warned[]>;
  /** People with more timesheets than the threshold. */
  listWarnedTimesheets(unit: Unit, threshold: WarningThreshold): Promise<readonly Warned[]>;
  /** Managers who entered more hours than the threshold: first timesheets of a shift, not their own. */
  listWarnedHandEntries(unit: Unit, threshold: WarningThreshold): Promise<readonly Warned[]>;
  /** The limit notices of the last 7 days. */
  listNoticedLimits(unit: Unit): Promise<readonly NoticedLimit[]>;
  /** Who entered hours for the workers named, in the last 7 days. */
  listEnteredHours(unit: Unit, workerIds: readonly string[]): Promise<readonly EnteredHours[]>;
}
