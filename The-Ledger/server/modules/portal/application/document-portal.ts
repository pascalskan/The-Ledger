import {
  buildPage,
  NotFoundError,
  PORTAL_URL_LIFETIME_SECONDS,
  type ExecutionContext,
  type FileContentType,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { getClientJob, listClientJobs, listClientSiteRefs, listClientSites } from "../../operational";
import { VISIBLE_JOB_STATUSES } from "../domain/access-policy";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { SHARE_CATEGORIES, type ShareCategory } from "../domain/document";
import type { ShareRecord } from "../domain/document-repository";
import { idOf } from "./context";
import { auditShare, type DocumentDependencies } from "./document-context";
import { documentFilters, documentQuery, shareKey } from "./document-inputs";
import { readPortalScope, type PortalScope } from "./portal-scope";

// UC6a-12 for documents: what a portal account lists, reads and downloads. Only active shares of its
// own client, of sites in scope (§4.4), worked out on every read. Anything else answers as an id that
// does not exist.

/** §4.4's row for a share, and nothing about who shared it or what from. */
export interface ClientDocument {
  readonly shareId: string;
  readonly title: string;
  readonly category: ShareCategory;
  readonly site: { readonly siteId: string; readonly name: string };
  /** Null for a job no longer visible. */
  readonly job: { readonly jobId: string; readonly title: string } | null;
  readonly sharedAt: Date;
  readonly contentType: string | null;
  readonly sizeBytes: number | null;
}

export interface ClientDocumentDetail extends ClientDocument {
  readonly workSummary: string | null;
  readonly observations: readonly { readonly type: string; readonly description: string }[];
}

// The values the answers' schemas allow.
export { SHARE_CATEGORIES };

const ALL_SITES = ["active", "inactive", "archived"] as const;
const distinct = (values: readonly (string | null)[]): string[] =>
  [...new Set(values.filter((value): value is string => value !== null))];

async function shown(uow: UnitOfWork, scope: PortalScope, shares: readonly ShareRecord[]): Promise<ClientDocument[]> {
  const sites = await listClientSites(
    uow,
    { clientId: scope.clientId, siteIds: distinct(shares.map((s) => s.siteId)), statuses: ALL_SITES },
    { after: null, limit: 201 },
  );
  const jobs = await listClientJobs(
    uow,
    {
      clientId: scope.clientId,
      siteIds: scope.siteIds,
      statuses: VISIBLE_JOB_STATUSES,
      jobIds: distinct(shares.map((s) => s.jobId)),
    },
    { after: null, limit: 201 },
  );
  return shares.map((s) => {
    const site = sites.find((found) => found.siteId === s.siteId)!;
    const job = jobs.find((found) => found.jobId === s.jobId);
    return {
      shareId: s.shareId,
      title: s.title,
      category: s.category,
      site: { siteId: site.siteId, name: site.name },
      job: job === undefined ? null : { jobId: job.jobId, title: job.title },
      sharedAt: s.sharedAt,
      contentType: s.contentType,
      sizeBytes: s.sizeBytes,
    };
  });
}

/** For the dashboard: the latest documents in scope. */
export async function listLatestDocuments(
  deps: Pick<DocumentDependencies, "shares">,
  uow: UnitOfWork,
  scope: PortalScope,
  limit: number,
): Promise<ClientDocument[]> {
  const found = await deps.shares.listForClient(uow, scope, { siteId: null, jobId: null, category: null }, null, limit);
  return shown(uow, scope, found);
}

export function createPortalDocuments(deps: DocumentDependencies) {
  return {
    async list(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<ClientDocument>> {
      const { limit, after, filters } = documentQuery(query, documentFilters.client, "shareId");
      return deps.run(context, async (uow) => {
        const scope = await readPortalScope(deps.accounts, uow);
        // A job not visible or a site out of scope is named as one that does not exist: 404, not an
        // empty list. An archived site in scope still lists what belongs to it.
        const { siteId, jobId } = filters;
        if (siteId !== undefined) {
          if (scope.siteIds !== "all" && !scope.siteIds.includes(siteId)) throw new NotFoundError();
          if ((await listClientSiteRefs(uow, scope.clientId, [siteId])).length === 0) throw new NotFoundError();
        }
        if (jobId !== undefined) {
          const visible = { clientId: scope.clientId, siteIds: scope.siteIds, statuses: VISIBLE_JOB_STATUSES };
          if ((await getClientJob(uow, visible, jobId)) === null) throw new NotFoundError();
        }
        const found = await deps.shares.listForClient(
          uow,
          scope,
          { siteId: siteId ?? null, jobId: jobId ?? null, category: filters.category ?? null },
          after && { position: after.position, shareId: after.id },
          limit + 1,
        );
        const page = buildPage(found, limit, shareKey);
        return { data: await shown(uow, scope, page.data), pagination: page.pagination };
      });
    },

    /** Logged: the detail is where the report's text is read. */
    async get(context: ExecutionContext, id: unknown): Promise<ClientDocumentDetail> {
      const shareId = idOf(id);
      return deps.run(context, async (uow) => {
        const scope = await readPortalScope(deps.accounts, uow);
        const share = await deps.shares.findForClient(uow, scope, shareId);
        if (share === null) throw new NotFoundError();
        await auditShare(uow, share, { entryType: AUDIT_CATALOGUE.documentViewed.type });
        const [view] = await shown(uow, scope, [share]);
        const lines = await deps.shares.lines(uow, shareId);
        return {
          ...view!,
          workSummary: share.workSummary,
          observations: lines.map(({ type, description }) => ({ type, description })),
        };
      });
    },

    /** The share is read, checked and logged in one unit; the link is made after it, for 60 seconds. */
    async download(context: ExecutionContext, id: unknown): Promise<{ url: string; expiresAt: Date }> {
      const shareId = idOf(id);
      const file = await deps.run(context, async (uow) => {
        const scope = await readPortalScope(deps.accounts, uow);
        const share = await deps.shares.findForClient(uow, scope, shareId);
        // A summary has no file.
        if (share === null || share.storageKey === null) throw new NotFoundError();
        await auditShare(uow, share, {
          entryType: AUDIT_CATALOGUE.documentViewed.type,
          newValue: { downloaded: true },
        });
        return { key: share.storageKey, contentType: share.contentType as FileContentType };
      });
      const signed = await deps.storage.signDownload(file.key, file.contentType, PORTAL_URL_LIFETIME_SECONDS);
      return { url: signed.url, expiresAt: signed.expiresAt };
    },
  };
}

export type PortalDocuments = ReturnType<typeof createPortalDocuments>;
