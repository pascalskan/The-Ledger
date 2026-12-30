import type { ExecutionContext, FileContentType, FileStorage, UnitOfWork } from "../../../platform";
import type { getJobContext, getJobContexts, getShiftRecord, listManagedJobIds } from "../../operational";
import { inReviewerScope, needsOpen, seesTimesheetPrice } from "../domain/access-policy";
import { canDecide } from "../domain/approval-policy";
import type { SubmissionStatus, SubmissionType } from "../domain/codes";
import { RefusedError } from "../domain/errors";
import type {
  ChainEntry,
  ItemCorrectionRepository,
  ListedJobs,
  PricingRepository,
  StoredFile,
  SubmissionHeader,
} from "../domain/repositories";
import { flagsForViewer } from "../domain/review-flags";
import type { ReviewDependencies } from "./context";
import { correctionView, type ItemCorrectionView } from "./item-correction";
import { listAccountNotices } from "./limit-notices";
import { canReenterNow } from "./re-entry";
import { personRefs, type PersonRef } from "./people";
import { rowsToDecide, reviewerOf, type ManagedHeader, type ReviewActor } from "./review-context";
import { flagsAndToken, gatherExpense, gatherReport, gatherTimesheet, jobsOf, managedAmong } from "./submission-facts";

// What a CEO or a PM reads of submissions (§5.5, §6.3): one unit, no lock, no write. The price of a
// timesheet is read here and only for a viewer who may see it (§4.4).

/** The jobs a PM's queue is drawn from: those still running. */
const OPEN_JOBS = ["scheduled", "active", "pending_closure"] as const;

// The codes a route checks a request and an answer against: `api/` does not read `domain/`.
export { SUBMISSION_FLAGS, SUBMISSION_STATUSES, SUBMISSION_TYPES, type SubmissionType } from "../domain/codes";

export interface ReviewReadDependencies extends ReviewDependencies {
  readonly pricing: Pick<PricingRepository<UnitOfWork>, "findPrice">;
  readonly storage: Pick<FileStorage, "signDownload">;
  readonly corrections: Pick<ItemCorrectionRepository<UnitOfWork>, "listOf" | "countOf">;
  /** Whether the approval port is provided. */
  readonly approvalAvailable: boolean;
}

export interface ListFilters {
  readonly type: SubmissionType | null;
  readonly jobId: string | null;
  readonly submitterId: string | null;
  readonly after: { readonly position: string; readonly id: string } | null;
  readonly limit: number;
}

export interface JobRef {
  readonly jobId: string;
  readonly title: string;
}

/** A row as the rules and the answers take it, before the people are named. */
interface Listed {
  readonly header: SubmissionHeader;
  readonly job: JobRef;
  readonly canDecide: boolean;
  readonly correctionCount: number;
}

/** What every answer about a submission starts with (§6.3). */
export interface SubmissionEntry {
  readonly submissionId: string;
  readonly type: SubmissionType;
  readonly job: JobRef;
  readonly submitter: PersonRef;
  /** A cost added without a worker: `submitter` is who added it. */
  readonly isDirect: boolean;
  readonly enteredFor: PersonRef | null;
  readonly submittedAt: Date;
  readonly status: SubmissionStatus;
  readonly requiresCeo: boolean;
  readonly arrivedLate: boolean;
  readonly opened: boolean;
  readonly isCorrection: boolean;
}

/** An account that sends or enters unusually much, or has met a limit, with the jobs concerned. */
export interface LimitNoticeView {
  readonly account: PersonRef;
  readonly jobs: readonly JobRef[];
  readonly warning: boolean;
  readonly limits: readonly string[];
  readonly handEntries: boolean;
  readonly enteredBy: readonly PersonRef[];
}

export interface QueueItem extends SubmissionEntry {
  readonly canDecide: boolean;
}

export interface Summary extends SubmissionEntry {
  readonly decidedAt: Date | null;
  readonly decidedBy: PersonRef | null;
  readonly correctionCount: number;
}

/** One row of a list with its place in the order. */
export interface Placed<Item> {
  readonly key: { readonly position: string; readonly id: string };
  readonly item: Item;
}

export interface FileView {
  readonly fileId: string;
  readonly purpose: string;
  readonly position: number;
  readonly observationNo: number | null;
  readonly contentType: string;
  readonly byteSize: number;
  readonly arrived: boolean;
}

