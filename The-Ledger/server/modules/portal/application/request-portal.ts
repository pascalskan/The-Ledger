import { buildPage, NotFoundError, UnauthenticatedError, type ExecutionContext, type Page, type UnitOfWork } from "../../../platform";
import { getClientJob, getClientSummary, listClientJobs, listClientSites } from "../../operational";
import { getCompanyContact } from "../../tenant";
import { VISIBLE_JOB_STATUSES, LISTED_SITE_STATUSES } from "../domain/access-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import {
  OPEN_REQUESTS_MAX,
  REQUESTS_PER_DAY,
  requestText,
  SUBJECT_MAX,
  TEXT_MAX,
  type RequestStatus,
  type RequestType,
} from "../domain/request";
import type { RequestRecord } from "../domain/request-repository";
import { auditRequest, readAs, requestEvent, type RequestDependencies } from "./request-context";
import { listFilters, pageKey, requestFields, requestQuery, submitFields } from "./request-inputs";
import { readPortalScope, type PortalScope } from "./portal-scope";
import { idOf } from "./context";

// UC6a-10 and UC6a-12 for requests: what a portal account submits and reads. Its client, account and
// sites come from the context's actor and nowhere else (§4.4). Another client's id answers exactly
// as one that does not exist.

/** What a client is told of a request: §4.4's row, and nothing about who did what. */
export interface ClientRequest {
  readonly requestId: string;
  readonly type: RequestType;
  readonly subject: string;
  readonly site: { readonly siteId: string; readonly name: string } | null;
  /** Null too for a job no longer visible. */
  readonly job: { readonly jobId: string; readonly title: string } | null;
  readonly status: RequestStatus;
  readonly submittedAt: Date;
  readonly resolutionNote: string | null;
  readonly declineReason: string | null;
  readonly resolvedAt: Date | null;
  readonly declinedAt: Date | null;
}

export interface ClientRequestDetail extends ClientRequest {
  readonly details: string;
}

export interface Submitted {
  readonly created: boolean;
  readonly request: ClientRequestDetail;
  /** For an emergency, the number the client's screen shows: nobody is told at once (D-59, 2). */
  readonly companyPhone?: string | null;
}

const ALL_SITES = ["active", "inactive", "archived"] as const;
const notAuthenticated = () => new UnauthenticatedError("Authentication is required.", { invalidToken: true });

const reaches = (scope: PortalScope, siteId: string | null): boolean =>
  siteId === null || scope.siteIds === "all" || scope.siteIds.includes(siteId);

/** Site names and visible job titles for a page of requests, each read once. */
async function shown(
  uow: UnitOfWork,
  scope: PortalScope,
  requests: readonly RequestRecord[],
  now: Date,
): Promise<ClientRequest[]> {
  const siteIds = [...new Set(requests.map((r) => r.siteId).filter((id): id is string => id !== null))];
  const jobIds = [...new Set(requests.map((r) => r.jobId).filter((id): id is string => id !== null))];
  const sites = await listClientSites(
    uow,
    { clientId: scope.clientId, siteIds, statuses: ALL_SITES },
    { after: null, limit: 201 },
  );
  const jobs = await listClientJobs(
    uow,
    { clientId: scope.clientId, siteIds: scope.siteIds, statuses: VISIBLE_JOB_STATUSES, jobIds },
    { after: null, limit: 201 },
  );
  return requests.map((r) => {
    const site = sites.find((found) => found.siteId === r.siteId);
    const job = jobs.find((found) => found.jobId === r.jobId);
    return {
      requestId: r.requestId,
      type: r.type,
      subject: r.subject,
      site: site === undefined ? null : { siteId: site.siteId, name: site.name },
      job: job === undefined ? null : { jobId: job.jobId, title: job.title },
      status: readAs(r, now),
      submittedAt: r.submittedAt,
      resolutionNote: r.resolutionNote,
      declineReason: r.declineReason,
      resolvedAt: r.resolvedAt,
      declinedAt: r.declinedAt,
    };
  });
}

async function detailOf(
  uow: UnitOfWork,
  scope: PortalScope,
  request: RequestRecord,
  now: Date,
): Promise<ClientRequestDetail> {
  const [view] = await shown(uow, scope, [request], now);
  return { ...view!, details: request.details };
}

/** For the dashboard: the open requests in scope. */
export const countOpenRequests = (deps: Pick<RequestDependencies, "requests">, uow: UnitOfWork, scope: PortalScope) =>
  deps.requests.countOpen(uow, scope.clientId, scope.siteIds);

