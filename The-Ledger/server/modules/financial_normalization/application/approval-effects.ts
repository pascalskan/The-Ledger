import { randomUUID } from "node:crypto";
import type { JsonValue, UnitOfWork } from "../../../platform";
import type {
  ApprovalEffects,
  ApprovedExpense,
  ApprovedHere,
  ApprovedSubmission,
  ApprovedTimesheet,
} from "../../review_centre";
import { EVENT_CATALOGUE } from "../domain/catalogue";
import type { RecordRef, RecordRepository } from "../domain/repositories";
import type { RecordType } from "../domain/values";

// What an approval of hours or a cost makes (§4.5, UC5-01 and 02): with report-effects.ts the only way a financial record comes to be. Each
// handler runs in the approval's own unit of work, so a failure of any part leaves nothing. Nothing
// here asks the sender's account, a role or a rate of today. No error holds an amount or a name.

export interface EffectDependencies {
  readonly approval: (uow: UnitOfWork, submissionId: string) => Promise<ApprovedHere>;
  readonly records: RecordRepository<UnitOfWork>;
  readonly classificationOf: (uow: UnitOfWork, workerId: string) => Promise<string | null>;
  readonly jobStatus: (uow: UnitOfWork, jobId: string) => Promise<string | null>;
}

const FINISHED: readonly string[] = ["closed", "cancelled"];

export function publish(
  uow: UnitOfWork,
  type: keyof typeof EVENT_CATALOGUE,
  source: { readonly type: RecordType; readonly id: string },
  jobId: string,
  payload: Record<string, JsonValue>,
) {
  return uow.events.record({
    eventType: EVENT_CATALOGUE[type].type,
    sourceObjectType: source.type,
    sourceObjectId: source.id,
    jobId,
    payload,
  });
}

/**
 * The approval of this unit, which must be of this kind and say what the port was told, so that
 * neither can pass by the other: whose work it is, and whether it is late.
 */
export async function approvalOf(
  deps: EffectDependencies,
  uow: UnitOfWork,
  given: ApprovedSubmission | ApprovedExpense,
  type: ApprovedHere["type"],
  marks: { readonly isDirect: boolean; readonly arrivedLate: boolean | null },
): Promise<ApprovedHere> {
  const here = await deps.approval(uow, given.submissionId);
  if (
    here.type !== type ||
    here.jobId !== given.jobId ||
    here.workerId !== given.workerId ||
    here.isDirect !== marks.isDirect ||
    (marks.arrivedLate !== null && here.arrivedLate !== marks.arrivedLate)
  ) {
    throw new Error("What the approval port was told is not what this unit of work approved");
  }
  return here;
}

export function createApprovalEffects(
  deps: EffectDependencies,
): Pick<ApprovalEffects, "timesheetApproved" | "expenseApproved"> {
  return {
    async timesheetApproved(uow, timesheet: ApprovedTimesheet): Promise<readonly RecordRef[]> {
      // Hours of a finished job are approved only by the CEO's acceptance (D-27), so lateness is not
      // asked of a timesheet.
      await approvalOf(deps, uow, timesheet, "timesheet", { isDirect: false, arrivedLate: null });
      const { submissionId, jobId, workerId } = timesheet;
      const existing = await deps.records.listOfSubmission(uow, submissionId);
      if (existing.length > 0) return existing;

      const classification = await deps.classificationOf(uow, workerId);
      if (classification === null) throw new Error("A shift's worker has no profile");
      const recordId = randomUUID();
      await deps.records.insertTimesheetHeader(uow, { submissionId, workerId }, recordId);
      const workDate = await deps.records.insertTimesheetEntry(uow, { recordId, submissionId, classification });

      const source = { type: "timesheet_entry", id: recordId } as const;
      const ids = { recordId, submissionId, jobId, workerId };
      await publish(uow, "timesheetEntryCreated", source, jobId, ids);
      await publish(uow, "payrollRecordContributed", source, jobId, { ...ids, workDate });
      return [{ recordType: source.type, recordId }];
    },

    async expenseApproved(uow, expense: ApprovedExpense): Promise<readonly RecordRef[]> {
      await approvalOf(deps, uow, expense, "expense", expense);
      const { submissionId, jobId, workerId } = expense;
      const existing = await deps.records.listOfSubmission(uow, submissionId);
      if (existing.length > 0) return existing;

      // Only a late cost is recorded on a finished job (D-35): the Review Centre refuses any other,
      // and this is the second barrier (§4.5).
      if (!expense.arrivedLate) {
        const status = await deps.jobStatus(uow, jobId);
        if (status === null || FINISHED.includes(status)) {
          throw new Error("A cost that did not arrive late is recorded only on a job still open");
        }
      }
      const entryId = randomUUID();
      const lineId = expense.billableToClient ? randomUUID() : null;
      await deps.records.insertExpenseHeaders(uow, { submissionId, workerId }, entryId, lineId);
      const billed = await deps.records.insertExpenseEntry(uow, {
        recordId: entryId,
        submissionId,
        receiptFileId: expense.receiptFileId,
      });
      // The charge follows what the port was told: a wrong word there must not lose it, or add one.
      if (billed !== expense.billableToClient) {
        throw new Error("What the approval port was told of the client charge is not what was approved");
      }
      if (lineId !== null) {
        await deps.records.insertInvoiceLine(uow, { recordId: lineId, sourceRecordId: entryId, submissionId });
      }

      await publish(uow, "expenseEntryCreated", { type: "expense_entry", id: entryId }, jobId, {
        recordId: entryId,
        submissionId,
        jobId,
        workerId,
      });
      const entry: RecordRef = { recordType: "expense_entry", recordId: entryId };
      if (lineId === null) return [entry];
      await publish(uow, "invoiceLineItemCreated", { type: "invoice_line_item", id: lineId }, jobId, {
        recordId: lineId,
        sourceRecordId: entryId,
        submissionId,
        jobId,
      });
      return [entry, { recordType: "invoice_line_item", recordId: lineId }];
    },
  };
}
