import { z } from "zod";
import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  ValidationError,
  type ExecutionContext,
  type Page,
  type RunInTransaction,
  type UnitOfWork,
} from "../../../platform";
import type { ClientJob, ClientSite, JobPosition } from "../../operational";
import {
  CREW_JOB_STATUSES,
  isNamedManager,
  LISTED_SITE_STATUSES,
  UPCOMING_JOB_STATUSES,
  VISIBLE_JOB_STATUSES,
} from "../domain/access-policy";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { shownText } from "../domain/client-content";
import { REQUEST_STATUSES, REQUEST_TYPES } from "../domain/request";
import type { AccountRepository, CrewNameRepository, JobSummaryRepository } from "../domain/repositories";
import { idOf } from "./context";
import type { DocumentDependencies } from "./document-context";
import { listLatestDocuments } from "./document-portal";
import type { CompanyContacts, Operational, People } from "./operations";
import { readPortalScope, type PortalScope } from "./portal-scope";
import type { RequestDependencies } from "./request-context";
import { countOpenRequests } from "./request-portal";

// UC6a-12 (§4.4): what a signed-in client reads of their company, sites and jobs. One unit for each
// request: the scope is read in it and given to every read. A detail read is audited; a list is not.
// An id outside the scope is answered as one that does not exist.

// The values the answers' schemas allow.
export { LISTED_SITE_STATUSES, REQUEST_STATUSES, REQUEST_TYPES, VISIBLE_JOB_STATUSES };

const NEXT_JOBS = 5;
const LATEST_DOCUMENTS = 5;

export interface ClientReadDependencies {
  readonly run: RunInTransaction;
  readonly accounts: AccountRepository<UnitOfWork>;
  readonly summaries: JobSummaryRepository<UnitOfWork>;
  readonly crewNames: CrewNameRepository<UnitOfWork>;
  readonly requests: RequestDependencies["requests"];
  readonly shares: DocumentDependencies["shares"];
  readonly operational: Operational;
  readonly people: People;
  readonly company: CompanyContacts;
}

export interface JobView extends Omit<ClientJob, "internalManagerUserId"> {
  readonly summary: string | null;
  readonly managerName: string | null;
}

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const time = Date.parse(`${value}T00:00:00Z`);
    // Every day Operational accepts: years 1 to 9999.
    return !value.startsWith("0000") && !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
  });
const siteCursor = z.strictObject({ siteId: z.string().uuid() });
const jobCursor = z.strictObject({ scheduledDate: day, jobId: z.string().uuid() });

const siteQuery = z.strictObject({ limit: z.unknown(), cursor: z.unknown() }).partial();
const jobQuery = z
  .strictObject({
    limit: z.unknown(),
    cursor: z.unknown(),
    siteId: z.string().max(64),
    status: z.enum(VISIBLE_JOB_STATUSES),
  })
  .partial();

/** A query with a field the route does not take, or a value it cannot hold, is refused. */
function queryOf<S extends z.ZodTypeAny>(schema: S, query: unknown): z.output<S> {
  const parsed = schema.safeParse(query);
  if (!parsed.success) throw new ValidationError(undefined, { query: ["This request's query is not valid."] });
  return parsed.data;
}

const inScope = (scope: PortalScope, siteId: string): boolean =>
  scope.siteIds === "all" || scope.siteIds.includes(siteId);

