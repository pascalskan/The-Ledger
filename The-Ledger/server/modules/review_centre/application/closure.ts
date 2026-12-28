import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { CLOSURE_NOTES_MAX, type JobClosure, type UnfinishedItem } from "../../operational";
import type { ClosureRepository, UnfinishedIssue } from "../domain/closure-repository";
import { RefusedError } from "../domain/errors";
import type { SubmissionRepository, UnsettledSubmission } from "../domain/repositories";
import { cleanLines } from "../domain/text-rule";
import { actorWith, CEO_ONLY, command, type ReviewDependencies } from "./context";
import { reviewerOf, type ReviewActor } from "./review-context";
import type { ReviewReads, Summary } from "./review-reads";

// UC4-16 and Q4-08: the CEO's preview of closing a job, and closing it (§4.9). One unit each. Closing
// takes the job's lock through Operational's port, as the unit's first lock on the job; the preview
// takes none. Both take what is unfinished from one function.

/** The route checks a request against Operational's two limits and kinds. */
export { SENT_LIST_MAX, UNFINISHED_KINDS, type UnfinishedItem } from "../../operational";

/** More rows of one job than there can ever be: a preview lists every one (§6.4). */
const EVERY_ROW = 1_000_000;

export interface ClosureDependencies extends ReviewDependencies {
  readonly closure: JobClosure;
  readonly submissions: SubmissionRepository<UnitOfWork>;
  readonly closing: ClosureRepository<UnitOfWork>;
  readonly reads: Pick<ReviewReads, "summariesOf">;
}

export interface ClosingInput {
  /** Text or nothing; blank counts as none. */
  readonly notes: unknown;
  /** Checked by the route: kinds of the list, and ids in the form of one. */
  readonly acknowledged: readonly UnfinishedItem[];
}

export type ClosingOutcome =
  | { readonly outcome: "closed" }
  | { readonly outcome: "blocked"; readonly pending: readonly Summary[] };

export interface ClosurePreview {
  readonly jobStatus: string;
  readonly pending: readonly Summary[];
  readonly unacknowledgedIssueIds: readonly string[];
  readonly unfinished: readonly UnfinishedItem[];
  readonly uncorrectedRejections: readonly Summary[];
  readonly unreplacedWithdrawals: readonly Summary[];
  readonly issues: readonly UnfinishedIssue[];
}

function closingNotes(raw: unknown): string | null {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) return null;
  return cleanLines("notes", raw, 1, CLOSURE_NOTES_MAX);
}

const key = ({ kind, id }: UnfinishedItem) => `${kind}:${id.toLowerCase()}`;

