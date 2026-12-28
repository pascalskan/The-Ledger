import { and, asc, eq, gte, inArray, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import { SITE_DETAIL_STATUSES, type Scope } from "../domain/access-policy";
import type { CalendarDate } from "../domain/calendar-date";
import type { ClientId, SiteId, UserId } from "../domain/ids";
import { isOpenJob, JOB_STATUSES, type JobStatus } from "../domain/job";
import type { JobId } from "../domain/job-ids";
import type { JobViewRecord } from "../domain/job-records";
import type { JobRepository, JobStatusChange } from "../domain/job-repositories";
import { SCHEDULE_STATUSES } from "../domain/schedule";
import { heldBy, jobsIn } from "./job-scoped";
import { LOCK_STRENGTH } from "./locks";
import { clients, jobs, siteContacts, sites } from "./schema";
import { anyOf, onlyRow } from "./scoped";

// T3-8. The insert is a SQL template because the grants are column by column.

// Named one by one, not as "not closed": only so can the status index leave the history out.
const notFinal = (): SQL => inArray(jobs.status, JOB_STATUSES.filter(isOpenJob));
/** A job's last day. */
const lastDayOfJob = sql`coalesce(${jobs.scheduledEndDate}, ${jobs.scheduledDate})`;

/** Jobs with their client's and site's names, in one query (§6.3). */
const views = (uow: UnitOfWork) =>
  uow.tx
    .select({
      job: jobs,
      clientName: clients.name,
      siteName: sites.name,
      street: sites.addressStreet,
      city: sites.addressCity,
      postcode: sites.addressPostcode,
      country: sites.addressCountry,
    })
    .from(jobs)
    .innerJoin(clients, and(eq(clients.companyId, jobs.companyId), eq(clients.clientId, jobs.clientId)))
    .innerJoin(sites, and(eq(sites.companyId, jobs.companyId), eq(sites.siteId, jobs.siteId)));

type ViewRow = Awaited<ReturnType<typeof views>>[number];

function toView({ job, clientName, siteName, street, city, postcode, country }: ViewRow): JobViewRecord {
  const { companyId: _, ...row } = job;
  return {
    ...row,
    jobId: row.jobId as JobId,
    clientId: row.clientId as ClientId,
    siteId: row.siteId as SiteId,
    status: row.status as JobStatus,
    assignedPmId: row.assignedPmId as UserId,
    scheduledDate: row.scheduledDate as CalendarDate,
    scheduledEndDate: row.scheduledEndDate as CalendarDate | null,
    closedBy: row.closedBy as UserId | null,
    cancelledBy: row.cancelledBy as UserId | null,
    createdBy: row.createdBy as UserId,
    clientName,
    siteName,
    siteAddress: { street, city, postcode, country },
  };
}

/** The list order of §6.5, and the rows after a position in it. */
const listOrder = [asc(jobs.scheduledDate), asc(jobs.jobId)];
const afterJob = (after: { scheduledDate: string; jobId: string } | null): SQL | undefined =>
  after === null
    ? undefined
    : sql`(${jobs.scheduledDate}, ${jobs.jobId}) > (${after.scheduledDate}::date, ${after.jobId}::uuid)`;

async function updateOne(
  uow: UnitOfWork,
  scope: Scope,
  jobId: JobId,
  set: Partial<Omit<typeof jobs.$inferInsert, "updatedAt" | "completedAt" | "cancelledAt" | "closedAt">> & {
    completedAt?: SQL | null;
    cancelledAt?: SQL;
    closedAt?: SQL;
  },
): Promise<void> {
  onlyRow(
    await uow.tx
      .update(jobs)
      // Drizzle leaves out a column whose value is undefined.
      .set({ ...set, updatedAt: sql`clock_timestamp()` })
      .where(tenantWhere(jobs, uow.context, jobsIn(uow, scope), eq(jobs.jobId, jobId)))
      .returning({ jobId: jobs.jobId }),
  );
}

function statusColumns(change: JobStatusChange) {
  switch (change.status) {
    case "scheduled":
      return { status: change.status };
    case "active":
      return { status: change.status, completedAt: null };
    case "pending_closure":
      return { status: change.status, completedAt: sql`clock_timestamp()` };
    case "cancelled":
      return {
        status: change.status,
        cancelledAt: sql`clock_timestamp()`,
        cancelledBy: change.cancelledBy,
        cancellationReason: change.reason?.value ?? null,
      };
  }
}

export const jobRepository: JobRepository<UnitOfWork> = {
  async insertJob(uow, job) {
    const row = tenantValues(jobs, uow.context, {
      jobId: job.jobId,
      clientId: job.clientId,
      siteId: job.siteId,
      title: job.title.value,
      description: job.description?.value ?? null,
      assignedPmId: job.assignedPmId,
      scheduledDate: job.dates.start,
      scheduledEndDate: job.dates.end,
      createdBy: job.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${jobs}
            (company_id, job_id, client_id, site_id, title, description, assigned_pm_id, scheduled_date,
             scheduled_end_date, created_by)
          VALUES (${row.companyId}, ${row.jobId}, ${row.clientId}, ${row.siteId}, ${row.title},
                  ${row.description}, ${row.assignedPmId}, ${row.scheduledDate}, ${row.scheduledEndDate},
                  ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING job_id`,
    );
    return result.rows.length === 1;
  },

  async lockJob(uow, jobId, lock) {
    const rows = await uow.tx
      .select({ jobId: jobs.jobId })
      .from(jobs)
      .where(tenantWhere(jobs, uow.context, eq(jobs.jobId, jobId)))
      .for(LOCK_STRENGTH[lock]);
    return rows.length === 1;
  },

  async findJob(uow, scope, jobId) {
    const [row] = await views(uow).where(
      tenantWhere(jobs, uow.context, jobsIn(uow, scope), eq(jobs.jobId, jobId)),
    );
    return row === undefined ? null : toView(row);
  },

  async listJobs(uow, scope, { status, clientId, siteId, assignedPmId, unavailablePmIds }, after, limit) {
    const rows = await views(uow)
      .where(
        tenantWhere(
          jobs,
          uow.context,
          jobsIn(uow, scope),
          status === undefined ? undefined : eq(jobs.status, status),
          clientId === undefined ? undefined : eq(jobs.clientId, clientId),
          siteId === undefined ? undefined : eq(jobs.siteId, siteId),
          assignedPmId === undefined ? undefined : eq(jobs.assignedPmId, assignedPmId),
          unavailablePmIds === undefined ? undefined : anyOf(jobs.assignedPmId, unavailablePmIds),
          unavailablePmIds === undefined ? undefined : notFinal(),
          afterJob(after),
        ),
      )
      .orderBy(...listOrder)
      .limit(limit);
    return rows.map(toView);
  },

  async listSchedule(uow, scope, bounds, { assignedPmId, workerId }, after, limit) {
    // Company, scope and filters are conditions of each branch (§4.12).
    const branch = (...conditions: (SQL | undefined)[]) =>
      uow.tx
        .select({ jobId: jobs.jobId })
        .from(jobs)
        .where(
          tenantWhere(
            jobs,
            uow.context,
            jobsIn(uow, scope),
            assignedPmId === undefined ? undefined : eq(jobs.assignedPmId, assignedPmId),
            workerId === undefined ? undefined : heldBy(workerId),
            ...conditions,
          ),
        );
    const inWindow = branch(
      inArray(jobs.status, [...SCHEDULE_STATUSES]),
      gte(jobs.scheduledDate, bounds.startsFrom),
      lte(jobs.scheduledDate, bounds.startsTo),
      gte(lastDayOfJob, bounds.endsFrom),
    );
    // `isOverdue`: a `pending_closure` job is finished.
    const overdue = () => branch(inArray(jobs.status, ["scheduled", "active"]), lt(lastDayOfJob, bounds.today));
    const rows = await views(uow)
      .where(
        tenantWhere(
          jobs,
          uow.context,
          // An array, so that the jobs are read by their key: as `IN`, the whole table is scanned.
          sql`${jobs.jobId} = ANY(ARRAY(${bounds.withOverdue ? union(inWindow, overdue()) : inWindow}))`,
          afterJob(after),
        ),
      )
      .orderBy(...listOrder)
      .limit(limit);
    return rows.map(toView);
  },

  async listJobPmIds(uow, scope) {
    const rows = await uow.tx
      .selectDistinct({ userId: jobs.assignedPmId })
      .from(jobs)
      .where(tenantWhere(jobs, uow.context, jobsIn(uow, scope), notFinal()));
    return rows.map((row) => row.userId as UserId);
  },

  async updateJob(uow, scope, jobId, change) {
    await updateOne(uow, scope, jobId, {
      title: change.title?.value,
      description: change.description === undefined ? undefined : (change.description?.value ?? null),
      assignedPmId: change.assignedPmId,
      scheduledDate: change.dates?.start,
      scheduledEndDate: change.dates?.end,
    });
  },

  async setJobStatus(uow, scope, jobId, change) {
    await updateOne(uow, scope, jobId, statusColumns(change));
  },

  async closeJob(uow, scope, jobId, closedBy, notes) {
    await updateOne(uow, scope, jobId, {
      status: "closed",
      closedAt: sql`clock_timestamp()`,
      closedBy,
      closureNotes: notes?.value ?? null,
    });
  },

  async readSiteDetails(uow, scope, jobIds) {
    if (jobIds.length === 0) return [];
    const found = await uow.tx
      .select({ jobId: jobs.jobId, siteId: sites.siteId, accessNotes: sites.accessNotes })
      .from(jobs)
      .innerJoin(sites, and(eq(sites.companyId, jobs.companyId), eq(sites.siteId, jobs.siteId)))
      .where(
        tenantWhere(
          jobs,
          uow.context,
          jobsIn(uow, scope),
          anyOf(jobs.jobId, jobIds),
          inArray(jobs.status, [...SITE_DETAIL_STATUSES]),
        ),
      );
    if (found.length === 0) return [];
    const contacts = await uow.tx
      .select({
        siteId: siteContacts.siteId,
        kind: siteContacts.kind,
        name: siteContacts.name,
        role: siteContacts.role,
        phone: siteContacts.phone,
        email: siteContacts.email,
      })
      .from(siteContacts)
      .where(
        tenantWhere(
          siteContacts,
          uow.context,
          anyOf(siteContacts.siteId, [...new Set(found.map((job) => job.siteId))]),
          isNull(siteContacts.removedAt),
        ),
      )
      .orderBy(asc(siteContacts.contactId));
    return found.map(({ jobId, siteId, accessNotes }) => ({
      jobId: jobId as JobId,
      accessNotes,
      contacts: contacts
        .filter((contact) => contact.siteId === siteId)
        .map(({ siteId: _siteId, ...contact }) => contact),
    }));
  },

  async hasOpenJobAtSite(uow, scope, siteId) {
    const rows = await uow.tx
      .select({ jobId: jobs.jobId })
      .from(jobs)
      .where(tenantWhere(jobs, uow.context, jobsIn(uow, scope), eq(jobs.siteId, siteId), notFinal()))
      .limit(1);
    return rows.length === 1;
  },

  async hasOpenJobManagedBy(uow, scope, siteId, userId) {
    const rows = await uow.tx
      .select({ jobId: jobs.jobId })
      .from(jobs)
      .where(
        tenantWhere(
          jobs,
          uow.context,
          jobsIn(uow, scope),
          eq(jobs.assignedPmId, userId),
          eq(jobs.siteId, siteId),
          notFinal(),
        ),
      )
      .limit(1);
    return rows.length === 1;
  },

  async readJobContexts(uow, scope, jobIds) {
    if (jobIds.length === 0) return [];
    const rows = await uow.tx
      .select({
        jobId: jobs.jobId,
        title: jobs.title,
        status: jobs.status,
        siteId: jobs.siteId,
        assignedPmId: jobs.assignedPmId,
        completedAt: jobs.completedAt,
      })
      .from(jobs)
      .where(tenantWhere(jobs, uow.context, jobsIn(uow, scope), anyOf(jobs.jobId, jobIds)));
    return rows.map((row) => ({
      ...row,
      jobId: row.jobId as JobId,
      status: row.status as JobStatus,
      siteId: row.siteId as SiteId,
      assignedPmId: row.assignedPmId as UserId,
    }));
  },

  async listManagedJobIds(uow, scope, pmId, statuses) {
    if (statuses !== undefined && statuses.length === 0) return [];
    const rows = await uow.tx
      .select({ jobId: jobs.jobId })
      .from(jobs)
      .where(
        tenantWhere(
          jobs,
          uow.context,
          jobsIn(uow, scope),
          eq(jobs.assignedPmId, pmId),
          statuses === undefined ? undefined : inArray(jobs.status, [...statuses]),
        ),
      )
      // With statuses, the order of the index by manager and status: a long history is not walked.
      .orderBy(...(statuses === undefined ? [] : [asc(jobs.status), asc(jobs.jobId)]));
    return rows.map((row) => row.jobId as JobId);
  },
};