export type SubmissionDetail = Summary &
  (
    | { readonly openRequired: true; readonly canDecide: true }
    | ({
        readonly openRequired: false;
        readonly canDecide: boolean;
        readonly canApprove: boolean;
        readonly canReenter: boolean;
        readonly reviewToken: string;
        readonly openedBy: PersonRef | null;
        readonly capturedAt: Date | null;
        readonly offlineQueued: boolean;
        readonly flags: unknown[];
        readonly rejectionReason: string | null;
        readonly corrections: readonly ItemCorrectionView[];
        readonly chain: readonly {
          readonly submissionId: string;
          readonly status: SubmissionStatus;
          readonly submittedAt: Date;
          readonly correctionCount: number;
        }[];
        readonly chainHasHidden: boolean;
      } & Record<string, unknown>)
  );

/** The ids of the people a type's own fields name, and those fields once they are named. */
interface Content {
  readonly people: readonly (string | null)[];
  readonly fields: (person: (userId: string) => PersonRef) => Record<string, unknown>;
}

const fileView = (file: StoredFile): FileView => ({
  fileId: file.fileId,
  purpose: file.purpose,
  position: file.position,
  observationNo: file.observationNo,
  contentType: file.contentType,
  byteSize: file.byteSize,
  arrived: file.uploadedAt !== null,
});

