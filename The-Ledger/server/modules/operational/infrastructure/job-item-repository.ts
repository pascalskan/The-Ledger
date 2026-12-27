import { asc, eq, gt, sql, type SQL } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { CalendarDate } from "../domain/calendar-date";
import type { UserId } from "../domain/ids";
import type { JobItemId, JobItemRecord, JobItemRepository, JobItemStatus } from "../domain/job-items";
import type { JobId } from "../domain/job-ids";
import { LOCK_STRENGTH } from "./locks";
import { jobDeliverables, jobMilestones } from "./schema";
import { onlyRow, sameCompany } from "./scoped";

// Milestones and deliverables. Inserts are SQL templates because the builder names every column, and
// the grant is by column (§3.10).

/** Items are the company's for who reaches every job, and nobody else's (§4.3). */
function itemsIn(uow: UnitOfWork, scope: Scope): SQL | undefined {
  sameCompany(uow, scope);
  return scope.jobs === "all" ? undefined : sql`false`;
}

export const milestoneRepository: JobItemRepository<UnitOfWork> = {
  async find(uow, scope, itemId) {
    const [row] = await uow.tx
      .select()
      .from(jobMilestones)
      .where(tenantWhere(jobMilestones, uow.context, itemsIn(uow, scope), eq(jobMilestones.milestoneId, itemId)));
    return row === undefined ? null : toMilestone(row);
  },

  async lock(uow, itemId) {
    const locked = await uow.tx
      .select({ id: jobMilestones.milestoneId })
      .from(jobMilestones)
      .where(tenantWhere(jobMilestones, uow.context, eq(jobMilestones.milestoneId, itemId)))
      .for(LOCK_STRENGTH.no_key_update);
    return locked.length === 1;
  },

  async list(uow, scope, jobId, after, limit) {
    const rows = await uow.tx
      .select()
      .from(jobMilestones)
      .where(
        tenantWhere(
          jobMilestones,
          uow.context,
          itemsIn(uow, scope),
          eq(jobMilestones.jobId, jobId),
          after === null ? undefined : gt(jobMilestones.milestoneId, after),
        ),
      )
      .orderBy(asc(jobMilestones.milestoneId))
      .limit(limit);
    return rows.map(toMilestone);
  },

  async insert(uow, item) {
    const row = tenantValues(jobMilestones, uow.context, {
      milestoneId: item.itemId,
      jobId: item.jobId,
      title: item.title.value,
      description: item.description?.value ?? null,
      status: item.status,
      targetDate: item.dates.targetDate ?? null,
      completedDate: item.dates.completedDate ?? null,
      createdBy: item.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${jobMilestones}
            (company_id, milestone_id, job_id, title, description, status, target_date, completed_date, created_by)
          VALUES (${row.companyId}, ${row.milestoneId}, ${row.jobId}, ${row.title}, ${row.description},
                  ${row.status}, ${row.targetDate}, ${row.completedDate}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING milestone_id`,
    );
    return result.rows.length === 1;
  },

  async update(uow, scope, itemId, change) {
    onlyRow(
      await uow.tx
        .update(jobMilestones)
        // Drizzle leaves out a column whose value is undefined.
        .set({
          title: change.title?.value,
          description: change.description === undefined ? undefined : (change.description?.value ?? null),
          status: change.status,
          targetDate: change.dates?.targetDate,
          completedDate: change.dates?.completedDate,
          updatedAt: sql`clock_timestamp()`,
        })
        .where(tenantWhere(jobMilestones, uow.context, itemsIn(uow, scope), eq(jobMilestones.milestoneId, itemId)))
        .returning({ id: jobMilestones.milestoneId }),
    );
  },

  async remove(uow, scope, itemId, removedBy) {
    onlyRow(
      await uow.tx
        .update(jobMilestones)
        .set({ removedAt: sql`clock_timestamp()`, removedBy, updatedAt: sql`clock_timestamp()` })
        .where(tenantWhere(jobMilestones, uow.context, itemsIn(uow, scope), eq(jobMilestones.milestoneId, itemId)))
        .returning({ id: jobMilestones.milestoneId }),
    );
  },
};

export const deliverableRepository: JobItemRepository<UnitOfWork> = {
  async find(uow, scope, itemId) {
    const [row] = await uow.tx
      .select()
      .from(jobDeliverables)
      .where(tenantWhere(jobDeliverables, uow.context, itemsIn(uow, scope), eq(jobDeliverables.deliverableId, itemId)));
    return row === undefined ? null : toDeliverable(row);
  },

  async lock(uow, itemId) {
    const locked = await uow.tx
      .select({ id: jobDeliverables.deliverableId })
      .from(jobDeliverables)
      .where(tenantWhere(jobDeliverables, uow.context, eq(jobDeliverables.deliverableId, itemId)))
      .for(LOCK_STRENGTH.no_key_update);
    return locked.length === 1;
  },

  async list(uow, scope, jobId, after, limit) {
    const rows = await uow.tx
      .select()
      .from(jobDeliverables)
      .where(
        tenantWhere(
          jobDeliverables,
          uow.context,
          itemsIn(uow, scope),
          eq(jobDeliverables.jobId, jobId),
          after === null ? undefined : gt(jobDeliverables.deliverableId, after),
        ),
      )
      .orderBy(asc(jobDeliverables.deliverableId))
      .limit(limit);
    return rows.map(toDeliverable);
  },

  async insert(uow, item) {
    const row = tenantValues(jobDeliverables, uow.context, {
      deliverableId: item.itemId,
      jobId: item.jobId,
      title: item.title.value,
      description: item.description?.value ?? null,
      status: item.status,
      issuedDate: item.dates.issuedDate ?? null,
      createdBy: item.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${jobDeliverables}
            (company_id, deliverable_id, job_id, title, description, status, issued_date, created_by)
          VALUES (${row.companyId}, ${row.deliverableId}, ${row.jobId}, ${row.title}, ${row.description},
                  ${row.status}, ${row.issuedDate}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING deliverable_id`,
    );
    return result.rows.length === 1;
  },

  async update(uow, scope, itemId, change) {
    onlyRow(
      await uow.tx
        .update(jobDeliverables)
        .set({
          title: change.title?.value,
          description: change.description === undefined ? undefined : (change.description?.value ?? null),
          status: change.status,
          issuedDate: change.dates?.issuedDate,
          updatedAt: sql`clock_timestamp()`,
        })
        .where(tenantWhere(jobDeliverables, uow.context, itemsIn(uow, scope), eq(jobDeliverables.deliverableId, itemId)))
        .returning({ id: jobDeliverables.deliverableId }),
    );
  },

  async remove(uow, scope, itemId, removedBy) {
    onlyRow(
      await uow.tx
        .update(jobDeliverables)
        .set({ removedAt: sql`clock_timestamp()`, removedBy, updatedAt: sql`clock_timestamp()` })
        .where(tenantWhere(jobDeliverables, uow.context, itemsIn(uow, scope), eq(jobDeliverables.deliverableId, itemId)))
        .returning({ id: jobDeliverables.deliverableId }),
    );
  },
};

const common = (row: typeof jobMilestones.$inferSelect | typeof jobDeliverables.$inferSelect) => ({
  jobId: row.jobId as JobId,
  createdBy: row.createdBy as UserId,
  title: row.title,
  description: row.description,
  status: row.status as JobItemStatus,
  removedAt: row.removedAt,
});

const toMilestone = (row: typeof jobMilestones.$inferSelect): JobItemRecord => ({
  ...common(row),
  itemId: row.milestoneId as JobItemId,
  dates: {
    targetDate: row.targetDate as CalendarDate | null,
    completedDate: row.completedDate as CalendarDate | null,
  },
});

const toDeliverable = (row: typeof jobDeliverables.$inferSelect): JobItemRecord => ({
  ...common(row),
  itemId: row.deliverableId as JobItemId,
  dates: { issuedDate: row.issuedDate as CalendarDate | null },
});
