import type { FileOwnerState } from "./files";
import type { ItemChange } from "./item-correction";
import type { Lineage } from "./correction";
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
import type { FirstHours } from "./review-flags";
import type { EnteredHours, NoticedLimit, Warned, WarningThreshold } from "./warnings";
import type { StoredFlags } from "./shift-timesheet";

// What the use cases need of the store. Rows are of the company of the unit's context.

/** A timesheet as made at shift end: header, facts and price. */
export interface NewTimesheet extends StoredFlags {
  /** The held record that these are accepted from: late hours only (§4.7). Required, not to be forgotten. */
  readonly heldShiftId: string | null;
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
  readonly endReceivedAt: Date | null;
  readonly removedAt: Date | null;
  readonly rejectedSubmissionRef: string | null;
  readonly capturedAt: Date | null;
  /** Decimal text, frozen with the submission. */
  readonly rate: string;
  readonly rateCurrency: string;
  readonly rateSource: string;
  readonly rateSetBy: string;
  readonly requiresCeo: boolean;
}

/** An approved timesheet of the same worker whose time meets another's (§4.7). */
export interface ApprovedOverlap {
  readonly submissionId: string;
  readonly jobId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
}

export interface WorkerTimeRepository<Unit> {
  /** Held to the end of the unit. After the job's lock and before any submission's. */
  lockWorkerTime(unit: Unit, workerId: string): Promise<void>;
  /** Of that timesheet's worker, by start. Throws for a submission that is no timesheet. */
  findApprovedOverlaps(unit: Unit, submissionId: string): Promise<readonly ApprovedOverlap[]>;
  /** Those of the timesheets whose hours the actor typed or closed. Throws for an unknown one. */
  findEnteredByActor(unit: Unit, actorId: string, submissionIds: readonly string[]): Promise<readonly string[]>;
}

/** The facts of the shift that a correction copies from the submission it replaces (§4.5). */
export type CopiedShiftFacts = Pick<
  NewTimesheet,
  | "assignmentId"
  | "startedAt"
  | "endedAt"
  | "pmClosed"
  | "pmClosedBy"
  | "pmCloseReason"
  | "recordedBy"
  | "startReceivedAt"
  | "endReceivedAt"
  | "removedAt"
  | "startsBeforeAssignment"
  | "endsAfterRemoval"
  | "endsAfterCompletion"
>;

export interface TimesheetRepository<Unit> {
  /**
   * Writes the header, the facts and the price: there is no way to write one without the others. All
   * the worked time is billable, and the database computes the value. False when the id or another
   * uniqueness rule refused the header: nothing is written then.
   */
  insertTimesheet(unit: Unit, timesheet: NewTimesheet): Promise<boolean>;
  findShiftFacts(unit: Unit, submissionId: string): Promise<CopiedShiftFacts | null>;
}

/** A submission of a job that keeps it from closing: waiting, or lost for good by closing. */
export interface UnsettledSubmission {
  readonly submissionId: string;
  readonly type: SubmissionType;
  /** True while it waits for review; false for a loss. */
  readonly pending: boolean;
  /** `pending_review`, or the `rejected` or `withdrawn` of a loss: closing lists the two apart. */
  readonly status: SubmissionStatus;
}

export interface SubmissionRepository<Unit> {
  /** The pending rows and the losses of §4.9 step 5, oldest first, from one statement. No lock. */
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
  /** A cost added without a worker (§4.5a). Required: a forgotten one is a worker's cost. */
  readonly isDirect: boolean;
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
  /** Why a direct cost was added; null for every other. */
  readonly directReason: string | null;
  readonly files: readonly NewFile[];
}

export interface StoredExpense extends ExpenseContent {
  readonly receiptOverrideReason: string | null;
  readonly directReason: string | null;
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
  /** Why a cost was approved without its receipt. Written while the row still waits. */
  setReceiptOverride(unit: Unit, submissionId: string, reason: string): Promise<void>;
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
  /**
   * Those of these files that came from this sender: the file, or the one its chain of carried copies
   * ends at, is of a submission they sent (§4.16).
   */
  fromSender(unit: Unit, fileIds: readonly string[], senderId: string): Promise<ReadonlySet<string>>;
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

export interface NewLimitNotice {
  readonly noticeId: string;
  readonly accountId: string;
  readonly jobId: string;
  readonly limitCode: LimitCode;
}

export interface LimitNoticeRepository<Unit> {
  /** One row for an account, job, day and limit, however many refusals follow. True when it is new. */
  recordNotice(unit: Unit, notice: NewLimitNotice): Promise<boolean>;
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
  readonly isDirect: boolean;
}

export interface IntakeRepository<Unit> {
  /** The database's `clock_timestamp()`, read after the locks. */
  now(unit: Unit): Promise<Date>;
  findHeader(unit: Unit, submissionId: string): Promise<StoredHeader | null>;
  /** The shift's submissions of one type. */
  lineageOfShift(unit: Unit, shiftId: string, type: "timesheet" | "report"): Promise<Lineage>;
  /** Whether a correction of this submission that was not withdrawn is stored. */
  hasCorrection(unit: Unit, submissionId: string): Promise<boolean>;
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
  readonly submitterId: string;
  /** Whose work it is: the sender, or the departed person a manager entered it for. */
  readonly authorId: string;
  readonly openedBy: string | null;
  readonly isDirect: boolean;
}

export const lineageKey = (shiftId: string, type: SubmissionType): string => `${shiftId}:${type}`;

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
  /** As sent: the reviewer's override reason is not the sender's to see. */
  readonly expenses: ReadonlyMap<string, Omit<StoredExpense, "receiptOverrideReason">>;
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
  /**
   * For a page's rows: the lineage of each shift, by `lineageKey`, and which rows have a correction
   * that was not withdrawn. Read by set.
   */
  correctionFacts(
    unit: Unit,
    rows: readonly MySubmissionRow[],
  ): Promise<{ readonly lineages: ReadonlyMap<string, Lineage>; readonly corrected: ReadonlySet<string> }>;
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
  /** Of a submission, also whose work it is where its sender entered another's (§4.16). */
  readonly owner:
    | Extract<FileOwnerState, { readonly kind: "issue" }>
    | (Extract<FileOwnerState, { readonly kind: "submission" }> & { readonly workOf: string | null });
}