export function createPortalRequests(deps: RequestDependencies) {
  /** The site a new request names, and its job: what the account does not see is not there. */
  async function target(
    uow: UnitOfWork,
    scope: PortalScope,
    { siteId, jobId }: { readonly siteId?: string; readonly jobId?: string },
  ): Promise<{ siteId: string | null; jobId: string | null }> {
    if (jobId !== undefined) {
      const job = await getClientJob(
        uow,
        { clientId: scope.clientId, siteIds: scope.siteIds, statuses: VISIBLE_JOB_STATUSES },
        jobId,
      );
      // The job gives the site, archived or not.
      if (job === null || (siteId !== undefined && siteId !== job.siteId)) throw new NotFoundError();
      return { siteId: job.siteId, jobId: job.jobId };
    }
    if (siteId === undefined) return { siteId: null, jobId: null };
    if (!reaches(scope, siteId)) throw new NotFoundError();
    const [site] = await listClientSites(
      uow,
      { clientId: scope.clientId, siteIds: [siteId], statuses: LISTED_SITE_STATUSES },
      { after: null, limit: 1 },
    );
    if (site === undefined) throw new NotFoundError();
    return { siteId: site.siteId, jobId: null };
  }

  async function assertWithinLimits(uow: UnitOfWork, clientId: string): Promise<void> {
    const { lastDay, firstOfDay, open } = await deps.requests.usage(uow, clientId);
    if (open >= OPEN_REQUESTS_MAX) throw new RefusedError("RATE_LIMITED");
    if (lastDay < REQUESTS_PER_DAY || firstOfDay === null) return;
    const now = await deps.requests.readNow(uow);
    const retryAfterSeconds = Math.max(1, Math.ceil((firstOfDay.getTime() + 86_400_000 - now.getTime()) / 1000));
    throw new RefusedError("RATE_LIMITED", { retryAfterSeconds });
  }

  return {
    /**
     * UC6a-10. The account is locked first, so that two submits of one client are one after the
     * other: a repeated key finds its request, and the limits count what the other wrote. The
     * client and the session are read after that lock, so that neither a deactivation nor a
     * switch-off that was committed meanwhile is missed.
     */
    async submit(context: ExecutionContext, sessionId: string, body: unknown): Promise<Submitted> {
      const input = requestFields(submitFields, body);
      const subject = requestText("subject", input.subject, SUBJECT_MAX);
      const details = requestText("details", input.details, TEXT_MAX, { lines: true });
      return deps.run(context, async (uow) => {
        const scope = await readPortalScope(deps.accounts, uow, { lock: true });
        const client = await getClientSummary(uow, scope.clientId);
        const session = await deps.requests.liveSession(uow, scope.accountId, sessionId);
        if (client?.status !== "active" || session !== client.switchOffs) throw notAuthenticated();

        const answer = async (created: boolean, request: RequestRecord): Promise<Submitted> => {
          const view = { created, request: await detailOf(uow, scope, request, await deps.requests.readNow(uow)) };
          if (request.type !== "emergency") return view;
          return { ...view, companyPhone: (await getCompanyContact(uow)).contactPhone };
        };

        const made = await deps.requests.findByKey(uow, scope.clientId, input.requestKey);
        if (made !== null) {
          const same =
            made.type === input.type &&
            made.subject === subject &&
            made.details === details &&
            made.jobId === (input.jobId ?? null) &&
            (input.siteId === undefined ? made.jobId !== null || made.siteId === null : made.siteId === input.siteId);
          if (!same) throw new RefusedError("ID_IN_USE");
          if (!reaches(scope, made.siteId)) throw new NotFoundError();
          return answer(false, made);
        }

        const at = await target(uow, scope, input);
        if (input.type === "emergency" && !(await getCompanyContact(uow)).contactPhone) {
          throw new RefusedError("EMERGENCY_UNAVAILABLE");
        }
        await assertWithinLimits(uow, scope.clientId);
        const requestId = await deps.requests.insert(uow, {
          requestKey: input.requestKey,
          clientId: scope.clientId,
          accountId: scope.accountId,
          type: input.type,
          subject,
          details,
          ...at,
        });
        const request = await deps.requests.find(uow, requestId);
        if (request === null) throw new Error("The request just written cannot be read");
        await auditRequest(uow, request, {
          entryType: AUDIT_CATALOGUE.requestSubmitted.type,
          newValue: { status: "open" },
        });
        await requestEvent(uow, EVENT_CATALOGUE.requestSubmitted.type, request);
        return answer(true, request);
      });
    },

    async list(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<ClientRequest>> {
      const { limit, after, filters } = requestQuery(query, listFilters.client);
      return deps.run(context, async (uow) => {
        const scope = await readPortalScope(deps.accounts, uow);
        const jobId = filters.jobId === undefined ? null : idOf(filters.jobId);
        // A job the account does not see is not there.
        if (
          jobId !== null &&
          (await getClientJob(
            uow,
            { clientId: scope.clientId, siteIds: scope.siteIds, statuses: VISIBLE_JOB_STATUSES },
            jobId,
          )) === null
        ) {
          throw new NotFoundError();
        }
        const found = await deps.requests.listForClient(uow, scope.clientId, scope.siteIds, jobId, after, limit + 1);
        const page = buildPage(found, limit, pageKey);
        const data = await shown(uow, scope, page.data, await deps.requests.readNow(uow));
        return { data, pagination: page.pagination };
      });
    },

    async get(context: ExecutionContext, requestId: unknown): Promise<ClientRequestDetail> {
      const id = idOf(requestId);
      return deps.run(context, async (uow) => {
        const scope = await readPortalScope(deps.accounts, uow);
        const request = await deps.requests.find(uow, id);
        if (request === null || request.clientId !== scope.clientId || !reaches(scope, request.siteId)) {
          throw new NotFoundError();
        }
        await auditRequest(uow, request, { entryType: AUDIT_CATALOGUE.requestViewed.type });
        return detailOf(uow, scope, request, await deps.requests.readNow(uow));
      });
    },
  };
}

export type PortalRequests = ReturnType<typeof createPortalRequests>;
