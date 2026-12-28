import { and, eq, sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { ExpenseCategory } from "../domain/codes";
import type { ExpenseRepository } from "../domain/repositories";
import { insertFiles } from "./file-repository";
import { insertHeader } from "./header";
import { expenseSubmissions } from "./schema";

// T4-8 with its header and receipt: all written in the header's transaction.

export const expenseRepository: ExpenseRepository<UnitOfWork> = {
  async insertExpense(uow, e) {
    if (!(await insertHeader(uow, "expense", null, e))) return "id_taken";
    await uow.tx.execute(
      sql`INSERT INTO ${expenseSubmissions}
            (company_id, submission_id, amount, currency, category, date_incurred, description,
             billable_to_client, source_issue_id, assignment_removed_at)
          VALUES (${uow.context.companyId}, ${e.submissionId}, ${e.amount}, ${e.currency}, ${e.category},
                  ${e.dateIncurred}, ${e.description}, ${e.billableToClient}, ${e.sourceIssueId},
                  ${e.assignmentRemovedAt?.toISOString() ?? null})`,
    );
    const owner = { submissionId: e.submissionId, issueId: null, uploadedBy: e.submitterId };
    return (await insertFiles(uow, owner, e.files)) ? "inserted" : "file_id_taken";
  },

  async findExpense(uow, submissionId) {
    const [row] = await uow.tx
      .select()
      .from(expenseSubmissions)
      .where(
        and(
          eq(expenseSubmissions.companyId, uow.context.companyId),
          eq(expenseSubmissions.submissionId, submissionId),
        ),
      );
    if (row === undefined) return null;
    const { companyId: _company, submissionId: _id, category, ...rest } = row;
    return { ...rest, category: category as ExpenseCategory };
  },
};