export interface UploadRepository<Unit> {
  /** Null for no such file of this company. No lock. */
  findFile(unit: Unit, fileId: string): Promise<OwnedFile | null>;
  /** The submission or problem, then the file, both `FOR NO KEY UPDATE` (§4.12, levels 8 and 9). */
  lockFile(unit: Unit, file: StoredFile): Promise<void>;
  /** Names the checked object and stamps the arrival, once. */
  markArrived(unit: Unit, fileId: string, storageKey: string): Promise<void>;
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
  /** A cost a manager added without a worker; `submitterId` is who added it. */
  readonly isDirect: boolean;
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

/** What a handler of the effects port may rely on (§4.7). */
export interface ApprovedHere {
  readonly submissionId: string;
  readonly type: SubmissionType;
  readonly jobId: string;
  /** The author: `work_of` where set, else the sender. Null for a direct cost: it has no worker. */
  readonly workerId: string | null;
  readonly approvedBy: string;
  readonly approvedAt: Date;
  readonly arrivedLate: boolean;
  readonly isDirect: boolean;
}

export interface ReviewRepository<Unit> {
  findFile(unit: Unit, fileId: string): Promise<ReviewedFile | null>;
  findHeader(unit: Unit, submissionId: string): Promise<SubmissionHeader | null>;
  /** `FOR NO KEY UPDATE` on the header, read after the job's lock (§4.12). */
  lockHeader(unit: Unit, submissionId: string): Promise<SubmissionHeader | null>;
  /** By `submittedAt` and then id. */
  listPage(unit: Unit, page: SubmissionPage): Promise<readonly SubmissionHeader[]>;
  /** These of the company's rows, oldest first. */
  listHeaders(unit: Unit, submissionIds: readonly string[]): Promise<readonly SubmissionHeader[]>;
  /** The jobs of the company's pending late costs, each once. */
  listLateJobIds(unit: Unit): Promise<readonly string[]>;
  /** The submission with every entry it corrects and every entry that corrects it, oldest first. */
  listChain(unit: Unit, submissionId: string): Promise<readonly ChainEntry[]>;
  findRejectionReason(unit: Unit, submissionId: string): Promise<string | null>;
  markOpened(unit: Unit, submissionId: string, openedBy: string): Promise<void>;
  markRejected(unit: Unit, submissionId: string, decidedBy: string, reason: string): Promise<void>;
  markWithdrawn(unit: Unit, submissionId: string): Promise<void>;
  /** Approved by this actor at `at`, or now for null. Answers the time of the decision. */
  markApproved(unit: Unit, submissionId: string, decidedBy: string, at: Date | null): Promise<Date>;
  /** The row only if this actor approved it in this unit of work, else null. */
  findApprovedHere(unit: Unit, submissionId: string, actorId: string): Promise<ApprovedHere | null>;
  /** Of those given, the ones with a waiting submission they sent or whose work it is. No lock. */
  listSubmittersInReview(unit: Unit, userIds: readonly string[]): Promise<readonly string[]>;
}

export interface NewItemCorrection {
  readonly correctionId: string;
  readonly submissionId: string;
  readonly correctionNo: number;
  readonly correctedBy: string;
  readonly reason: string;
  readonly changes: readonly ItemChange[];
}

export interface StoredItemCorrection extends NewItemCorrection {
  readonly correctedAt: Date;
}

export interface ItemCorrectionRepository<Unit> {
  find(unit: Unit, correctionId: string): Promise<StoredItemCorrection | null>;
  /** By `correctionNo`. */
  listOf(unit: Unit, submissionId: string): Promise<readonly StoredItemCorrection[]>;
  /** By set: an item with none is absent. */
  countOf(unit: Unit, submissionIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** False where the company has the id already: nothing is written then, and no error is raised. */
  insert(unit: Unit, correction: NewItemCorrection): Promise<boolean>;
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
  // The rest by set: one statement for the rows named, and an id with nothing to tell is absent.
  findTimesheets(unit: Unit, submissionIds: readonly string[]): Promise<ReadonlyMap<string, TimesheetFacts>>;
  /** Each shift's first timesheet, by shift id. */
  findFirstHours(unit: Unit, shiftIds: readonly string[]): Promise<ReadonlyMap<string, FirstHours>>;
  listIntersecting(
    unit: Unit,
    submissionIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly IntersectingShift[]>>;
  listRelatedExpenses(
    unit: Unit,
    submissionIds: readonly string[],
    options?: { readonly sameAuthorOnly?: boolean },
  ): Promise<ReadonlyMap<string, readonly RelatedExpense[]>>;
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
  /** Bills less than was worked, at approval. Pay and the value stay those of the hours worked (D-47). */
  adjustBillable(unit: Unit, submissionId: string, billableSeconds: number, reason: string): Promise<void>;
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
