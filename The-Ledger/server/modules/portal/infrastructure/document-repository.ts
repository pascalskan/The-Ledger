import { and, asc, desc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { tenantScope, tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { ShareCategory, ShareKind } from "../domain/document";
import type { ClientShares, SharePosition, ShareRecord, ShareRepository } from "../domain/document-repository";
import { documentShares, shareObservations } from "./schema";

// portal.document_shares and portal.share_observations.

const table = documentShares;

const columns = {
  shareId: table.shareId,
  clientId: table.clientId,
  siteId: table.siteId,
  jobId: table.jobId,
  kind: table.kind,
  category: table.category,
  title: table.title,
  reportSubmissionId: table.reportSubmissionId,
  sourceFileId: table.sourceFileId,
  uploadId: table.uploadId,
  correctionNo: table.correctionNo,
  workSummary: table.workSummary,
  storageKey: table.storageKey,
  contentType: table.contentType,
  sizeBytes: table.sizeBytes,
  status: table.status,
  sharedBy: table.sharedBy,
  sharedAt: table.sharedAt,
  position: sql<string>`to_char(${table.sharedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  revokedBy: table.revokedBy,
  revokedAt: table.revokedAt,
};

const rows = (uow: UnitOfWork, ...matching: (SQL | undefined)[]) =>
  uow.tx
    .select(columns)
    .from(table)
    .where(
      matching.some((condition) => condition !== undefined)
        ? tenantWhere(table, uow.context, ...matching)
        : tenantScope(table, uow.context),
    );

async function records(found: PromiseLike<unknown>): Promise<ShareRecord[]> {
  return ((await found) as ShareRecord[]).map((row) => ({
    ...row,
    kind: row.kind as ShareKind,
    category: row.category as ShareCategory,
  }));
}

const one = async (found: PromiseLike<unknown>) => (await records(found))[0] ?? null;

const anyOf = (column: typeof table.siteId | typeof table.jobId, ids: readonly string[]) =>
  sql`${column} = ANY(${sql.param([...ids])}::uuid[])`;

const before = (after: SharePosition | null): SQL | undefined =>
  after === null
    ? undefined
    : sql`(${table.sharedAt}, ${table.shareId}) < (${after.position}::timestamptz, ${after.shareId}::uuid)`;

const newestFirst = [desc(table.sharedAt), desc(table.shareId)];

/** Every portal read goes through this: the client's, active, and of a site in scope (§4.4). */
const reached = ({ clientId, siteIds }: ClientShares): (SQL | undefined)[] => [
  eq(table.clientId, clientId),
  eq(table.status, "active"),
  siteIds === "all" ? undefined : anyOf(table.siteId, siteIds),
];

export const shareRepository: ShareRepository<UnitOfWork> = {
  async insert(uow, share) {
    const row = tenantValues(table, uow.context, share);
    const result = await uow.tx.execute(
      sql`INSERT INTO ${table} (company_id, client_id, site_id, job_id, kind, category, title, report_submission_id,
            source_file_id, upload_id, correction_no, work_summary, storage_key, content_type, size_bytes, shared_by)
          VALUES (${row.companyId}, ${row.clientId}, ${row.siteId}, ${row.jobId}, ${row.kind}, ${row.category},
                  ${row.title}, ${row.reportSubmissionId}, ${row.sourceFileId}, ${row.uploadId}, ${row.correctionNo},
                  ${row.workSummary}, ${row.storageKey}, ${row.contentType}, ${row.sizeBytes}, ${row.sharedBy})
          RETURNING share_id`,
    );
    return (result.rows[0] as { share_id: string }).share_id;
  },

  async insertLines(uow, shareId, lines) {
    if (lines.length === 0) return;
    const values = lines.map((line) => {
      const row = tenantValues(shareObservations, uow.context, { shareId, ...line });
      return sql`(${row.companyId}, ${row.shareId}, ${row.lineNo}, ${row.type}, ${row.description})`;
    });
    await uow.tx.execute(
      sql`INSERT INTO ${shareObservations} (company_id, share_id, line_no, type, description)
          VALUES ${sql.join(values, sql`, `)}`,
    );
  },

  find: (uow, shareId) => one(rows(uow, eq(table.shareId, shareId))),

  lock: (uow, shareId) => one(rows(uow, eq(table.shareId, shareId)).for("no key update")),

  async revoke(uow, shareId, revokedBy) {
    await uow.tx
      .update(table)
      .set({ status: "revoked", revokedBy, revokedAt: sql`clock_timestamp()` })
      .where(tenantWhere(table, uow.context, eq(table.shareId, shareId)));
  },

  lines: (uow, shareId) =>
    uow.tx
      .select({
        lineNo: shareObservations.lineNo,
        type: shareObservations.type,
        description: shareObservations.description,
      })
      .from(shareObservations)
      .where(tenantWhere(shareObservations, uow.context, eq(shareObservations.shareId, shareId)))
      .orderBy(asc(shareObservations.lineNo)),

  listForStaff: (uow, { managed, jobId, siteId }, after, limit) =>
    records(
      rows(
        uow,
        managed === null
          ? undefined
          : or(anyOf(table.jobId, managed.jobIds), and(isNull(table.jobId), anyOf(table.siteId, managed.siteIds))),
        jobId === null ? undefined : eq(table.jobId, jobId),
        siteId === null ? undefined : eq(table.siteId, siteId),
        before(after),
      )
        .orderBy(...newestFirst)
        .limit(limit),
    ),

  listForClient: (uow, client, { siteId, jobId, category }, after, limit) =>
    records(
      rows(
        uow,
        and(...reached(client)),
        siteId === null ? undefined : eq(table.siteId, siteId),
        jobId === null ? undefined : eq(table.jobId, jobId),
        category === null ? undefined : eq(table.category, category),
        before(after),
      )
        .orderBy(...newestFirst)
        .limit(limit),
    ),

  findForClient: (uow, client, shareId) => one(rows(uow, and(...reached(client)), eq(table.shareId, shareId))),
};
