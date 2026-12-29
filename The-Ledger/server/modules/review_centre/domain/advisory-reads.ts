import type { SubmissionType } from "./codes";
import type { FilePurpose, ListedJobs, ReviewFactsRepository } from "./repositories";

// What the advice and the counts read (Q4-09, Q4-10). Reads only, and no price is among them.

/** The facts the advice needs of a whole page, one query for each (§4.5 "Read by set"). */
export interface PageFacts<Unit>
  extends Pick<
    ReviewFactsRepository<Unit>,
    "findTimesheets" | "findFirstHours" | "listIntersecting" | "listRelatedExpenses"
  > {
  findExpenses(
    uow: Unit,
    submissionIds: readonly string[],
  ): Promise<ReadonlyMap<string, { readonly amount: string; readonly assignmentRemovedAt: Date | null }>>;
  listFiles(
    uow: Unit,
    submissionIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly { readonly purpose: FilePurpose; readonly uploadedAt: Date | null }[]>>;
  /** The database's time. */
  readClock(uow: Unit): Promise<Date>;
}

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

export interface AnalyticsRepository<Unit> {
  countPending(uow: Unit, jobs: ListedJobs): Promise<ReadonlyMap<SubmissionType, number>>;
  /** The jobs of the decisions, so that only those are asked who manages them. */
  listDecidedJobIds(uow: Unit, scope: DecisionScope): Promise<readonly string[]>;
  /** `jobIds` null for every job. The median is null where there is no decision. */
  summariseDecisions(
    uow: Unit,
    scope: DecisionScope,
    jobIds: readonly string[] | null,
  ): Promise<{ readonly counts: readonly DecisionCount[]; readonly medianHours: number | null }>;
  readClock(uow: Unit): Promise<Date>;
}
