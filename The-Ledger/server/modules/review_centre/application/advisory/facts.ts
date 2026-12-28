import type { UnitOfWork } from "../../../../platform";
import type {
  IntersectingShift,
  RelatedExpense,
  TimesheetFacts,
} from "../../domain/repositories";
import type { FirstHours } from "../../domain/review-flags";

// The facts the advice needs of a whole page, one query for each (§4.5 "Read by set"). Read only.
// An id with nothing to tell is absent from a map.

export interface PageFacts {
  findTimesheets(uow: UnitOfWork, submissionIds: readonly string[]): Promise<ReadonlyMap<string, TimesheetFacts>>;
  /** By shift id. */
  findFirstHours(uow: UnitOfWork, shiftIds: readonly string[]): Promise<ReadonlyMap<string, FirstHours>>;
  listIntersecting(
    uow: UnitOfWork,
    submissionIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly IntersectingShift[]>>;
  findExpenses(
    uow: UnitOfWork,
    submissionIds: readonly string[],
  ): Promise<ReadonlyMap<string, { readonly amount: string; readonly assignmentRemovedAt: Date | null }>>;
  /** The same author's other expenses of the job that the two flags of §4.5 name. */
  listRelatedExpenses(
    uow: UnitOfWork,
    submissionIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly RelatedExpense[]>>;
  listFiles(
    uow: UnitOfWork,
    submissionIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly { readonly purpose: string; readonly uploadedAt: Date | null }[]>>;
  /** The database's time. */
  readClock(uow: UnitOfWork): Promise<Date>;
}
