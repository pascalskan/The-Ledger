import { and, asc, count, eq, gte, gt, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { tenantWhere, type UnitOfWork } from "../../../platform";
import { addDays, JOB_RANGE_MAX_DAYS, type CalendarDate } from "../domain/calendar-date";
import type { ClientStatus } from "../domain/client";
import type { ClientJob, ClientJobFilter, ClientSiteFilter, PortalReadRepository, SiteSelection } from "../domain/portal-reads";
import type { JobStatus } from "../domain/job";
import type { SiteStatus, SiteType } from "../domain/site";
import { clients, jobAssignments, jobDeliverables, jobMilestones, jobs, shifts, sites } from "./schema";
import { anyOf } from "./scoped";

// The portal's reads (Phase 6a §4.1). Every query names its columns, holds the company and, but for
// the manager's sites, the client.

const sitesOf = (siteIds: SiteSelection, column: typeof sites.siteId | typeof jobs.siteId) =>
  siteIds === "all" ? undefined : anyOf(column, siteIds);

const siteConditions = ({ clientId, siteIds, statuses }: ClientSiteFilter): SQL | undefined =>
  and(
    eq(sites.clientId, clientId),
    sitesOf(siteIds, sites.siteId),
    sql`${sites.status} = ANY(${sql.param([...statuses])}::text[])`,
  );

const jobConditions = ({ clientId, siteIds, statuses, jobIds }: ClientJobFilter): SQL | undefined =>
  and(
    eq(jobs.clientId, clientId),
    sitesOf(siteIds, jobs.siteId),
    sql`${jobs.status} = ANY(${sql.param([...statuses])}::text[])`,
    jobIds === undefined ? undefined : anyOf(jobs.jobId, jobIds),
  );

const jobRows = (uow: UnitOfWork) =>
  uow.tx
    .select({
      jobId: jobs.jobId,
      title: jobs.title,
      siteId: jobs.siteId,
      siteName: sites.name,
      scheduledDate: jobs.scheduledDate,
      scheduledEndDate: jobs.scheduledEndDate,
      status: jobs.status,
      internalManagerUserId: jobs.assignedPmId,
    })
    .from(jobs)
    .innerJoin(sites, and(eq(sites.companyId, jobs.companyId), eq(sites.siteId, jobs.siteId)));

type JobRow = Awaited<ReturnType<typeof jobRows>>[number];

const toJob = (row: JobRow): ClientJob => ({
  ...row,
  scheduledDate: row.scheduledDate as CalendarDate,
  scheduledEndDate: row.scheduledEndDate as CalendarDate | null,
  status: row.status as JobStatus,
});

const jobOrder = [asc(jobs.scheduledDate), asc(jobs.jobId)];

/** The join that keeps a job's child rows to the client's own jobs. */
const ofJob = (column: typeof jobAssignments.jobId | typeof jobMilestones.jobId | typeof jobDeliverables.jobId,
  company: typeof jobAssignments.companyId | typeof jobMilestones.companyId | typeof jobDeliverables.companyId) =>
  and(eq(jobs.companyId, company), eq(jobs.jobId, column));

export const portalReadRepository: PortalReadRepository<UnitOfWork> = {
  async readClient(uow, clientId) {
    const [row] = await uow.tx
      .select({ clientId: clients.clientId, name: clients.name, status: clients.status, switchOffs: clients.switchOffs })
      .from(clients)
      .where(tenantWhere(clients, uow.context, eq(clients.clientId, clientId)));
    return row === undefined ? null : { ...row, status: row.status as ClientStatus };
  },

  async readClientNames(uow, clientIds) {
    return uow.tx
      .select({ clientId: clients.clientId, name: clients.name })
      .from(clients)
      .where(tenantWhere(clients, uow.context, anyOf(clients.clientId, clientIds)));
  },

  async readSiteNames(uow, siteIds) {
    return uow.tx
      .select({ siteId: sites.siteId, name: sites.name })
      .from(sites)
      .where(tenantWhere(sites, uow.context, anyOf(sites.siteId, siteIds)));
  },

  async readJobOwner(uow, jobId) {
    const [row] = await uow.tx
      .select({
        jobId: jobs.jobId,
        siteId: jobs.siteId,
        clientId: jobs.clientId,
        status: jobs.status,
        internalManagerUserId: jobs.assignedPmId,
      })
      .from(jobs)
      .where(tenantWhere(jobs, uow.context, eq(jobs.jobId, jobId)));
    return row === undefined ? null : { ...row, status: row.status as JobStatus };
  },

  async readSiteOwner(uow, siteId) {
    const [row] = await uow.tx
      .select({
        siteId: sites.siteId,
        clientId: sites.clientId,
        status: sites.status,
        internalManagerUserId: sites.assignedPmId,
      })
      .from(sites)
      .where(tenantWhere(sites, uow.context, eq(sites.siteId, siteId)));
    return row === undefined ? null : { ...row, status: row.status as SiteStatus };
  },

  async listSites(uow, filter, after, limit) {
    const rows = await uow.tx
      .select({
        siteId: sites.siteId,
        name: sites.name,
        street: sites.addressStreet,
        city: sites.addressCity,
        postcode: sites.addressPostcode,
        country: sites.addressCountry,
        siteType: sites.siteType,
        status: sites.status,
      })
      .from(sites)
      .where(tenantWhere(sites, uow.context, siteConditions(filter), after === null ? undefined : gt(sites.siteId, after)))
      .orderBy(asc(sites.siteId))
      .limit(limit);
    return rows.map(({ street, city, postcode, country, siteType, status, ...row }) => ({
      ...row,
      address: { street, city, postcode, country },
      siteType: siteType as SiteType,
      status: status as SiteStatus,
    }));
  },

  async listSiteRefs(uow, clientId, siteIds) {
    const rows = await uow.tx
      .select({ siteId: sites.siteId, status: sites.status, internalManagerUserId: sites.assignedPmId })
      .from(sites)
      .where(tenantWhere(sites, uow.context, eq(sites.clientId, clientId), sitesOf(siteIds, sites.siteId)))
      .orderBy(asc(sites.siteId));
    return rows.map((row) => ({ ...row, status: row.status as SiteStatus }));
  },

  async countSites(uow, filter) {
    const [row] = await uow.tx
      .select({ count: count() })
      .from(sites)
      .where(tenantWhere(sites, uow.context, siteConditions(filter)));
    return row?.count ?? 0;
  },

  async listJobs(uow, filter, after, limit) {
    const rows = await jobRows(uow)
      .where(
        tenantWhere(
          jobs,
          uow.context,
          jobConditions(filter),
          after === null
            ? undefined
            : sql`(${jobs.scheduledDate}, ${jobs.jobId}) > (${after.scheduledDate}::date, ${after.jobId}::uuid)`,
        ),
      )
      .orderBy(...jobOrder)
      .limit(limit);
    return rows.map(toJob);
  },

  async listJobsFrom(uow, filter, from, limit) {
    const rows = await jobRows(uow)
      .where(
        tenantWhere(
          jobs,
          uow.context,
          jobConditions(filter),
          // No job runs longer than this, so none that started earlier still runs: the index range.
          gte(jobs.scheduledDate, addDays(from, -(JOB_RANGE_MAX_DAYS - 1))),
          sql`coalesce(${jobs.scheduledEndDate}, ${jobs.scheduledDate}) >= ${from}::date`,
        ),
      )
      .orderBy(...jobOrder)
      .limit(limit);
    return rows.map(toJob);
  },

  async countJobs(uow, filter) {
    const rows = await uow.tx
      .select({ status: jobs.status, count: count() })
      .from(jobs)
      .where(tenantWhere(jobs, uow.context, jobConditions(filter)))
      .groupBy(jobs.status);
    return rows.map((row) => ({ status: row.status as JobStatus, count: row.count }));
  },

  async listManagedSiteIds(uow, userId) {
    const rows = await uow.tx
      .select({ siteId: sites.siteId })
      .from(sites)
      .where(tenantWhere(sites, uow.context, eq(sites.assignedPmId, userId)))
      .orderBy(asc(sites.siteId));
    return rows.map((row) => row.siteId);
  },

  async listManagedCrew(uow, managerId, statuses, workerId, limit) {
    return uow.tx
      .select({
        internalWorkerUserId: jobAssignments.workerId,
        jobIds: sql<string[]>`array_agg(${jobAssignments.jobId} ORDER BY ${jobAssignments.jobId})`,
      })
      .from(jobAssignments)
      .innerJoin(jobs, ofJob(jobAssignments.jobId, jobAssignments.companyId))
      .where(
        tenantWhere(
          jobAssignments,
          uow.context,
          eq(jobs.assignedPmId, managerId),
          inArray(jobs.status, [...statuses]),
          workerId === null ? undefined : eq(jobAssignments.workerId, workerId),
          isNull(jobAssignments.removedAt),
        ),
      )
      .groupBy(jobAssignments.workerId)
      .orderBy(asc(jobAssignments.workerId))
      .limit(limit);
  },

  async listCrew(uow, clientId, jobIds) {
    return uow.tx
      .select({
        jobId: jobAssignments.jobId,
        internalWorkerUserId: jobAssignments.workerId,
        // A literal status, so that the partial index of open shifts is used.
        onSite: sql<boolean>`EXISTS (SELECT 1 FROM ${shifts}
          WHERE ${and(
            eq(shifts.companyId, jobAssignments.companyId),
            eq(shifts.jobId, jobAssignments.jobId),
            eq(shifts.workerId, jobAssignments.workerId),
            sql`${shifts.status} = 'in_progress'`,
          )})`,
      })
      .from(jobAssignments)
      .innerJoin(jobs, ofJob(jobAssignments.jobId, jobAssignments.companyId))
      .where(
        tenantWhere(
          jobAssignments,
          uow.context,
          eq(jobs.clientId, clientId),
          anyOf(jobAssignments.jobId, jobIds),
          isNull(jobAssignments.removedAt),
        ),
      )
      .orderBy(asc(jobAssignments.jobId), asc(jobAssignments.assignedAt), asc(jobAssignments.assignmentId));
  },

  async listMilestones(uow, clientId, jobId) {
    const rows = await uow.tx
      .select({
        title: jobMilestones.title,
        status: jobMilestones.status,
        targetDate: jobMilestones.targetDate,
        completedDate: jobMilestones.completedDate,
      })
      .from(jobMilestones)
      .innerJoin(jobs, ofJob(jobMilestones.jobId, jobMilestones.companyId))
      .where(
        tenantWhere(
          jobMilestones,
          uow.context,
          eq(jobs.clientId, clientId),
          eq(jobMilestones.jobId, jobId),
          isNull(jobMilestones.removedAt),
        ),
      )
      .orderBy(asc(jobMilestones.createdAt), asc(jobMilestones.itemId));
    return rows.map((row) => ({
      ...row,
      targetDate: row.targetDate as CalendarDate | null,
      completedDate: row.completedDate as CalendarDate | null,
    }));
  },

  async listDeliverables(uow, clientId, jobId) {
    const rows = await uow.tx
      .select({ title: jobDeliverables.title, status: jobDeliverables.status, issuedDate: jobDeliverables.issuedDate })
      .from(jobDeliverables)
      .innerJoin(jobs, ofJob(jobDeliverables.jobId, jobDeliverables.companyId))
      .where(
        tenantWhere(
          jobDeliverables,
          uow.context,
          eq(jobs.clientId, clientId),
          eq(jobDeliverables.jobId, jobId),
          isNull(jobDeliverables.removedAt),
        ),
      )
      .orderBy(asc(jobDeliverables.createdAt), asc(jobDeliverables.itemId));
    return rows.map((row) => ({ ...row, issuedDate: row.issuedDate as CalendarDate | null }));
  },
};
