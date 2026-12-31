import { buildPage, NotFoundError, type ExecutionContext, type Page, type UnitOfWork } from "../../../platform";
import { getDisplayNames, getUserContexts } from "../../identity";
import {
  getClientSummary,
  getJobContexts,
  getJobOwner,
  getSiteContexts,
  isJobManager,
  listClientSites,
  listManagedJobIds,
  listManagedSiteIds,
  lockJobForSubmission,
  lockSiteForUse,
} from "../../operational";
import { JOB_LINK_TYPES, REQUEST_STEPS, type RequestStep } from "../domain/access-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { escalatedAt, requestText, TEXT_MAX, type RequestStatus, type RequestType } from "../domain/request";
import type { RequestChanges, RequestRecord } from "../domain/request-repository";
import { actorFor, idOf, runAs } from "./context";
import { auditRequest, readAs, requestEvent, type RequestDependencies } from "./request-context";
import { declineFields, linkFields, listFilters, pageKey, requestFields, requestQuery, resolveFields } from "./request-inputs";

// UC6a-13 and UC6a-15, and the requests as staff read them (§5.3, §6.2). A request is routed, on
// each read, to the manager of its job, with no job to the manager of its site, and otherwise or
// where that person is deactivated or no longer a manager to the CEO. The CEO sees and acts on all,
// a PM on those routed to them now: any other is, to them, not there.

export interface Named {
  readonly userId: string;
  readonly name: string;
}

export interface StaffRequest {
  readonly requestId: string;
  readonly type: RequestType;
  readonly subject: string;
  readonly status: RequestStatus;
  readonly escalated: boolean;
  readonly submittedAt: Date;
  readonly client: { readonly clientId: string; readonly name: string };
  readonly site: { readonly siteId: string; readonly name: string } | null;
  readonly job: { readonly jobId: string; readonly title: string } | null;
  /** Null for the CEO. */
  readonly routedTo: Named | null;
}

export interface Taken {
  readonly by: Named;
  readonly at: Date;
}

export interface StaffRequestDetail extends StaffRequest {
  readonly details: string;
  readonly contactName: string;
  readonly acknowledged: Taken | null;
  readonly started: Taken | null;
  readonly resolved: (Taken & { readonly note: string }) | null;
  readonly declined: (Taken & { readonly reason: string }) | null;
  readonly closed: Taken | null;
  readonly linked: (Taken & { readonly job: { readonly jobId: string; readonly title: string } }) | null;
}

const ALL_SITES = ["active", "inactive", "archived"] as const;
const distinct = (ids: readonly (string | null)[]) => [...new Set(ids.filter((id): id is string => id !== null))];

const EVENTS: Readonly<Record<RequestStep, string | null>> = {
  acknowledge: EVENT_CATALOGUE.requestAcknowledged.type,
  start: EVENT_CATALOGUE.requestInProgress.type,
  resolve: EVENT_CATALOGUE.requestResolved.type,
  decline: EVENT_CATALOGUE.requestDeclined.type,
  close: null,
};
const ENTRIES: Readonly<Record<RequestStep, string>> = {
  acknowledge: AUDIT_CATALOGUE.requestAcknowledged.type,
  start: AUDIT_CATALOGUE.requestInProgress.type,
  resolve: AUDIT_CATALOGUE.requestResolved.type,
  decline: AUDIT_CATALOGUE.requestDeclined.type,
  close: AUDIT_CATALOGUE.requestClosed.type,
};

