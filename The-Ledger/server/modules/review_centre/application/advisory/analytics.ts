import type { ExecutionContext, RunInTransaction, UnitOfWork } from "../../../../platform";
import type { SubmissionType } from "../../domain/codes";
import type { ListedJobs } from "../../domain/repositories";
import { reviewerOf, type ReviewActor } from "../review-context";

// Q4-10: what waits, and what was decided in the last 30 days (§5.5, §6.3). Counts and a time; no
// amount, and nothing written.

/** 30 days of 24 hours. */
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface DecisionScope {
  readonly since: Date;
  /** Null for every decision of the company. */
  readonly decidedBy: string | null;
}

export interface DecisionCount {
  readonly type: SubmissionType;
  readonly outcome: "approved" | "rejected";
  readonly count: number;
}

export interface AnalyticsRepository {
  countPending(uow: UnitOfWork, jobs: ListedJobs): Promise<ReadonlyMap<SubmissionType, number>>;
  /** The jobs of the decisions, so that only those are asked who manages them. */
  listDecidedJobIds(uow: UnitOfWork, scope: DecisionScope): Promise<readonly string[]>;
  /** `jobIds` null for every job. The median is null where there is no decision. */
  summariseDecisions(
    uow: UnitOfWork,
    scope: DecisionScope,
    jobIds: readonly string[] | null,
  ): Promise<{ readonly counts: readonly DecisionCount[]; readonly medianHours: number | null }>;
  readClock(uow: UnitOfWork): Promise<Date>;
}

export interface AnalyticsDependencies {
  readonly run: RunInTransaction;
  /** The jobs of the queue (§5.5): the company, or a PM's pending set. */
  readonly pendingJobs: (uow: UnitOfWork, actor: ReviewActor) => Promise<ListedJobs>;
  /** Of the jobs given, those this user manages now. */
  readonly managedAmong: (uow: UnitOfWork, userId: string, jobIds: readonly string[]) => Promise<readonly string[]>;
  readonly analytics: AnalyticsRepository;
}

export interface Analytics {
  readonly pending: Readonly<Record<SubmissionType, number>>;
  readonly decisions: Readonly<Record<SubmissionType, { readonly approved: number; readonly rejected: number }>>;
  readonly medianHoursToDecision: number | null;
}

export function createAnalytics(deps: AnalyticsDependencies) {
  async function decisionsOf(uow: UnitOfWork, actor: ReviewActor) {
    const now = await deps.analytics.readClock(uow);
    // A PM's own: decided by them, on jobs they manage now, finished ones included (§5.5).
    const scope: DecisionScope = {
      since: new Date(now.getTime() - WINDOW_MS),
      decidedBy: actor.role === "ceo" ? null : actor.userId,
    };
    if (actor.role === "ceo") return deps.analytics.summariseDecisions(uow, scope, null);
    const decided = await deps.analytics.listDecidedJobIds(uow, scope);
    const managed = decided.length === 0 ? [] : await deps.managedAmong(uow, actor.userId, decided);
    if (managed.length === 0) return { counts: [], medianHours: null };
    return deps.analytics.summariseDecisions(uow, scope, managed);
  }

  return {
    analytics(context: ExecutionContext): Promise<Analytics> {
      const actor = reviewerOf(context);
      return deps.run(context, async (uow) => {
        const pending = await deps.analytics.countPending(uow, await deps.pendingJobs(uow, actor));
        const { counts, medianHours } = await decisionsOf(uow, actor);
        const decided = (type: SubmissionType) => {
          const of = (outcome: DecisionCount["outcome"]) =>
            counts.find((row) => row.type === type && row.outcome === outcome)?.count ?? 0;
          return { approved: of("approved"), rejected: of("rejected") };
        };
        return {
          pending: {
            timesheet: pending.get("timesheet") ?? 0,
            report: pending.get("report") ?? 0,
            expense: pending.get("expense") ?? 0,
          },
          decisions: { timesheet: decided("timesheet"), report: decided("report"), expense: decided("expense") },
          medianHoursToDecision: medianHours,
        };
      });
    },
  };
}
