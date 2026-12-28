import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { companyDate, type CalendarDate } from "../domain/calendar-date";
import { isOverdue, type JobStatus } from "../domain/job";
import { parseJobId } from "../domain/job-ids";
import type { SiteDetails } from "../domain/job-repositories";
import type { JobViewRecord } from "../domain/job-records";
import { parseScheduleWindow, scheduleBounds } from "../domain/schedule";
import type { AddressFields } from "../domain/site";
import { actorWith, type Actor, type OperationalDependencies, WORKERS } from "./context";
import { fieldsOf, pageQuery } from "./inputs";
import { datesOf, jobCursor } from "./job-common";
import { myJobsQuery } from "./job-inputs";
import { graceCursor } from "./shift-cursor";

// Q3-15 and 16: a worker's own jobs. Their view and reads are their own (§4.4): this factory is given
// no rate repository, or anything that closes over one. No description, client or site name, person,
// classification or money is in the view (§6.3).

export interface WorkerJobView {
  readonly jobId: string;
  readonly title: string;
  readonly status: JobStatus;
  readonly scheduledDate: string;
  readonly scheduledEndDate: string | null;
  readonly overdue: boolean;
  readonly siteAddress: AddressFields;
  readonly accessNotes: string | null;
  readonly siteContacts: SiteDetails["contacts"];
}

/** Q3-25: a job the worker was taken off, while costs and problems are still accepted. Nothing else. */
export interface GraceJobView {
  readonly jobId: string;
  readonly title: string;
  readonly itemsUntil: Date;
}

async function workerViews(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  jobs: readonly JobViewRecord[],
  today: CalendarDate,
): Promise<WorkerJobView[]> {
  // A finished job is absent: the access notes and contacts come with the work (§4.3).
  const sites = new Map(
    (await deps.jobs.readSiteDetails(uow, actor.scope, jobs.map((job) => job.jobId))).map((site) => [site.jobId, site]),
  );
  return jobs.map((job) => ({
    jobId: job.jobId,
    title: job.title,
    status: job.status,
    scheduledDate: job.scheduledDate,
    scheduledEndDate: job.scheduledEndDate,
    overdue: isOverdue(job.status, datesOf(job), today),
    siteAddress: job.siteAddress,
    accessNotes: sites.get(job.jobId)?.accessNotes ?? null,
    siteContacts: sites.get(job.jobId)?.contacts ?? [],
  }));
}

export function createWorkerJobUseCases(deps: OperationalDependencies) {
  return Object.freeze({
    async listMyJobs(
      context: ExecutionContext,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<WorkerJobView>> {
      const actor = actorWith(context, WORKERS);
      const fields = fieldsOf(myJobsQuery, query);
      const window = parseScheduleWindow(fields.from, fields.to);
      const { limit, cursor } = parsePageQuery(query);
      const after = cursor === undefined ? null : decodeCursor(cursor, jobCursor);
      const today = companyDate(new Date());
      return deps.run(context, async (uow) => {
        const rows = await deps.jobs.listSchedule(
          uow,
          actor.scope,
          scheduleBounds(window, today),
          { workerId: actor.userId },
          after,
          limit + 1,
        );
        const page = buildPage(rows, limit, ({ scheduledDate, jobId }) => ({ scheduledDate, jobId }));
        return { data: await workerViews(deps, uow, actor, page.data, today), pagination: page.pagination };
      });
    },

    async listMyGraceJobs(
      context: ExecutionContext,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<GraceJobView>> {
      const actor = actorWith(context, WORKERS);
      fieldsOf(pageQuery, query);
      const { limit, cursor } = parsePageQuery(query);
      const after = cursor === undefined ? null : decodeCursor(cursor, graceCursor);
      return deps.run(context, async (uow) => {
        const rows = await deps.assignments.listGraceJobs(uow, actor.scope, after, limit + 1);
        const page = buildPage(rows, limit, ({ position }) => ({ ...position }));
        const data = page.data.map(({ jobId, title, itemsUntil }) => ({ jobId, title, itemsUntil }));
        return { data, pagination: page.pagination };
      });
    },

    async getMyJob(context: ExecutionContext, id: unknown): Promise<WorkerJobView> {
      const actor = actorWith(context, WORKERS);
      const jobId = parseJobId(id);
      return deps.run(context, async (uow) => {
        const job = await deps.jobs.findJob(uow, actor.scope, jobId);
        if (job === null) throw new NotFoundError();
        return (await workerViews(deps, uow, actor, [job], companyDate(new Date())))[0]!;
      });
    },
  });
}

export type WorkerJobUseCases = ReturnType<typeof createWorkerJobUseCases>;
