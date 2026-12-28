import type { ExecutionContext, RunInTransaction, UnitOfWork } from "../../../../platform";
import { priorityOf, type Priority } from "../../domain/advisory";
import type { SubmissionFlag } from "../../domain/codes";
import type { SubmissionHeader } from "../../domain/repositories";
import { RELATED_EXPENSE_FLAGS, submissionFlags, type OverlapRow } from "../../domain/review-flags";
import { reviewerOf, type ReviewActor } from "../review-context";
import type { ListFilters, Placed, QueueItem } from "../review-reads";
import type { PageFacts } from "./facts";

// Q4-09: the queue's page in the queue's order, each row with its advice (§4.14, §6.3). One unit,
// no lock, no write, and no price is read.

/** A row of the queue with the header its flags are made of. */
export interface QueueRow extends Placed<QueueItem> {
  readonly header: SubmissionHeader;
}

export interface PriorityDependencies {
  readonly run: RunInTransaction;
  /** The queue's own page: its scope, order, filters and `canDecide`, one row over the limit. */
  readonly queuePage: (uow: UnitOfWork, actor: ReviewActor, filters: ListFilters) => Promise<readonly QueueRow[]>;
  readonly facts: PageFacts;
}

export type PriorityItem = QueueItem & Priority;

/** The flag codes of each row: the rules of §4.5 on facts read once for the whole page. */
async function flagsOfPage(
  facts: PageFacts,
  uow: UnitOfWork,
  viewerId: string,
  headers: readonly SubmissionHeader[],
): Promise<ReadonlyMap<string, ReadonlySet<SubmissionFlag>>> {
  const ids = (type: SubmissionHeader["type"]) =>
    headers.filter((header) => header.type === type).map((header) => header.submissionId);
  const timesheetIds = ids("timesheet");
  const reportIds = ids("report");
  const expenseIds = ids("expense");

  const timesheets = await facts.findTimesheets(uow, timesheetIds);
  const shiftIds = headers.filter((header) => header.type === "timesheet").map((header) => header.shiftId!);
  const firstHours = await facts.findFirstHours(uow, shiftIds);
  const intersecting = await facts.listIntersecting(uow, timesheetIds);
  const expenses = await facts.findExpenses(uow, expenseIds);
  const related = await facts.listRelatedExpenses(uow, expenseIds);
  const files = await facts.listFiles(uow, [...reportIds, ...expenseIds]);

  return new Map(
    headers.map((header) => {
      const id = header.submissionId;
      const timesheet = timesheets.get(id);
      const expense = expenses.get(id);
      const owned = files.get(id) ?? [];
      const others = related.get(id) ?? [];
      const rows = (test: (other: (typeof others)[number]) => boolean) =>
        others.filter(test).map(({ submissionId, status, requiresCeo }) => ({ submissionId, status, requiresCeo }));
      // No code depends on an overlapping row's manager: only that there is one.
      const overlaps: OverlapRow[] = (intersecting.get(id) ?? []).map((other) => ({ ...other, managerId: "" }));
      const flags = submissionFlags({
        type: header.type,
        submissionId: id,
        viewerId,
        offlineQueued: header.offlineQueued,
        arrivedLate: header.arrivedLate,
        workOf: header.workOf,
        isCorrection: header.rejectedSubmissionRef !== null,
        ...(timesheet === undefined
          ? {}
          : { timesheet: { ...timesheet, first: firstHours.get(header.shiftId!)!, overlaps } }),
        ...(expense === undefined
          ? {}
          : {
              expense: {
                amount: expense.amount,
                receiptArrived: owned.some((file) => file.purpose === "receipt" && file.uploadedAt !== null),
                assignmentRemovedAt: expense.assignmentRemovedAt,
                related: Object.fromEntries(
                  RELATED_EXPENSE_FLAGS.map((code) => [
                    code,
                    code === "same_day_expenses"
                      ? rows((other) => other.sameDay)
                      : code === "uncorrected_ceo_expense"
                        ? rows((other) => other.uncorrectedCeo)
                        : // Another sender's cost is no part of the advice.
                          [],
                  ]),
                ) as Record<(typeof RELATED_EXPENSE_FLAGS)[number], ReturnType<typeof rows>>,
              },
            }),
        ...(header.type === "report" ? { filesMissing: owned.some((file) => file.uploadedAt === null) } : {}),
      });
      return [id, new Set<SubmissionFlag>(flags.map((flag) => flag.code))];
    }),
  );
}

export function createPriorities(deps: PriorityDependencies) {
  return {
    priorities(context: ExecutionContext, filters: ListFilters): Promise<Placed<PriorityItem>[]> {
      const actor = reviewerOf(context);
      return deps.run(context, async (uow) => {
        const rows = await deps.queuePage(uow, actor, filters);
        if (rows.length === 0) return [];
        const flags = await flagsOfPage(deps.facts, uow, actor.userId, rows.map((row) => row.header));
        const now = await deps.facts.readClock(uow);
        return rows.map(({ key, item, header }) => ({
          key,
          item: {
            ...item,
            ...priorityOf({
              requiresCeo: header.requiresCeo,
              flags: flags.get(header.submissionId)!,
              submittedAt: header.submittedAt,
              now,
            }),
          },
        }));
      });
    },
  };
}
