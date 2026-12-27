import { asc, eq, getTableColumns, gt, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { CalendarDate } from "../domain/calendar-date";
import type { UserId } from "../domain/ids";
import {
  JOB_ITEMS,
  type JobItemDate,
  type JobItemDates,
  type JobItemId,
  type JobItemKind,
  type JobItemRecord,
  type JobItemRepository,
  type JobItemStatus,
} from "../domain/job-items";
import type { JobId } from "../domain/job-ids";
import { LOCK_STRENGTH } from "./locks";
import { jobDeliverables, jobMilestones } from "./schema";
import { onlyRow, sameCompany } from "./scoped";

// Milestones and deliverables, one repository for both. The insert is an SQL template because the
// builder names every column, and the grant is by column (§3.10).

/** Items are the company's for who reaches every job, and nobody else's (§4.3). */
function itemsIn(uow: UnitOfWork, scope: Scope): SQL | undefined {
  sameCompany(uow, scope);
  return scope.jobs === "all" ? undefined : sql`false`;
}

function repository<K extends JobItemKind>(
  kind: K,
  own: typeof jobMilestones | typeof jobDeliverables,
): JobItemRepository<UnitOfWork, K> {
  const { idField } = JOB_ITEMS[kind];
  const dateFields = JOB_ITEMS[kind].dates as readonly JobItemDate<K>[];
  // The tables differ in the id and the dates alone, and both are reached by name.
  const table = own as typeof jobMilestones;
  const columns = getTableColumns(own) as Readonly<Record<string, PgColumn>>;
  const id = columns[idField]!;

  const toRecord = (row: typeof jobMilestones.$inferSelect): JobItemRecord<K> => {
    const named = row as unknown as Readonly<Record<string, unknown>>;
    return {
      itemId: named[idField] as JobItemId,
      jobId: row.jobId as JobId,
      createdBy: row.createdBy as UserId,
      title: row.title,
      description: row.description,
      status: row.status as JobItemStatus<K>,
      dates: Object.fromEntries(
        dateFields.map((field) => [field, named[field] as CalendarDate | null]),
      ) as JobItemDates<K>,
      removedAt: row.removedAt,
    };
  };

  const one = (uow: UnitOfWork, scope: Scope, itemId: JobItemId) =>
    tenantWhere(table, uow.context, itemsIn(uow, scope), eq(id, itemId));

  const written = (rows: (typeof jobMilestones.$inferSelect)[]): JobItemRecord<K> => {
    onlyRow(rows);
    return toRecord(rows[0]!);
  };

  return Object.freeze<JobItemRepository<UnitOfWork, K>>({
    async find(uow, scope, itemId) {
      const [row] = await uow.tx.select().from(table).where(one(uow, scope, itemId));
      return row === undefined ? null : toRecord(row);
    },

    async lock(uow, scope, itemId) {
      const [row] = await uow.tx.select().from(table).where(one(uow, scope, itemId)).for(LOCK_STRENGTH.no_key_update);
      return row === undefined ? null : toRecord(row);
    },

    async list(uow, scope, jobId, after, limit) {
      const rows = await uow.tx
        .select()
        .from(table)
        .where(
          tenantWhere(
            table,
            uow.context,
            itemsIn(uow, scope),
            eq(table.jobId, jobId),
            after === null ? undefined : gt(id, after),
          ),
        )
        .orderBy(asc(id))
        .limit(limit);
      return rows.map(toRecord);
    },

    async insert(uow, item) {
      const { companyId } = tenantValues(table, uow.context, {
        milestoneId: item.itemId,
        jobId: item.jobId,
        title: item.title.value,
        status: item.status,
        createdBy: item.createdBy,
      });
      const row: readonly (readonly [PgColumn, string | null])[] = [
        [table.companyId, companyId],
        [id, item.itemId],
        [table.jobId, item.jobId],
        [table.title, item.title.value],
        [table.description, item.description?.value ?? null],
        [table.status, item.status],
        ...dateFields.map((field) => [columns[field]!, item.dates[field] ?? null] as const),
        [table.createdBy, item.createdBy],
      ];
      const names = sql.join(row.map(([column]) => sql.identifier(column.name)), sql`, `);
      const values = sql.join(row.map(([, value]) => sql`${value}`), sql`, `);
      const result = await uow.tx.execute(
        sql`INSERT INTO ${own} (${names}) VALUES (${values}) ON CONFLICT DO NOTHING RETURNING 1`,
      );
      return result.rows.length === 1;
    },

    async update(uow, scope, itemId, change) {
      return written(
        await uow.tx
          .update(table)
          // Drizzle leaves out a column whose value is undefined; a date is set by its field's name.
          .set({
            title: change.title?.value,
            description: change.description === undefined ? undefined : (change.description?.value ?? null),
            status: change.status,
            ...(change.dates as Readonly<Record<string, string | null>> | undefined),
            updatedAt: sql`clock_timestamp()`,
          })
          .where(one(uow, scope, itemId))
          .returning(),
      );
    },

    async remove(uow, scope, itemId, removedBy) {
      return written(
        await uow.tx
          .update(table)
          .set({ removedAt: sql`clock_timestamp()`, removedBy, updatedAt: sql`clock_timestamp()` })
          .where(one(uow, scope, itemId))
          .returning(),
      );
    },
  });
}

export const milestoneRepository = repository("milestone", jobMilestones);
export const deliverableRepository = repository("deliverable", jobDeliverables);
