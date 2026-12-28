import { asc, eq, gt, isNull, ne, sql, type SQL } from "drizzle-orm";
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

interface ItemList<K extends JobItemKind> {
  readonly table: typeof jobMilestones | typeof jobDeliverables;
  readonly dates: Readonly<Record<JobItemDate<K>, PgColumn>>;
}

/** Each date is the column of its own table under its own name, which is what `.set` writes by. */
const LISTS: { readonly [K in JobItemKind]: ItemList<K> } = {
  milestone: {
    table: jobMilestones,
    dates: {
      targetDate: jobMilestones.targetDate,
      completedDate: jobMilestones.completedDate,
    } satisfies Pick<typeof jobMilestones, JobItemDate<"milestone">>,
  },
  deliverable: {
    table: jobDeliverables,
    dates: { issuedDate: jobDeliverables.issuedDate } satisfies Pick<typeof jobDeliverables, JobItemDate<"deliverable">>,
  },
};

function repository<K extends JobItemKind>(kind: K): JobItemRepository<UnitOfWork, K> {
  const { table: own, dates } = LISTS[kind];
  const dateFields = JOB_ITEMS[kind].dates as readonly JobItemDate<K>[];
  // The two tables name every column they share alike, the id included.
  const table = own as typeof jobMilestones;

  const toRecord = (row: typeof jobMilestones.$inferSelect): JobItemRecord<K> => {
    const named: Readonly<Record<string, unknown>> = row;
    return {
      itemId: row.itemId as JobItemId,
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
    tenantWhere(table, uow.context, itemsIn(uow, scope), eq(table.itemId, itemId));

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
            after === null ? undefined : gt(table.itemId, after),
          ),
        )
        .orderBy(asc(table.itemId))
        .limit(limit);
      return rows.map(toRecord);
    },

    async listUnfinishedIds(uow, scope, jobId) {
      const rows = await uow.tx
        .select({ itemId: table.itemId })
        .from(table)
        .where(
          tenantWhere(
            table,
            uow.context,
            itemsIn(uow, scope),
            eq(table.jobId, jobId),
            ne(table.status, JOB_ITEMS[kind].finished),
            isNull(table.removedAt),
          ),
        )
        .orderBy(asc(table.itemId));
      return rows.map((row) => row.itemId as JobItemId);
    },

    async insert(uow, item) {
      const { companyId } = tenantValues(table, uow.context, {
        itemId: item.itemId,
        jobId: item.jobId,
        title: item.title.value,
        status: item.status,
        createdBy: item.createdBy,
      });
      const row: readonly (readonly [PgColumn, string | null])[] = [
        [table.companyId, companyId],
        [table.itemId, item.itemId],
        [table.jobId, item.jobId],
        [table.title, item.title.value],
        [table.description, item.description?.value ?? null],
        [table.status, item.status],
        ...dateFields.map((field) => [dates[field], item.dates[field]] as const),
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
          // Drizzle leaves out a column whose value is undefined, and a key it does not know without a
          // word: the dates are those of `LISTS`, each a column of the table.
          .set({
            title: change.title?.value,
            description: change.description === undefined ? undefined : (change.description?.value ?? null),
            status: change.status,
            ...Object.fromEntries(dateFields.map((field) => [field, change.dates?.[field]])),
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

export const milestoneRepository = repository("milestone");
export const deliverableRepository = repository("deliverable");
