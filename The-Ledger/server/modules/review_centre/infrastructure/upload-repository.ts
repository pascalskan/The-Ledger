import { and, eq, sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { IssueStatus } from "../domain/codes";
import type { FilePurpose, OwnedFile, UploadRepository } from "../domain/repositories";
import { files, issueLogs, submissions } from "./schema";

export const uploadRepository: UploadRepository<UnitOfWork> = {
  async findFile(uow, fileId): Promise<OwnedFile | null> {
    const [row] = await uow.tx
      .select({ file: files, submission: submissions, issue: issueLogs })
      .from(files)
      .leftJoin(
        submissions,
        and(eq(submissions.companyId, files.companyId), eq(submissions.submissionId, files.submissionId)),
      )
      .leftJoin(issueLogs, and(eq(issueLogs.companyId, files.companyId), eq(issueLogs.issueId, files.issueId)))
      .where(and(eq(files.companyId, uow.context.companyId), eq(files.fileId, fileId)));
    if (row === undefined) return null;
    const { companyId: _company, erasedAt: _erased, purpose, ...declared } = row.file;
    const file = { ...declared, purpose: purpose as FilePurpose };
    const { submission, issue } = row;
    // A file has exactly one of the two (`files_owner_check`).
    if (submission !== null) {
      const { submitterId, jobId, status, arrivedLate } = submission;
      return { file, ownerId: submitterId, jobId, owner: { kind: "submission", status, arrivedLate } };
    }
    const { reportedBy, jobId, status } = issue!;
    const state = { ...issue!, status: status as IssueStatus };
    return { file, ownerId: reportedBy, jobId, owner: { kind: "issue", issue: state } };
  },

  async lockFile(uow, file) {
    const { companyId } = uow.context;
    await uow.tx.execute(
      file.submissionId !== null
        ? sql`SELECT 1 FROM ${submissions} WHERE company_id = ${companyId} AND submission_id = ${file.submissionId}
                FOR NO KEY UPDATE`
        : sql`SELECT 1 FROM ${issueLogs} WHERE company_id = ${companyId} AND issue_id = ${file.issueId}
                FOR NO KEY UPDATE`,
    );
    await uow.tx.execute(
      sql`SELECT 1 FROM ${files} WHERE company_id = ${companyId} AND file_id = ${file.fileId} FOR NO KEY UPDATE`,
    );
  },

  async markArrived(uow, fileId, storageKey) {
    await uow.tx.execute(
      sql`UPDATE ${files} SET storage_key = ${storageKey}, uploaded_at = clock_timestamp()
           WHERE company_id = ${uow.context.companyId} AND file_id = ${fileId}`,
    );
  },
};
