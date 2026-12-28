import type { FileOwnerState } from "./files";
import type {
  ExpenseCategory,
  IssueStatus,
  IssueType,
  ObservationType,
  Severity,
  SubmissionStatus,
  SubmissionType,
} from "./codes";
import type { CountedFile, CountedItem } from "./limits";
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
  /** A cost sent after its job was closed or cancelled (D-35). Required: a forgotten one is silent. */
  readonly arrivedLate: boolean;
  /** Whose work it is when the sender is not the author: a re-entry only (M3b2). */
  readonly workOf: string | null;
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
  /** The database's clock, which stamps the rows: an issue reads as closed against it. */
  readClock(unit: Unit): Promise<Date>;
  /** Takes the row `FOR NO KEY UPDATE` and reads it; null for no such issue of this company. */
  lockIssue(unit: Unit, issueId: string): Promise<StoredIssue | null>;
  /** One step of the lifecycle, with the stamp of the status it sets. */
  changeStatus(unit: Unit, issueId: string, change: IssueChange): Promise<StoredIssue>;
  /** Newest first. */
  listIssues(unit: Unit, filter: IssueFilter): Promise<readonly ListedIssue[]>;
  /** The expenses that name one of these issues, by submission id. */
  listExpenseLinks(unit: Unit, issueIds: readonly string[]): Promise<readonly ExpenseLink[]>;
}

export interface IssueChange {
  readonly to: Exclude<IssueStatus, "open">;
  readonly by: string;
  /** Written with `resolved` only. */
  readonly resolutionNote: string | null;
  /** Written with `closed` only. */
  readonly closeReason: string | null;
}

/** Where a page stopped: the time as text, to the microsecond, and the id. */
export interface IssuePosition {
  readonly createdAt: string;
  readonly issueId: string;
}

export interface IssueFilter {
  /** Only these jobs' issues; null for the whole company. */
  readonly jobIds: readonly string[] | null;
  /** The status as it reads at `now`. */
  readonly status: IssueStatus | null;
  readonly severity: Severity | null;
  readonly reporterId: string | null;
  readonly now: Date;
  readonly after: IssuePosition | null;
  readonly limit: number;
}

export interface ListedIssue extends StoredIssue {
  readonly position: string;
}

export interface ExpenseLink {
  readonly issueId: string;
  readonly submissionId: string;
  readonly jobId: string;
}

/** The files of one owner, by position and then id. Declarations are written with their owner. */
export interface FileRepository<Unit> {
  listForSubmission(unit: Unit, submissionId: string): Promise<readonly StoredFile[]>;
  listForIssue(unit: Unit, issueId: string): Promise<readonly StoredFile[]>;
  /** The files of these issues, each issue's by position and then id. */
  listForIssues(unit: Unit, issueIds: readonly string[]): Promise<readonly StoredFile[]>;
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
  /** One row for an account, job, day and limit, however many refusals follow. True when it is new. */
  recordNotice(unit: Unit, notice: Pick<LimitNotice, "noticeId" | "accountId" | "jobId" | "limitCode">): Promise<boolean>;
  /** Newest first. */
  listNotices(unit: Unit, limit: number): Promise<readonly LimitNotice[]>;
}

// Part 4.2's intake (§4.5, §4.15) and the sender's own lists (Q4-04, Q4-06).

/** What a repeated id and a lineage rule need of a submission's header. */
export interface StoredHeader {
  readonly submissionId: string;
  readonly type: SubmissionType;
  readonly jobId: string;
  readonly submitterId: string;
  readonly shiftId: string | null;
  readonly rejectedSubmissionRef: string | null;
}

export interface IntakeRepository<Unit> {
  /** The database's `clock_timestamp()`, read after the locks. */
  now(unit: Unit): Promise<Date>;
  findHeader(unit: Unit, submissionId: string): Promise<StoredHeader | null>;
  /** The shift's reports: whether one is live, and the latest rejected one. */
  reportsOfShift(unit: Unit, shiftId: string): Promise<{ readonly live: boolean; readonly latestRejected: string | null }>;
  /**
   * What counts towards the account's limits (§4.15) in the last 7 days, after `liftedAt`: its items,
   * a timesheet only when it follows another of its shift, and the files it declared itself.
   */
  countedFor(
    unit: Unit,
    accountId: string,
    liftedAt: Date | null,
  ): Promise<{ readonly items: readonly CountedItem[]; readonly files: readonly CountedFile[] }>;
}

/** A sort position: the time to the microsecond, as text, and the id. */
export interface Position {
  readonly at: string;
  readonly id: string;
}

export interface MySubmissionRow {
  readonly submissionId: string;
  readonly type: SubmissionType;
  readonly jobId: string;
  readonly shiftId: string | null;
  readonly status: SubmissionStatus;
  readonly openedAt: Date | null;
  readonly submittedAt: Date;
  readonly rejectedSubmissionRef: string | null;
  readonly rejectionReason: string | null;
  readonly position: Position;
}

export interface MyFilter {
  readonly type: SubmissionType | null;
  readonly status: SubmissionStatus | null;
  readonly jobId: string | null;
}

export interface MyTimesheet {
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly breakMinutes: number;
  readonly workedSeconds: number;
  readonly notes: string | null;
  readonly pmClosed: boolean;
}

/** The content of a page's rows, each type read with one set of statements. No money but an expense's own. */
export interface MyContents {
  readonly timesheets: ReadonlyMap<string, MyTimesheet>;
  readonly reports: ReadonlyMap<string, ReportContent>;
  readonly expenses: ReadonlyMap<string, ExpenseContent>;
  readonly files: ReadonlyMap<string, readonly StoredFile[]>;
}

export interface MyIssueRow extends Omit<StoredIssue, "status"> {
  readonly status: IssueStatus;
  readonly position: Position;
}

export interface MineRepository<Unit> {
  /** The actor's own rows, and rejected ones that are their work (`work_of`), newest first. */
  listSubmissions(
    unit: Unit,
    actorId: string,
    filter: MyFilter & { readonly submissionId?: string },
    after: Position | null,
    limit: number,
  ): Promise<readonly MySubmissionRow[]>;
  contentsOf(unit: Unit, rows: readonly MySubmissionRow[]): Promise<MyContents>;
  /** The actor's own, newest first. The status is read at `now`, as the answer's is. */
  listIssues(
    unit: Unit,
    actorId: string,
    filter: {
      readonly status: IssueStatus | null;
      readonly now: Date;
      readonly jobId: string | null;
      readonly issueId?: string;
    },
    after: Position | null,
    limit: number,
  ): Promise<readonly MyIssueRow[]>;
  filesOfIssues(unit: Unit, issueIds: readonly string[]): Promise<ReadonlyMap<string, readonly StoredFile[]>>;
}

// UC4-14, UC4-15 and Q4-07: a declared file with what it belongs to.

export interface OwnedFile {
  readonly file: StoredFile;
  /** The submitter of its submission, or the reporter of its problem. */
  readonly ownerId: string;
  readonly jobId: string;
  readonly owner: FileOwnerState;
}

export interface UploadRepository<Unit> {
  /** Null for no such file of this company. No lock. */
  findFile(unit: Unit, fileId: string): Promise<OwnedFile | null>;
  /** The submission or problem, then the file, both `FOR NO KEY UPDATE` (§4.12, levels 8 and 9). */
  lockFile(unit: Unit, file: StoredFile): Promise<void>;
  /** Names the checked object and stamps the arrival, once. */
  markArrived(unit: Unit, fileId: string, storageKey: string): Promise<void>;
}