export function createStaffRequests(deps: RequestDependencies) {
  /** The page's requests with names and routing, each name read once. */
  async function shown(uow: UnitOfWork, requests: readonly RequestRecord[]): Promise<StaffRequest[]> {
    const jobs = await getJobContexts(uow, distinct(requests.map((r) => r.jobId)));
    const sites = await getSiteContexts(uow, distinct(requests.map((r) => r.siteId)));
    const managerOf = (r: RequestRecord) =>
      r.jobId !== null
        ? (jobs.find((job) => job.jobId === r.jobId)?.assignedPmId ?? null)
        : (sites.find((site) => site.siteId === r.siteId)?.assignedPmId ?? null);
    const managers = distinct(requests.map(managerOf));
    const able = (await getUserContexts(uow, managers))
      .filter((user) => user.status === "active" && user.role !== "worker")
      .map((user) => user.userId as string);
    const names = await getDisplayNames(uow, able);

    const clients = new Map<string, string>();
    const siteNames = new Map<string, string>();
    for (const clientId of distinct(requests.map((r) => r.clientId))) {
      clients.set(clientId, (await getClientSummary(uow, clientId))!.name);
      const siteIds = distinct(requests.filter((r) => r.clientId === clientId).map((r) => r.siteId));
      const found = await listClientSites(uow, { clientId, siteIds, statuses: ALL_SITES }, { after: null, limit: 201 });
      for (const site of found) siteNames.set(site.siteId, site.name);
    }

    const now = new Date();
    return requests.map((r) => {
      const manager = managerOf(r);
      const routed = names.find((user) => user.userId === manager);
      const job = jobs.find((found) => found.jobId === r.jobId);
      const status = readAs(r, now);
      return {
        requestId: r.requestId,
        type: r.type,
        subject: r.subject,
        status,
        escalated: escalatedAt({ status, type: r.type, submittedAt: r.submittedAt }, now),
        submittedAt: r.submittedAt,
        client: { clientId: r.clientId, name: clients.get(r.clientId)! },
        site: r.siteId === null ? null : { siteId: r.siteId, name: siteNames.get(r.siteId)! },
        job: job === undefined ? null : { jobId: job.jobId, title: job.title },
        routedTo: routed === undefined ? null : { userId: routed.userId, name: routed.displayName },
      };
    });
  }

  async function detailOf(uow: UnitOfWork, r: RequestRecord): Promise<StaffRequestDetail> {
    const [summary] = await shown(uow, [r]);
    const account = await deps.accounts.find(uow, r.accountId);
    const actors = await getDisplayNames(
      uow,
      distinct([r.acknowledgedBy, r.startedBy, r.resolvedBy, r.declinedBy, r.closedBy, r.linkedBy]),
    );
    const taken = (by: string | null, at: Date | null): Taken | null =>
      by === null || at === null
        ? null
        : { by: { userId: by, name: actors.find((user) => user.userId === by)!.displayName }, at };
    const resolved = taken(r.resolvedBy, r.resolvedAt);
    const declined = taken(r.declinedBy, r.declinedAt);
    const linked = taken(r.linkedBy, r.linkedAt);
    const [job] = linked === null ? [] : await getJobContexts(uow, [r.resultingJobId!]);
    return {
      ...summary!,
      details: r.details,
      contactName: account!.contactName,
      acknowledged: taken(r.acknowledgedBy, r.acknowledgedAt),
      started: taken(r.startedBy, r.startedAt),
      resolved: resolved === null ? null : { ...resolved, note: r.resolutionNote! },
      declined: declined === null ? null : { ...declined, reason: r.declineReason! },
      closed: taken(r.closedBy, r.closedAt),
      linked: linked === null ? null : { ...linked, job: { jobId: job!.jobId, title: job!.title } },
    };
  }

  /**
   * The request, if it is the actor's to see now. For a PM the job, or with none the site, that
   * routes it is locked first (§5.4), so that the manager cannot be changed until this unit ends.
   */
  async function routed(
    uow: UnitOfWork,
    requestId: string,
    actor: { readonly userId: string; readonly role: string },
  ): Promise<RequestRecord> {
    const request = await deps.requests.find(uow, requestId);
    if (request === null) throw new NotFoundError();
    if (actor.role === "ceo") return request;
    if (request.jobId !== null) {
      await lockJobForSubmission(uow, request.jobId);
      if (await isJobManager(uow, request.jobId, actor.userId)) return request;
    } else if (request.siteId !== null) {
      const site = await lockSiteForUse(uow, request.siteId);
      if (site?.assignedPmId === actor.userId) return request;
    }
    throw new NotFoundError();
  }

  const actorOf = (context: ExecutionContext) => {
    const userId = actorFor(context, "handleRequests");
    return { userId, role: context.actor.kind === "user" ? context.actor.role : "" };
  };

  /** The request's row locked, after whatever routes it. */
  async function lockedRouted(uow: UnitOfWork, requestId: string, actor: { userId: string; role: string }) {
    await routed(uow, requestId, actor);
    const request = await deps.requests.lock(uow, requestId);
    if (request === null) throw new NotFoundError();
    return request;
  }

  /**
   * One step (§5.3). A step already taken answers 200 and writes nothing, so the second of two
   * people taking it at once is told what the first did; a note or reason that differs is refused.
   */
  async function step(
    context: ExecutionContext,
    id: unknown,
    taken: RequestStep,
    text?: string,
  ): Promise<StaffRequestDetail> {
    const actor = actorOf(context);
    const requestId = idOf(id);
    return runAs(deps, context, "handleRequests", async (uow) => {
      const request = await lockedRouted(uow, requestId, actor);
      const now = await deps.requests.readNow(uow);
      const status = readAs(request, now);
      const { from, to } = REQUEST_STEPS[taken];
      if (status === to || request.status === to) {
        const said = taken === "resolve" ? request.resolutionNote : taken === "decline" ? request.declineReason : undefined;
        if (text !== undefined && said !== text) throw new RefusedError("STEP_NOT_ALLOWED");
        return detailOf(uow, request);
      }
      if (!(from as readonly RequestStatus[]).includes(status)) throw new RefusedError("STEP_NOT_ALLOWED");
      const stamp = { by: actor.userId, at: now };
      const changes: RequestChanges = {
        status: to,
        ...(taken === "acknowledge" ? { acknowledged: stamp } : {}),
        ...(taken === "start" ? { started: stamp } : {}),
        ...(taken === "resolve" ? { resolved: { ...stamp, note: text! } } : {}),
        ...(taken === "decline" ? { declined: { ...stamp, reason: text! } } : {}),
        ...(taken === "close" ? { closed: stamp } : {}),
      };
      await deps.requests.update(uow, requestId, changes);
      await auditRequest(uow, request, {
        entryType: ENTRIES[taken],
        previousValue: { status },
        newValue: { status: to },
      });
      const event = EVENTS[taken];
      if (event !== null) await requestEvent(uow, event, request);
      return detailOf(uow, (await deps.requests.find(uow, requestId))!);
    });
  }

  return {
    async list(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<StaffRequest>> {
      const actor = actorOf(context);
      const { limit, after, filters } = requestQuery(query, listFilters.staff);
      return deps.run(context, async (uow) => {
        const managed =
          actor.role === "ceo"
            ? null
            : { jobIds: await listManagedJobIds(uow, actor.userId), siteIds: await listManagedSiteIds(uow, actor.userId) };
        const found = await deps.requests.listForStaff(
          uow,
          {
            managed,
            status: filters.status ?? null,
            escalated: filters.escalated === undefined ? null : filters.escalated === "true",
            now: await deps.requests.readNow(uow),
          },
          after,
          limit + 1,
        );
        const page = buildPage(found, limit, pageKey);
        return { data: await shown(uow, page.data), pagination: page.pagination };
      });
    },

    async get(context: ExecutionContext, requestId: unknown): Promise<StaffRequestDetail> {
      const actor = actorOf(context);
      const id = idOf(requestId);
      // Reading locks nothing of the request; the routing row is shared-locked for a PM.
      return deps.run(context, async (uow) => detailOf(uow, await routed(uow, id, actor)));
    },

    acknowledge: (context: ExecutionContext, id: unknown) => step(context, id, "acknowledge"),
    start: (context: ExecutionContext, id: unknown) => step(context, id, "start"),
    close: (context: ExecutionContext, id: unknown) => step(context, id, "close"),

    async resolve(context: ExecutionContext, id: unknown, body: unknown) {
      actorOf(context);
      const note = requestText("note", requestFields(resolveFields, body).note, TEXT_MAX, { lines: true });
      return step(context, id, "resolve", note);
    },

    async decline(context: ExecutionContext, id: unknown, body: unknown) {
      actorOf(context);
      const reason = requestText("reason", requestFields(declineFields, body).reason, TEXT_MAX, { lines: true });
      return step(context, id, "decline", reason);
    },

    /** UC6a-15. The job was made by a person on the normal route; this only says so. */
    async linkJob(context: ExecutionContext, id: unknown, body: unknown): Promise<StaffRequestDetail> {
      const actor = actorOf(context);
      const requestId = idOf(id);
      const { jobId } = requestFields(linkFields, body);
      return runAs(deps, context, "handleRequests", async (uow) => {
        await routed(uow, requestId, actor);
        await lockJobForSubmission(uow, jobId);
        const request = await deps.requests.lock(uow, requestId);
        if (request === null) throw new NotFoundError();
        const job = await getJobOwner(uow, jobId);
        if (
          job === null ||
          job.clientId !== request.clientId ||
          (request.siteId !== null && job.siteId !== request.siteId) ||
          (actor.role !== "ceo" && job.internalManagerUserId !== actor.userId)
        ) {
          throw new NotFoundError();
        }
        if (request.resultingJobId === jobId) return detailOf(uow, request);
        if (request.resultingJobId !== null) throw new RefusedError("ALREADY_LINKED");
        const now = await deps.requests.readNow(uow);
        if (!JOB_LINK_TYPES.includes(request.type) || request.status === "declined") {
          throw new RefusedError("STEP_NOT_ALLOWED");
        }
        const linked = await deps.requests.update(uow, requestId, { linked: { by: actor.userId, at: now, jobId } });
        if (!linked) throw new RefusedError("ALREADY_LINKED");
        await auditRequest(uow, request, {
          entryType: AUDIT_CATALOGUE.requestJobLinked.type,
          destinationObjectType: "Job",
          destinationObjectId: jobId,
        });
        await uow.events.record({
          eventType: EVENT_CATALOGUE.requestJobCreated.type,
          sourceObjectType: "ClientRequest",
          sourceObjectId: requestId,
          payload: { requestId, clientId: request.clientId, jobId },
        });
        return detailOf(uow, (await deps.requests.find(uow, requestId))!);
      });
    },
  };
}

export type StaffRequests = ReturnType<typeof createStaffRequests>;
