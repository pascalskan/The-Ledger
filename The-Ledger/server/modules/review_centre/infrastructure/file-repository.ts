import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { FilePurpose, FileRepository, NewFile, StoredFile } from "../domain/repositories";
import { files, submissions } from "./schema";

/**
 * Declares the files of a new submission or issue, one of the two ids being null. False when one of
 * their ids is in use (§4.13): the caller rolls its unit back.
 */
export async function insertFiles(
  uow: UnitOfWork,
  owner: { readonly submissionId: string | null; readonly issueId: string | null; readonly uploadedBy: string },
  declared: readonly NewFile[],
): Promise<boolean> {
  if (declared.length === 0) return true;
  // In one order for everyone, so two requests that name the same ids cannot deadlock (§5.1).
  const ordered = [...declared].sort((a, b) => a.fileId.localeCompare(b.fileId));
  const rows = ordered.map(
    (f) =>
      sql`(${uow.context.companyId}, ${f.fileId}, ${owner.submissionId}, ${owner.issueId}, ${f.purpose},
           ${f.observationNo}, ${f.position}, ${f.contentType}, ${f.byteSize}, ${f.storageKey},
           ${f.copiedFromFileId}, ${owner.uploadedBy}, ${f.uploadedAt?.toISOString() ?? null})`,
  );
  const result = await uow.tx.execute(
    sql`INSERT INTO ${files}
          (company_id, file_id, submission_id, issue_id, purpose, observation_no, position, content_type,
           byte_size, storage_key, copied_from_file_id, uploaded_by, uploaded_at)
        VALUES ${sql.join(rows, sql`, `)}
        ON CONFLICT (company_id, file_id) DO NOTHING`,
  );
  return result.rowCount === declared.length;
}

/** A row as the domain reads it: without the company and the erasure mark. */
export function toStoredFile({ companyId: _company, erasedAt: _erased, purpose, ...row }: typeof files.$inferSelect): StoredFile {
  return { ...row, purpose: purpose as FilePurpose };
}

/** The files of the owners a condition names, by position and then id. */
export async function listFilesWhere(uow: UnitOfWork, ofOwner: SQL): Promise<readonly StoredFile[]> {
  const rows = await uow.tx
    .select()
    .from(files)
    .where(and(eq(files.companyId, uow.context.companyId), ofOwner))
    .orderBy(asc(files.position), asc(files.fileId));
  return rows.map(toStoredFile);
}

export const fileRepository: FileRepository<UnitOfWork> = {
  listForSubmission: (uow, submissionId) => listFilesWhere(uow, eq(files.submissionId, submissionId)),
  listForIssue: (uow, issueId) => listFilesWhere(uow, eq(files.issueId, issueId)),
  listForIssues: async (uow, issueIds) =>
    issueIds.length === 0 ? [] : listFilesWhere(uow, inArray(files.issueId, [...issueIds])),
  async fromSender(uow, fileIds, senderId) {
    if (fileIds.length === 0) return new Set();
    const { companyId } = uow.context;
    const result = await uow.tx.execute(
      sql`WITH RECURSIVE chain AS (
            SELECT file_id AS leaf, copied_from_file_id AS source, submission_id
              FROM ${files}
             WHERE company_id = ${companyId} AND file_id = ANY(${sql.param([...fileIds])}::uuid[])
            UNION ALL
            SELECT c.leaf, f.copied_from_file_id, f.submission_id
              FROM chain AS c JOIN ${files} AS f ON f.company_id = ${companyId} AND f.file_id = c.source
          )
          SELECT c.leaf AS "fileId"
            FROM chain AS c
            JOIN ${submissions} AS s ON s.company_id = ${companyId} AND s.submission_id = c.submission_id
           WHERE c.source IS NULL AND s.submitter_id = ${senderId}`,
    );
    return new Set((result.rows as unknown as { fileId: string }[]).map((row) => row.fileId));
  },
};
