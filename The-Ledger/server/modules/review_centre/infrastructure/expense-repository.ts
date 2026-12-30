import { and, eq, inArray, sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { ExpenseCategory } from "../domain/codes";
import type { ExpenseRepository, StoredExpense } from "../domain/repositories";
import { insertFiles } from "./file-repository";
import { insertHeader } from "./header";
import { expenseSubmissions } from "./schema";

// T4-8 with its header and receipt: all written in the header's transaction.

/** The content of these expenses. An id that is no expense is absent. */
export async function expensesByIds(uow: UnitOfWork, ids: readonly string[]): Promise<Map<string, StoredExpense>> {
  if (ids.length === 0) return new Map();
  const rows = await uow.tx
    .select()
    .from(expenseSubmissions)
    .where(
      and(eq(expenseSubmissions.companyId, uow.context.companyId), inArray(expenseSubmissions.submissionId, [...ids])),
    );
  return new Map(
    rows.map(({ companyId: _company, submissionId, category, ...rest }) => [
      submissionId,
      { ...rest, category: category as ExpenseCategory },
    ]),
  );
}

export const expenseRepository: ExpenseRepository<UnitOfWork> = {
  async insertExpense(uow, e) {
    if (!(await insertHeader(uow, "expense", null, e))) return "id_taken";
    await uow.tx.execute(
      sql`INSERT INTO ${expenseSubmissions}
            (company_id, submission_id, amount, currency, category, date_incurred, description,
             billable_to_client, source_issue_id, assignment_removed_at, direct_reason)
          VALUES (${uow.context.companyId}, ${e.submissionId}, ${e.amount}, ${e.currency}, ${e.category},
                  ${e.dateIncurred}, ${e.description}, ${e.billableToClient}, ${e.sourceIssueId},
                  ${e.assignmentRemovedAt?.toISOString() ?? null}, ${e.directReason})`,
    );
    const owner = { submissionId: e.submissionId, issueId: null, uploadedBy: e.submitterId };
    return (await insertFiles(uow, owner, e.files)) ? "inserted" : "file_id_taken";
  },

  async findExpense(uow, submissionId) {
    return (await expensesByIds(uow, [submissionId])).get(submissionId) ?? null;
  },

  async setReceiptOverride(uow, submissionId, reason) {
    await uow.tx
      .update(expenseSubmissions)
      .set({ receiptOverrideReason: reason })
      .where(
        and(
          eq(expenseSubmissions.companyId, uow.context.companyId),
          eq(expenseSubmissions.submissionId, submissionId),
        ),
      );
  },
};