export function createReviewReads(deps: ReviewReadDependencies) {
  /** The jobs of a PM's pending set (§5.5): those running, and those with a late cost waiting. */
  async function pendingJobs(uow: UnitOfWork, actor: ReviewActor): Promise<ListedJobs> {
    if (actor.role === "ceo") return { kind: "company" };
    const running = await deps.jobs.listManagedJobIds(uow, actor.userId, OPEN_JOBS);
    const known = new Set(running);
    const late = (await deps.reviews.listLateJobIds(uow)).filter((id) => !known.has(id));
    const lateOnly = await managedAmong(deps.jobs, uow, actor.userId, late);
    return { kind: "jobs", all: running, lateOnly };
  }

  async function listed(
    uow: UnitOfWork,
    actor: ReviewActor,
    headers: readonly SubmissionHeader[],
  ): Promise<Listed[]> {
    const jobs = await jobsOf(
      deps.jobs,
      uow,
      headers.map((header) => header.jobId),
    );
    const managed: ManagedHeader[] = headers.map((header) => ({
      header,
      managerId: jobs.get(header.jobId)!.assignedPmId,
    }));
    const rows = await rowsToDecide(deps.users, uow, actor, managed);
    // Only a decided item has any.
    const decided = headers.filter((header) => header.decidedAt !== null).map((header) => header.submissionId);
    const counts = await deps.corrections.countOf(uow, decided);
    return managed.map(({ header }, i) => ({
      header,
      job: { jobId: header.jobId, title: jobs.get(header.jobId)!.title },
      canDecide: canDecide(actor, rows[i]!),
      correctionCount: counts.get(header.submissionId) ?? 0,
    }));
  }

  async function list(
    uow: UnitOfWork,
    actor: ReviewActor,
    jobs: ListedJobs,
    statuses: readonly SubmissionStatus[] | null,
    order: "oldest" | "newest",
    filters: ListFilters,
  ): Promise<Listed[]> {
    const headers = await deps.reviews.listPage(uow, { ...filters, jobs, statuses, order, limit: filters.limit + 1 });
    return listed(uow, actor, headers);
  }

  /** The submission in the viewer's scope, of the type asked for, or 404. */
  async function inScope(uow: UnitOfWork, actor: ReviewActor, header: SubmissionHeader | null, type: SubmissionType) {
    if (header === null || header.type !== type) throw new RefusedError("NOT_FOUND");
    const job = await deps.jobs.getJobContext(uow, header.jobId);
    if (job === null || !inReviewerScope(actor, job.assignedPmId)) throw new RefusedError("NOT_FOUND");
    return job;
  }

  async function timesheetParts(uow: UnitOfWork, actor: ReviewActor, header: SubmissionHeader) {
    const gathered = await gatherTimesheet(deps, uow, header);
    const { facts } = gathered;
    const { first } = gathered.flagFacts.timesheet;
    const pricing = seesTimesheetPrice(actor, header)
      ? await deps.pricing.findPrice(uow, header.submissionId)
      : null;
    const content: Content = {
      people: [facts.recordedBy, facts.pmClosedBy, pricing?.rateSetBy ?? null],
      fields: (person) => ({
        shiftId: header.shiftId,
        startedAt: facts.startedAt,
        endedAt: facts.endedAt,
        breakMinutes: facts.breakMinutes,
        workedSeconds: facts.workedSeconds,
        // What the hours were before, where this row is not the shift's first.
        firstHours:
          first.submissionId === header.submissionId
            ? null
            : { submissionId: first.submissionId, workedSeconds: first.workedSeconds, breakMinutes: first.breakMinutes },
        notes: facts.notes,
        pmClosed: facts.pmClosed,
        pmClosedBy: facts.pmClosedBy === null ? null : person(facts.pmClosedBy),
        pmCloseReason: facts.pmCloseReason,
        recordedBy: person(facts.recordedBy),
        startReceivedAt: facts.startReceivedAt,
        endReceivedAt: facts.endReceivedAt,
        pricing: pricing === null ? null : { ...pricing, rateSetBy: person(pricing.rateSetBy) },
        heldShiftId: facts.heldShiftId,
      }),
    };
    return { ...gathered, content };
  }

  async function reportParts(uow: UnitOfWork, header: SubmissionHeader) {
    const gathered = await gatherReport(deps, uow, header);
    const { report, shift, workerId, stockItemIds, described, files } = gathered;
    const locations = await deps.usageCatalogue.suggestStockLocations(uow, { jobId: header.jobId, workerId, stockItemIds });
    const stock = new Map(described.stock.map((item) => [item.id, item]));
    const assets = new Map(described.assets.map((asset) => [asset.id, asset]));
    const suggested = new Map(locations.map(({ stockItemId, ...location }) => [stockItemId, location]));
    const photos = files.map(fileView);
    const fields = {
      shiftId: header.shiftId,
      shiftStartedAt: shift.startedAt,
      shiftEndedAt: shift.endedAt,
      workSummary: report.workSummary,
      stockLines: report.stockLines.map((line, i) => {
        const item = stock.get(line.stockItemId)!;
        return {
          lineNo: i + 1,
          stockItemId: line.stockItemId,
          name: item.name,
          unit: line.unit,
          status: item.status,
          quantity: line.quantity,
          notes: line.notes,
          suggestedLocation: suggested.get(line.stockItemId) ?? null,
        };
      }),
      equipmentLines: report.equipmentLines.map((line, i) => {
        const asset = assets.get(line.assetId)!;
        return {
          lineNo: i + 1,
          assetId: line.assetId,
          name: asset.name,
          status: asset.status,
          durationMinutes: line.durationMinutes,
          notes: line.notes,
        };
      }),
      observations: report.observations.map((observation, i) => ({
        observationNo: i + 1,
        type: observation.observationType,
        description: observation.description,
        photos: photos.filter((photo) => photo.observationNo === i + 1),
      })),
      photos: photos.filter((photo) => photo.purpose === "report_photo"),
    };
    const content: Content = { people: [], fields: () => fields };
    return { ...gathered, content };
  }

  async function expenseParts(uow: UnitOfWork, header: SubmissionHeader) {
    const gathered = await gatherExpense(deps, uow, header);
    const { expense, receipt } = gathered;
    const content: Content = {
      people: [],
      fields: () => ({ ...expense, receipt: receipt === null ? null : fileView(receipt) }),
    };
    return { ...gathered, content };
  }

  const summaryOf = (row: Listed, person: (userId: string) => PersonRef): Summary => {
    const { header } = row;
    return {
      ...entryOf(row, person),
      decidedAt: header.decidedAt,
      decidedBy: header.decidedBy === null ? null : person(header.decidedBy),
      correctionCount: row.correctionCount,
    };
  };

  const entryOf = ({ header, job }: Listed, person: (userId: string) => PersonRef): SubmissionEntry => ({
    submissionId: header.submissionId,
    type: header.type,
    job,
    submitter: person(header.submitterId),
    isDirect: header.isDirect,
    enteredFor: header.workOf === null ? null : person(header.workOf),
    submittedAt: header.submittedAt,
    status: header.status,
    requiresCeo: header.requiresCeo,
    arrivedLate: header.arrivedLate,
    opened: header.openedAt !== null,
    isCorrection: header.rejectedSubmissionRef !== null,
  });

  const namedIn = (rows: readonly Listed[]) =>
    rows.flatMap(({ header }) => [header.submitterId, header.workOf, header.decidedBy]);

  /**
   * The detail of one submission for a viewer in scope (§4.2): a summary and no more to a possible
   * decider who has not opened it, else everything. `open` and `reject` answer with it.
   */
  async function detailOf(
    uow: UnitOfWork,
    actor: ReviewActor,
    header: SubmissionHeader,
    // Whole even unopened: to the sender of a direct cost, who wrote what is in it (§4.5a).
    { whole = false }: { readonly whole?: boolean } = {},
  ): Promise<SubmissionDetail> {
    const [row] = await listed(uow, actor, [header]);
    if (!whole && needsOpen(row!.canDecide, header.openedAt)) {
      const person = await personRefs(deps.users, uow, namedIn([row!]));
      return { ...summaryOf(row!, person), openRequired: true, canDecide: true };
    }

    const parts =
      header.type === "timesheet"
        ? await timesheetParts(uow, actor, header)
        : header.type === "report"
          ? await reportParts(uow, header)
          : await expenseParts(uow, header);
    const { flags, token } = flagsAndToken(header, actor.userId, parts);
    const chain = await deps.reviews.listChain(uow, header.submissionId);
    const chainJobs = await jobsOf(deps.jobs, uow, [
      ...chain.map((entry) => entry.jobId),
      ...flags.flatMap((flag) => (flag.code === "overlap" ? flag.rows.map((overlap) => overlap.jobId) : [])),
    ]);
    const visible = (jobId: string) => inReviewerScope(actor, chainJobs.get(jobId)!.assignedPmId);
    const shown = chain.filter((entry) => visible(entry.jobId));
    const rejectionReason =
      header.status === "rejected" ? await deps.reviews.findRejectionReason(uow, header.submissionId) : null;
    const corrections = header.decidedAt === null ? [] : await deps.corrections.listOf(uow, header.submissionId);
    // The hidden entries are not asked about.
    const counts = await deps.corrections.countOf(
      uow,
      shown.filter((entry) => entry.submissionId !== header.submissionId).map((entry) => entry.submissionId),
    );
    const countFor = (id: string) => (id === header.submissionId ? corrections.length : (counts.get(id) ?? 0));
    const person = await personRefs(deps.users, uow, [
      ...namedIn([row!]),
      header.openedBy,
      ...parts.content.people,
      ...corrections.map((correction) => correction.correctedBy),
    ]);
    return {
      ...summaryOf(row!, person),
      // As many as are listed below: a second read could find one more.
      correctionCount: corrections.length,
      openRequired: false,
      canDecide: row!.canDecide,
      canApprove: row!.canDecide && deps.approvalAvailable,
      canReenter: await canReenterNow(deps, uow, actor, header),
      reviewToken: token,
      openedBy: header.openedBy === null ? null : person(header.openedBy),
      capturedAt: header.capturedAt,
      offlineQueued: header.offlineQueued,
      flags: flagsForViewer(flags, visible),
      rejectionReason,
      corrections: corrections.map((correction) => correctionView(correction, person)),
      chain: shown.map(({ submissionId, status, submittedAt }) => ({
        submissionId,
        status,
        submittedAt,
        correctionCount: countFor(submissionId),
      })),
      chainHasHidden: shown.length < chain.length,
      ...parts.content.fields(person),
    };
  }

  async function placed<Item>(
    uow: UnitOfWork,
    rows: readonly Listed[],
    shape: (row: Listed, person: (userId: string) => PersonRef) => Item,
  ): Promise<Placed<Item>[]> {
    const person = await personRefs(deps.users, uow, namedIn(rows));
    return rows.map((row) => ({
      key: { position: row.header.position, id: row.header.submissionId },
      item: shape(row, person),
    }));
  }

  /** The notices beside the queue's first page (§4.15), within the viewer's scope. */
  async function limitNotices(uow: UnitOfWork, actor: ReviewActor): Promise<LimitNoticeView[]> {
    const notices = await listAccountNotices(deps.warnings, uow, async (jobIds) => {
      if (actor.role === "ceo") return null;
      return new Set(await managedAmong(deps.jobs, uow, actor.userId, jobIds));
    });
    const jobs = await jobsOf(
      deps.jobs,
      uow,
      notices.flatMap((notice) => notice.jobIds),
    );
    const person = await personRefs(
      deps.users,
      uow,
      notices.flatMap((notice) => [notice.accountId, ...notice.enteredBy]),
    );
    return notices.map((notice) => ({
      account: person(notice.accountId),
      jobs: notice.jobIds.map((jobId) => ({ jobId, title: jobs.get(jobId)!.title })),
      warning: notice.warning,
      limits: notice.limits,
      handEntries: notice.handEntries,
      enteredBy: notice.enteredBy.map(person),
    }));
  }

  /** The queue's rows with their headers, for the queue and for the advice on it (§5.5). */
  async function queuePage(uow: UnitOfWork, actor: ReviewActor, filters: ListFilters) {
    const rows = await list(uow, actor, await pendingJobs(uow, actor), ["pending_review"], "oldest", filters);
    const items = await placed<QueueItem>(uow, rows, (row, person) => ({
      ...entryOf(row, person),
      canDecide: row.canDecide,
    }));
    return items.map((item, i) => ({ ...item, header: rows[i]!.header }));
  }

  return Object.freeze({
    detailOf,
    inScope,
    pendingJobs,
    queuePage,

    /** The rows given as the lists show them, in the caller's unit: closing answers with these (§6.3). */
    async summariesOf(uow: UnitOfWork, actor: ReviewActor, headers: readonly SubmissionHeader[]): Promise<Summary[]> {
      return (await placed<Summary>(uow, await listed(uow, actor, headers), summaryOf)).map((row) => row.item);
    },

    /** Q4-01: pending submissions, oldest first. One row more than asked for says there is a next page. */
    queue(context: ExecutionContext, filters: ListFilters) {
      const actor = reviewerOf(context);
      return deps.run(context, async (uow) => {
        const items = (await queuePage(uow, actor, filters)).map(({ key, item }) => ({ key, item }));
        return {
          items,
          approvalAvailable: deps.approvalAvailable,
          // Only the first page says who sends unusually much.
          limitNotices: filters.after === null ? await limitNotices(uow, actor) : undefined,
        };
      });
    },

    /** Q4-02: newest first, a PM's finished jobs included. `decided` is approved or rejected. */
    history(context: ExecutionContext, status: SubmissionStatus | "decided" | null, filters: ListFilters) {
      const actor = reviewerOf(context);
      return deps.run(context, async (uow) => {
        const jobs: ListedJobs =
          actor.role === "ceo"
            ? { kind: "company" }
            : { kind: "jobs", all: await deps.jobs.listManagedJobIds(uow, actor.userId), lateOnly: [] };
        const statuses = status === null ? null : status === "decided" ? (["approved", "rejected"] as const) : [status];
        const rows = await list(uow, actor, jobs, statuses, "newest", filters);
        return placed<Summary>(uow, rows, summaryOf);
      });
    },

    /** Q4-03. */
    detail(context: ExecutionContext, type: SubmissionType, submissionId: string): Promise<SubmissionDetail> {
      const actor = reviewerOf(context);
      return deps.run(context, async (uow) => {
        const header = await deps.reviews.findHeader(uow, submissionId);
        await inScope(uow, actor, header, type);
        return detailOf(uow, actor, header!);
      });
    },

    /**
     * Q4-07, the management route: of a submission or an issue in the reviewer's scope. One who could
     * still decide it opens it first. A file that has not arrived is not there.
     */
    download(context: ExecutionContext, fileId: string) {
      const actor = reviewerOf(context);
      return deps.run(context, async (uow) => {
        const file = await deps.reviews.findFile(uow, fileId);
        if (file === null) throw new RefusedError("NOT_FOUND");
        if (file.submissionId !== null) {
          const header = (await deps.reviews.findHeader(uow, file.submissionId))!;
          await inScope(uow, actor, header, header.type);
          const [row] = await listed(uow, actor, [header]);
          if (needsOpen(row!.canDecide, header.openedAt)) throw new RefusedError("OPEN_REQUIRED");
        } else {
          const issue = (await deps.issues.findIssue(uow, file.issueId!))!;
          const job = await deps.jobs.getJobContext(uow, issue.jobId);
          if (job === null || !inReviewerScope(actor, job.assignedPmId)) throw new RefusedError("NOT_FOUND");
        }
        if (file.storageKey === null) throw new RefusedError("NOT_FOUND");
        const signed = await deps.storage.signDownload(file.storageKey, file.contentType as FileContentType);
        return { url: signed.url, expiresAt: signed.expiresAt };
      });
    },
  });
}

export type ReviewReads = ReturnType<typeof createReviewReads>;
