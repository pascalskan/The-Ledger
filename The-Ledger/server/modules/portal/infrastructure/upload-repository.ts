import { desc, eq, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { UploadRecord, UploadRepository } from "../domain/upload-repository";
import type { UploadType } from "../domain/upload";
import { uploads } from "./schema";

// portal.uploads.

const table = uploads;

const columns = {
  uploadId: table.uploadId,
  siteId: table.siteId,
  jobId: table.jobId,
  contentType: table.contentType,
  sizeBytes: table.sizeBytes,
  storageKey: table.storageKey,
  uploadedBy: table.uploadedBy,
  createdAt: table.createdAt,
  position: sql<string>`to_char(${table.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};

const typed = (row: Record<string, unknown>): UploadRecord =>
  ({ ...row, contentType: row.contentType as UploadType }) as UploadRecord;

const byId = (uow: UnitOfWork, uploadId: string) =>
  uow.tx.select(columns).from(table).where(tenantWhere(table, uow.context, eq(table.uploadId, uploadId)));

export const uploadRepository: UploadRepository<UnitOfWork> = {
  async insert(uow, upload) {
    const row = tenantValues(table, uow.context, upload);
    await uow.tx.execute(
      sql`INSERT INTO ${table} (company_id, upload_id, site_id, job_id, content_type, size_bytes, uploaded_by)
          VALUES (${row.companyId}, ${row.uploadId}, ${row.siteId}, ${row.jobId}, ${row.contentType},
                  ${row.sizeBytes}, ${row.uploadedBy})`,
    );
  },

  async find(uow, uploadId) {
    const [row] = await byId(uow, uploadId);
    return row === undefined ? null : typed(row);
  },

  async lock(uow, uploadId) {
    const [row] = await byId(uow, uploadId).for("no key update");
    return row === undefined ? null : typed(row);
  },

  async complete(uow, uploadId, storageKey, sizeBytes) {
    await uow.tx
      .update(table)
      .set({ storageKey, sizeBytes })
      .where(tenantWhere(table, uow.context, eq(table.uploadId, uploadId)));
  },

  recent: (uow, uploadedBy, days) =>
    uow.tx
      .select({ createdAt: table.createdAt, sizeBytes: table.sizeBytes })
      .from(table)
      .where(
        tenantWhere(
          table,
          uow.context,
          eq(table.uploadedBy, uploadedBy),
          sql`${table.createdAt} > clock_timestamp() - make_interval(days => ${days})`,
        ),
      ),

  async listCompleted(uow, { siteId, jobId }, after, limit) {
    const found = await uow.tx
      .select(columns)
      .from(table)
      .where(
        tenantWhere(
          table,
          uow.context,
          eq(table.siteId, siteId),
          jobId === null ? sql`${table.jobId} IS NULL` : eq(table.jobId, jobId),
          sql`${table.storageKey} IS NOT NULL`,
          after === null
            ? undefined
            : sql`(${table.createdAt}, ${table.uploadId}) < (${after.position}::timestamptz, ${after.uploadId}::uuid)`,
        ),
      )
      .orderBy(desc(table.createdAt), desc(table.uploadId))
      .limit(limit);
    return found.map(typed);
  },
};
