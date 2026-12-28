import { z } from "zod";
import {
  buildPage,
  decodeCursor,
  ForbiddenError,
  parsePageQuery,
  ValidationError,
  type ExecutionContext,
  type Page,
  type RunInTransaction,
  type UnitOfWork,
  type UserAuthorityPort,
} from "../../../platform";
import type { isJobManager, listManagedJobIds, lockJobForSubmission } from "../../operational";
import { assertReviewerInScope, type Decider, type Reviewer } from "../domain/approval-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { ISSUE_STATUSES, SEVERITIES } from "../domain/codes";
import { RefusedError } from "../domain/errors";
import { isIssueStepDone, planIssueChange, planIssueClose, type IssueStep } from "../domain/issue";
import { ResolutionNote } from "../domain/reason";
import type { IssueChange, IssuePosition, StoredIssue } from "../domain/repositories";
import { parseCode } from "../domain/text-rule";
import { issueViews, type IssueView, type IssueViewDependencies } from "./issue-view";

// UC4-10 to 13 and Q4-05 (§4.2, §5.3, §5.5). Each command is one unit: the acting user, the job
// shared, the issue; then scope, the stamp already set, the job open, the state.

export interface IssueDependencies extends IssueViewDependencies {
  readonly run: RunInTransaction;
  readonly authority: UserAuthorityPort;
  readonly jobs: IssueViewDependencies["jobs"] & {
    readonly lockJobForSubmission: typeof lockJobForSubmission;
    readonly isJobManager: typeof isJobManager;
    readonly listManagedJobIds: typeof listManagedJobIds;
  };
}

const REVIEWERS = ["ceo", "pm"] as const;

const uuid = z.string().uuid().transform((value) => value.toLowerCase());
const resolveBody = z.strictObject({ resolutionNote: z.string().nullish() });
const closeBody = z.strictObject({ reason: z.string().nullish() });
const noBody = z.strictObject({});
const listQuery = z.strictObject({
  status: z.string().optional(),
  severity: z.string().optional(),
  jobId: uuid.optional(),
  reporterId: uuid.optional(),
  limit: z.string().optional(),
  cursor: z.string().optional(),
});
const position = z.strictObject({
  createdAt: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/),
  issueId: uuid,
});

function parsed<Output, Input>(schema: z.ZodType<Output, z.ZodTypeDef, Input>, input: unknown): Output {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const details: Record<string, string[]> = {};
  for (const issue of result.error.issues) details[issue.path.join(".") || "body"] = [issue.message];
  throw new ValidationError(undefined, details);
}

/** The signed-in reviewer, or 403: decided before any row is read. */
function reviewerOf(context: ExecutionContext): Reviewer {
  const { actor, causation } = context;
  if (actor.kind !== "user" || causation !== null || actor.role === "worker") throw new ForbiddenError();
  return { kind: actor.kind, causationId: null, userId: actor.userId, role: actor.role } satisfies Decider;
}

