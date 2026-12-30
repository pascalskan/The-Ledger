import { and, asc, desc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { EndReason, TargetType } from "../domain/asset";
import type { AssignmentRecord, AssignmentRepository } from "../domain/asset-repositories";
import { anyOf, onlyRow, positionOf } from "./common";
import { assetAssignments as assignments } from "./schema";

// T4a-10.

const columns = {
  assignmentId: assignments.assignmentId,
  assetId: assignments.assetId,
  targetType: assignments.targetType,
  jobId: assignments.jobId,
  workerId: assignments.workerId,
  siteId: assignments.siteId,
  assignedBy: assignments.assignedBy,
  assignedAt: assignments.assignedAt,
  endedAt: assignments.endedAt,
  endedBy: assignments.endedBy,
  endReason: assignments.endReason,
  position: positionOf(assignments.assignedAt),
};

const select = (uow: UnitOfWork) => uow.tx.select(columns).from(assignments);

const toAssignment = (row: Awaited<ReturnType<typeof select>>[number]): AssignmentRecord => ({
  ...row,
  targetType: row.targetType as TargetType,
  endReason: row.endReason as EndReason | null,
});

export const TARGET_COLUMN = {
  job: assignments.jobId,
  worker: assignments.workerId,
  site: assignments.siteId,
} as const satisfies Record<TargetType, AnyPgColumn>;

export const assignmentRepository: AssignmentRepository<UnitOfWork> = {
  async insert(uow, assignment) {
    const row = tenantValues(assignments, uow.context, { ...assignment });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${assignments} (company_id, assignment_id, asset_id, target_type, job_id, worker_id, site_id,
            assigned_by)
          VALUES (${row.companyId}, ${row.assignmentId}, ${row.assetId}, ${row.targetType}, ${row.jobId},
            ${row.workerId}, ${row.siteId}, ${row.assignedBy})
          ON CONFLICT DO NOTHING RETURNING assignment_id`,
    );
    return result.rows.length === 1;
  },

  async find(uow, assignmentId) {
    const [row] = await select(uow).where(
      tenantWhere(assignments, uow.context, eq(assignments.assignmentId, assignmentId)),
    );
    return row === undefined ? null : toAssignment(row);
  },

  async readByIds(uow, assignmentIds) {
    if (assignmentIds.length === 0) return [];
    const rows = await select(uow).where(
      tenantWhere(assignments, uow.context, anyOf(assignments.assignmentId, assignmentIds)),
    );
    return rows.map(toAssignment);
  },

  async openOf(uow, assetIds) {
    if (assetIds.length === 0) return new Map();
    const rows = await select(uow).where(
      tenantWhere(assignments, uow.context, anyOf(assignments.assetId, assetIds), isNull(assignments.endedAt)),
    );
    return new Map(rows.map((row) => [row.assetId, toAssignment(row)]));
  },

  async end(uow, assignmentId, by, reason) {
    onlyRow(
      await uow.tx
        .update(assignments)
        .set({ endedAt: sql`clock_timestamp()`, endedBy: by, endReason: reason })
        .where(tenantWhere(assignments, uow.context, eq(assignments.assignmentId, assignmentId)))
        .returning({ assignmentId: assignments.assignmentId }),
    );
  },

  async listTouching(uow, assetIds, from, to) {
    if (assetIds.length === 0) return [];
    const rows = await select(uow).where(
      tenantWhere(
        assignments,
        uow.context,
        anyOf(assignments.assetId, assetIds),
        or(isNull(assignments.endedAt), and(gte(assignments.endedAt, from), lte(assignments.assignedAt, to))),
      ),
    );
    return rows.map(toAssignment);
  },

  async history(uow, assetId, after, limit) {
    const rows = await select(uow)
      .where(
        tenantWhere(
          assignments,
          uow.context,
          eq(assignments.assetId, assetId),
          after === null
            ? undefined
            : sql`(${assignments.assignedAt}, ${assignments.assignmentId}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(assignments.assignedAt), desc(assignments.assignmentId))
      .limit(limit);
    return rows.map(toAssignment);
  },

  async listOpenOnJob(uow, jobId) {
    const rows = await uow.tx
      .select({ assignmentId: assignments.assignmentId })
      .from(assignments)
      .where(tenantWhere(assignments, uow.context, eq(assignments.jobId, jobId), isNull(assignments.endedAt)))
      .orderBy(asc(assignments.assetId));
    return rows.map((row) => row.assignmentId);
  },

  async listOpen(uow, type, after, limit) {
    const target = TARGET_COLUMN[type];
    const rows = await select(uow)
      .where(
        tenantWhere(
          assignments,
          uow.context,
          isNull(assignments.endedAt),
          sql`${target} IS NOT NULL`,
          after === null
            ? undefined
            : sql`(${target}, ${assignments.assetId}) > (${after.first}::uuid, ${after.second}::uuid)`,
        ),
      )
      .orderBy(asc(target), asc(assignments.assetId))
      .limit(limit);
    return rows.map(toAssignment);
  },
};