export function createClientReads(deps: ClientReadDependencies) {
  const { operational } = deps;

  const read = <T>(context: ExecutionContext, work: (uow: UnitOfWork, scope: PortalScope) => Promise<T>) =>
    deps.run(context, async (uow) => work(uow, await readPortalScope(deps.accounts, uow)));

  const jobsOf = (scope: PortalScope, siteIds: PortalScope["siteIds"] = scope.siteIds) => ({
    clientId: scope.clientId,
    siteIds,
    statuses: VISIBLE_JOB_STATUSES,
  });

  /** Each job with its summary and its manager's name, read for the page together. */
  async function views(uow: UnitOfWork, jobs: readonly ClientJob[]): Promise<JobView[]> {
    const managerIds = [...new Set(jobs.map((job) => job.internalManagerUserId))];
    const contexts = await deps.people.getUserContexts(uow, managerIds);
    const named = contexts.filter(isNamedManager).map((person) => person.userId);
    const names = new Map((await deps.people.getDisplayNames(uow, named)).map((n) => [n.userId, n.displayName]));
    const summaries = new Map(
      (await deps.summaries.find(uow, jobs.map((job) => job.jobId))).map((row) => [row.jobId, row.summary]),
    );
    return jobs.map(({ internalManagerUserId, ...job }) => ({
      ...job,
      summary: summaries.get(job.jobId) ?? null,
      managerName: names.get(internalManagerUserId) ?? null,
    }));
  }

  async function crewOf(uow: UnitOfWork, clientId: string, job: ClientJob) {
    if (!CREW_JOB_STATUSES.includes(job.status)) return [];
    const crew = await operational.listClientJobCrew(uow, clientId, [job.jobId]);
    const entries = new Map(
      (await deps.crewNames.find(uow, crew.map((member) => member.internalWorkerUserId))).map((e) => [e.userId, e]),
    );
    // No entry, no name and no role: nothing falls back to the person's own (D-59, 3).
    return crew.map((member) => {
      const entry = entries.get(member.internalWorkerUserId);
      return { name: shownText(entry?.firstName), role: shownText(entry?.roleLabel), onSite: member.onSite };
    });
  }

  return {
    me(context: ExecutionContext) {
      return read(context, async (uow, scope) => {
        const account = await deps.accounts.find(uow, scope.accountId);
        const client = await operational.getClientSummary(uow, scope.clientId);
        if (account === null || client === null) throw new NotFoundError();
        return { company: await deps.company.getCompanyContact(uow), client, account };
      });
    },

    dashboard(context: ExecutionContext) {
      return read(context, async (uow, scope) => {
        const sites = await operational.countClientSites(uow, {
          clientId: scope.clientId,
          siteIds: scope.siteIds,
          statuses: LISTED_SITE_STATUSES,
        });
        const jobs = await operational.countClientJobs(uow, jobsOf(scope));
        const next = await operational.listUpcomingClientJobs(
          uow,
          { ...jobsOf(scope), statuses: UPCOMING_JOB_STATUSES },
          NEXT_JOBS,
        );
        const openRequests = await countOpenRequests(deps, uow, scope);
        const latestDocuments = await listLatestDocuments(deps, uow, scope, LATEST_DOCUMENTS);
        await uow.audit.append({
          entryType: AUDIT_CATALOGUE.viewedDashboard.type,
          sourceObjectType: "PortalAccount",
          sourceObjectId: scope.accountId,
          clientId: scope.clientId,
        });
        return { sites, jobs, openRequests, nextJobs: await views(uow, next), latestDocuments };
      });
    },

    sites(context: ExecutionContext, query: unknown): Promise<Page<ClientSite>> {
      queryOf(siteQuery, query);
      const { limit, cursor } = parsePageQuery(query as Record<string, unknown>);
      const after = cursor === undefined ? null : decodeCursor(cursor, siteCursor).siteId;
      return read(context, async (uow, scope) => {
        const rows = await operational.listClientSites(
          uow,
          { clientId: scope.clientId, siteIds: scope.siteIds, statuses: LISTED_SITE_STATUSES },
          { after, limit: limit + 1 },
        );
        return buildPage(rows, limit, (site) => ({ siteId: site.siteId }));
      });
    },

    site(context: ExecutionContext, rawId: unknown): Promise<ClientSite> {
      const siteId = idOf(rawId);
      return read(context, async (uow, scope) => {
        // Against the scope first: the selection below names this site alone.
        if (!inScope(scope, siteId)) throw new NotFoundError();
        const [site] = await operational.listClientSites(
          uow,
          { clientId: scope.clientId, siteIds: [siteId], statuses: LISTED_SITE_STATUSES },
          { after: null, limit: 1 },
        );
        if (site === undefined) throw new NotFoundError();
        await uow.audit.append({
          entryType: AUDIT_CATALOGUE.viewedSite.type,
          sourceObjectType: "Site",
          sourceObjectId: siteId,
          clientId: scope.clientId,
          siteId,
        });
        return site;
      });
    },

    jobs(context: ExecutionContext, query: unknown): Promise<Page<JobView>> {
      const asked = queryOf(jobQuery, query);
      const { limit, cursor } = parsePageQuery(query as Record<string, unknown>);
      const after: JobPosition | null = cursor === undefined ? null : decodeCursor(cursor, jobCursor);
      const siteId = asked.siteId === undefined ? undefined : idOf(asked.siteId);
      return read(context, async (uow, scope) => {
        // A site named must be one of theirs, archived or not: else 404, not an empty list.
        if (siteId !== undefined) {
          if (!inScope(scope, siteId)) throw new NotFoundError();
          if ((await operational.listClientSiteRefs(uow, scope.clientId, [siteId])).length === 0) {
            throw new NotFoundError();
          }
        }
        const rows = await operational.listClientJobs(
          uow,
          {
            ...jobsOf(scope, siteId === undefined ? scope.siteIds : [siteId]),
            ...(asked.status === undefined ? {} : { statuses: [asked.status] }),
          },
          { after, limit: limit + 1 },
        );
        const page = buildPage(rows, limit, (job) => ({ scheduledDate: job.scheduledDate, jobId: job.jobId }));
        return { ...page, data: await views(uow, page.data) };
      });
    },

    job(context: ExecutionContext, rawId: unknown) {
      const jobId = idOf(rawId);
      return read(context, async (uow, scope) => {
        const job = await operational.getClientJob(uow, jobsOf(scope), jobId);
        if (job === null) throw new NotFoundError();
        // Only now: these answer by client alone (§4.4).
        const crew = await crewOf(uow, scope.clientId, job);
        const milestones = await operational.listClientJobMilestones(uow, scope.clientId, jobId);
        const deliverables = await operational.listClientJobDeliverables(uow, scope.clientId, jobId);
        await uow.audit.append({
          entryType: AUDIT_CATALOGUE.viewedJob.type,
          sourceObjectType: "Job",
          sourceObjectId: jobId,
          clientId: scope.clientId,
          jobId,
          siteId: job.siteId,
        });
        const [view] = await views(uow, [job]);
        return { ...view!, crew, milestones, deliverables };
      });
    },
  };
}

export type ClientReads = ReturnType<typeof createClientReads>;