export function createIssueService(deps: IssueDependencies) {
  /** The issue, if it is one of this reviewer's: outside their jobs the row does not exist. */
  async function inScope(uow: UnitOfWork, actor: Reviewer, issue: StoredIssue): Promise<void> {
    const manages = actor.role === "pm" && (await deps.jobs.isJobManager(uow, issue.jobId, actor.userId));
    assertReviewerInScope(actor, manages);
  }

  async function found(uow: UnitOfWork, issueId: string): Promise<StoredIssue> {
    const issue = await deps.issues.findIssue(uow, issueId);
    if (issue === null) throw new RefusedError("NOT_FOUND");
    return issue;
  }

  async function view(uow: UnitOfWork, actor: Reviewer, issue: StoredIssue, now: Date): Promise<IssueView> {
    const managerId = actor.role === "pm" ? actor.userId : null;
    return (await issueViews(deps, uow, [issue], managerId, now))[0]!;
  }

  /** The entries and the event of one step (§7, §8). The reason is the only free text in them. */
  async function record(uow: UnitOfWork, issue: StoredIssue, change: IssueChange): Promise<void> {
    const source = {
      sourceObjectType: "Issue",
      sourceObjectId: issue.issueId,
      jobId: issue.jobId,
      siteId: issue.siteId,
      externalReference: issue.jobId,
    };
    const name = {
      acknowledged: "issueAcknowledged",
      in_progress: "issueInProgress",
      resolved: "issueResolved",
      closed: "issueClosed",
    } as const;
    const values = {
      previousValue: { status: issue.status },
      newValue: {
        status: change.to,
        ...(change.closeReason === null ? {} : { reason: change.closeReason }),
      },
    };
    await uow.audit.append({ ...source, ...values, entryType: AUDIT_CATALOGUE[name[change.to]].type });
    // Only the CEO's close of an unresolved issue gives a reason.
    if (change.closeReason !== null) {
      await uow.audit.append({ ...source, ...values, entryType: AUDIT_CATALOGUE.issueCeoClosed.type });
    }
    await uow.events.record({
      eventType: EVENT_CATALOGUE[name[change.to]].type,
      sourceObjectType: "Issue",
      sourceObjectId: issue.issueId,
      jobId: issue.jobId,
      payload: {
        issueId: issue.issueId,
        jobId: issue.jobId,
        siteId: issue.siteId,
        reporterId: issue.reportedBy,
        severity: issue.severity,
      },
    });
  }

  function command(
    context: ExecutionContext,
    actor: Reviewer,
    id: unknown,
    step: IssueStep,
    plan: (issue: StoredIssue, now: Date) => Omit<IssueChange, "by">,
  ): Promise<IssueView> {
    const issueId = parsed(uuid, id);
    return deps.run(context, async (uow) => {
      await deps.authority.lockAndConfirm(uow, REVIEWERS);
      // Read without a lock to find the job, which never changes (§4.12).
      const peek = await found(uow, issueId);
      const jobStatus = await deps.jobs.lockJobForSubmission(uow, peek.jobId);
      if (jobStatus === null) throw new RefusedError("NOT_FOUND");
      await inScope(uow, actor, peek);
      if (!(await deps.issues.lockIssue(uow, issueId))) throw new RefusedError("NOT_FOUND");
      const issue = await found(uow, issueId);
      const now = await deps.issues.readClock(uow);
      if (isIssueStepDone(issue, step, now)) return view(uow, actor, issue, now);
      if (jobStatus === "closed" || jobStatus === "cancelled") throw new RefusedError("JOB_NOT_OPEN");
      const change = { ...plan(issue, now), by: actor.userId };
      await deps.issues.changeStatus(uow, issueId, change);
      await record(uow, issue, change);
      return view(uow, actor, await found(uow, issueId), now);
    });
  }

  const plain = { resolutionNote: null, closeReason: null };
  const without = (context: ExecutionContext, id: unknown, input: unknown, step: "acknowledge" | "start") => {
    const actor = reviewerOf(context);
    parsed(noBody, input ?? {});
    return command(context, actor, id, step, (issue) => ({
      ...plain,
      to: planIssueChange(issue, step) as IssueChange["to"],
    }));
  };

  return Object.freeze({
    /** UC4-10. */
    acknowledge: async (context: ExecutionContext, id: unknown, input?: unknown) =>
      without(context, id, input, "acknowledge"),

    /** UC4-11. */
    start: async (context: ExecutionContext, id: unknown, input?: unknown) => without(context, id, input, "start"),

    /** UC4-12. */
    async resolve(context: ExecutionContext, id: unknown, input?: unknown): Promise<IssueView> {
      const actor = reviewerOf(context);
      const raw = parsed(resolveBody, input ?? {}).resolutionNote;
      // A blank note counts as not given.
      const note = raw == null || raw.trim() === "" ? null : new ResolutionNote(raw).value;
      return command(context, actor, id, "resolve", (issue) => ({
        ...plain,
        to: planIssueChange(issue, "resolve") as IssueChange["to"],
        resolutionNote: note,
      }));
    },

    /** UC4-13. */
    async close(context: ExecutionContext, id: unknown, input?: unknown): Promise<IssueView> {
      const actor = reviewerOf(context);
      const { reason } = parsed(closeBody, input ?? {});
      return command(context, actor, id, "close", (issue, now) => ({
        ...plain,
        to: "closed",
        closeReason: planIssueClose(issue, actor.role as "ceo" | "pm", reason, now)?.value ?? null,
      }));
    },

    /** Q4-05, one issue. */
    async get(context: ExecutionContext, id: unknown): Promise<IssueView> {
      const actor = reviewerOf(context);
      const issueId = parsed(uuid, id);
      return deps.run(context, async (uow) => {
        const issue = await found(uow, issueId);
        await inScope(uow, actor, issue);
        return view(uow, actor, issue, await deps.issues.readClock(uow));
      });
    },

    /** Q4-05, newest first. A job or reporter outside the reviewer's scope gives an empty page. */
    async list(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<IssueView>> {
      const actor = reviewerOf(context);
      const fields = parsed(listQuery, query);
      const status = fields.status === undefined ? null : parseCode("issueStatus", fields.status, ISSUE_STATUSES);
      const severity = fields.severity === undefined ? null : parseCode("severity", fields.severity, SEVERITIES);
      const { limit, cursor } = parsePageQuery(query);
      const after: IssuePosition | null = cursor === undefined ? null : decodeCursor(cursor, position);
      return deps.run(context, async (uow) => {
        const asked = fields.jobId === undefined ? null : [fields.jobId];
        let jobIds: readonly string[] | null = asked;
        if (actor.role === "pm") {
          const managed = await deps.jobs.listManagedJobIds(uow, actor.userId);
          jobIds = asked === null ? managed : asked.filter((jobId) => managed.includes(jobId));
        }
        const now = await deps.issues.readClock(uow);
        const rows = await deps.issues.listIssues(uow, {
          jobIds,
          status,
          severity,
          reporterId: fields.reporterId ?? null,
          now,
          after,
          limit: limit + 1,
        });
        const page = buildPage(rows, limit, (row) => ({ createdAt: row.position, issueId: row.issueId }));
        const managerId = actor.role === "pm" ? actor.userId : null;
        return { ...page, data: await issueViews(deps, uow, page.data, managerId, now) };
      });
    },
  });
}