export function createClosure(deps: ClosureDependencies) {
  /** The job's rows that are pending or lost by closing, as the lists show them, by id. */
  async function summaries(
    uow: UnitOfWork,
    actor: ReviewActor,
    jobId: string,
    unsettled: readonly UnsettledSubmission[],
  ) {
    const wanted = new Set(unsettled.map((row) => row.submissionId));
    const headers =
      wanted.size === 0
        ? []
        : await deps.reviews.listPage(uow, {
            jobs: { kind: "company" },
            statuses: ["pending_review", "rejected", "withdrawn"],
            order: "oldest",
            type: null,
            jobId,
            submitterId: null,
            after: null,
            limit: EVERY_ROW,
          });
    const shown = await deps.reads.summariesOf(
      uow,
      actor,
      headers.filter((header) => wanted.has(header.submissionId)),
    );
    const of = (test: (row: UnsettledSubmission) => boolean): Summary[] => {
      const ids = new Set(unsettled.filter(test).map((row) => row.submissionId));
      return shown.filter((row) => ids.has(row.submissionId));
    };
    return {
      pending: of((row) => row.pending),
      uncorrectedRejections: of((row) => !row.pending && row.status === "rejected"),
      unreplacedWithdrawals: of((row) => !row.pending && row.status === "withdrawn"),
    };
  }

  /** Everything unfinished that does not block by itself, in the order of the kinds (§4.9 step 5). */
  async function everything(
    uow: UnitOfWork,
    jobId: string,
    unsettled: readonly UnsettledSubmission[],
    issues: readonly UnfinishedIssue[],
  ): Promise<UnfinishedItem[]> {
    const lost = (status: "rejected" | "withdrawn"): UnfinishedItem[] =>
      unsettled
        .filter((row) => !row.pending && row.status === status)
        .map((row) => ({ kind: `${status}_submission`, id: row.submissionId }));
    return [
      ...lost("rejected"),
      ...lost("withdrawn"),
      ...issues.map((issue): UnfinishedItem => ({ kind: "issue", id: issue.issueId })),
      ...(await deps.closure.unfinishedForJob(uow, jobId)),
    ];
  }

  async function jobOf(uow: UnitOfWork, jobId: string) {
    const job = await deps.jobs.getJobContext(uow, jobId);
    if (job === null) throw new RefusedError("NOT_FOUND");
    return job;
  }

  return Object.freeze({
    /** Q4-08. */
    preview(context: ExecutionContext, jobId: string): Promise<ClosurePreview> {
      actorWith(context, CEO_ONLY);
      const actor = reviewerOf(context);
      return deps.run(context, async (uow) => {
        const job = await jobOf(uow, jobId);
        const unsettled = await deps.submissions.listUnsettled(uow, jobId);
        const issues = await deps.closing.listUnfinishedIssues(uow, jobId);
        const unacknowledgedIssueIds = await deps.issues.listUnacknowledgedSerious(uow, jobId);
        const unfinished = await everything(uow, jobId, unsettled, issues);
        const shown = await summaries(uow, actor, jobId, unsettled);
        return { jobStatus: job.status, ...shown, unacknowledgedIssueIds, unfinished, issues };
      });
    },

    /**
     * UC4-16. A job closed already is answered as closed with no write, so that a lost reply is safe.
     * A refusal writes nothing; a blocked closure commits Operational's entry.
     */
    confirm(context: ExecutionContext, jobId: string, input: ClosingInput): Promise<ClosingOutcome> {
      actorWith(context, CEO_ONLY);
      const actor = reviewerOf(context);
      // Checked before anything is locked.
      const notes = closingNotes(input.notes);
      const named = new Set(input.acknowledged.map(key));
      return command(deps, context, CEO_ONLY, async (uow): Promise<ClosingOutcome> => {
        if ((await jobOf(uow, jobId)).status === "closed") return { outcome: "closed" };
        await deps.closure.lockForClosure(uow, jobId);

        // Every read below is a statement after the lock: intake needs the job, so nothing new arrives.
        const unsettled = await deps.submissions.listUnsettled(uow, jobId);
        const pending = unsettled.filter((row) => row.pending);
        if (pending.length > 0) {
          const counts = { timesheet: 0, report: 0, expense: 0 };
          for (const row of pending) counts[row.type] += 1;
          await deps.closure.recordBlocked(uow, jobId, counts);
          return { outcome: "blocked", pending: (await summaries(uow, actor, jobId, pending)).pending };
        }

        const issueIds = await deps.issues.listUnacknowledgedSerious(uow, jobId);
        if (issueIds.length > 0) throw new RefusedError("ISSUE_UNACKNOWLEDGED", { issueIds });

        const issues = await deps.closing.listUnfinishedIssues(uow, jobId);
        const unfinished = await everything(uow, jobId, unsettled, issues);
        if (unfinished.some((item) => !named.has(key(item)))) {
          throw new RefusedError("UNFINISHED_ITEMS", { items: unfinished });
        }
        // What is there and was named, which is all of it: a name that has gone is not recorded.
        await deps.closure.close(uow, jobId, notes, unfinished);
        return { outcome: "closed" };
      });
    },
  });
}

export type ClosureUseCases = ReturnType<typeof createClosure>;
