import { randomUUID } from "node:crypto";
import {
  buildPage,
  ForbiddenError,
  NotFoundError,
  storedFileKey,
  UnreadablePictureError,
  type ExecutionContext,
  type FileContentType,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { getDisplayNames } from "../../identity";
import {
  getClientNames,
  getJobContexts,
  getJobOwner,
  getSiteNames,
  isJobManager,
  listManagedJobIds,
  lockJobForSubmission,
} from "../../operational";
import {
  getApprovedReport,
  getApprovedReportPhoto,
  getReportCorrectionNumbers,
  listApprovedReports,
} from "../../review_centre";
import { VISIBLE_JOB_STATUSES } from "../domain/access-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { SHARE_TITLE_MAX, type ShareCategory, type ShareKind, type ShareLine } from "../domain/document";
import type { NewShare, ShareRecord } from "../domain/document-repository";
import { InvalidValueError, RefusedError } from "../domain/errors";
import { requestText } from "../domain/request";
import { actorFor, idOf, runAs } from "./context";
import { auditShare, shareEvent, shareFacts, type DocumentDependencies } from "./document-context";
import { documentFields, documentFilters, documentQuery, shareFields, shareKey } from "./document-inputs";

// UC6a-08 for approved reports and their photos (§4.5): what staff share, revoke and read. The CEO,
// or the PM who manages the job at that moment, under the job's lock. The client, site and job come
// from the source, never from the request.

interface Named {
  readonly userId: string;
  readonly name: string;
}

export interface StaffShare {
  readonly shareId: string;
  readonly kind: ShareKind;
  readonly category: ShareCategory;
  readonly title: string;
  readonly status: "active" | "revoked";
  readonly client: { readonly clientId: string; readonly name: string };
  readonly site: { readonly siteId: string; readonly name: string };
  readonly job: { readonly jobId: string; readonly title: string } | null;
  readonly submissionId: string | null;
  readonly contentType: string | null;
  readonly sizeBytes: number | null;
  readonly sharedAt: Date;
  readonly sharedBy: Named;
  readonly revoked: { readonly by: Named; readonly at: Date } | null;
  /** A summary whose report has a later correction than the one copied. */
  readonly correctedSince: boolean;
}

/** An approved report as the sharer previews it: its text and number from one read. */
export interface ShareableReport {
  readonly submissionId: string;
  readonly submittedAt: Date;
  readonly capturedAt: Date | null;
  readonly correctionNo: number;
  readonly workSummary: string;
  readonly observations: readonly ShareLine[];
  readonly photos: readonly { readonly fileId: string; readonly contentType: string; readonly byteSize: number }[];
}

export interface Shareable extends Page<ShareableReport> {
  /** Whether the client can sign in to the portal, and no more about the account. */
  readonly hasPortalAccess: boolean;
}

const SHAREABLE_PAGE_MAX = 50;

interface Actor {
  readonly userId: string;
  readonly role: string;
}

const actorOf = (context: ExecutionContext): Actor => {
  const userId = actorFor(context, "shareDocuments");
  return { userId, role: context.actor.kind === "user" ? context.actor.role : "" };
};

const distinct = (values: readonly (string | null)[]): string[] =>
  [...new Set(values.filter((value): value is string => value !== null))];

const isVisible = (status: string) => (VISIBLE_JOB_STATUSES as readonly string[]).includes(status);

/**
 * The job's owner, if the actor may share from it now (§5.4): the job is locked first, so that
 * neither its manager nor its status changes until this unit ends.
 */
async function sharingJob(uow: UnitOfWork, jobId: string, actor: Actor) {
  if ((await lockJobForSubmission(uow, jobId)) === null) throw new RefusedError("NOT_SHAREABLE");
  const owner = (await getJobOwner(uow, jobId))!;
  if (actor.role !== "ceo" && !(await isJobManager(uow, jobId, actor.userId))) throw new ForbiddenError();
  if (!isVisible(owner.status)) throw new RefusedError("NOT_SHAREABLE");
  return { clientId: owner.clientId, siteId: owner.siteId, jobId: owner.jobId };
}

export function createStaffDocuments(deps: DocumentDependencies) {
  async function shown(uow: UnitOfWork, shares: readonly ShareRecord[]): Promise<StaffShare[]> {
    const jobs = await getJobContexts(uow, distinct(shares.map((s) => s.jobId)));
    const sites = await getSiteNames(uow, distinct(shares.map((s) => s.siteId)));
    const clients = await getClientNames(uow, distinct(shares.map((s) => s.clientId)));
    const users = await getDisplayNames(uow, distinct(shares.flatMap((s) => [s.sharedBy, s.revokedBy])));
    const corrections = await getReportCorrectionNumbers(
      uow,
      distinct(shares.map((s) => (s.kind === "report_summary" ? s.reportSubmissionId : null))),
    );
    const named = (userId: string): Named => ({ userId, name: users.find((u) => u.userId === userId)!.displayName });

    return shares.map((s) => {
      const job = jobs.find((found) => found.jobId === s.jobId);
      const latest = corrections.find((found) => found.submissionId === s.reportSubmissionId);
      return {
        shareId: s.shareId,
        kind: s.kind,
        category: s.category,
        title: s.title,
        status: s.status,
        client: { clientId: s.clientId, name: clients.find((found) => found.clientId === s.clientId)!.name },
        site: sites.find((found) => found.siteId === s.siteId)!,
        job: job === undefined ? null : { jobId: job.jobId, title: job.title },
        submissionId: s.reportSubmissionId,
        contentType: s.contentType,
        sizeBytes: s.sizeBytes,
        sharedAt: s.sharedAt,
        sharedBy: named(s.sharedBy),
        revoked: s.revokedBy === null ? null : { by: named(s.revokedBy), at: s.revokedAt! },
        correctedSince: s.kind === "report_summary" && latest !== undefined && latest.correctionNo > s.correctionNo!,
      };
    });
  }

  /** The row, its lines, its entry and its event, in the caller's unit. */
  async function record(uow: UnitOfWork, share: NewShare, lines: readonly ShareLine[]): Promise<StaffShare> {
    const shareId = await deps.shares.insert(uow, share);
    await deps.shares.insertLines(uow, shareId, lines);
    const made = { ...share, shareId };
    await auditShare(uow, made, { entryType: AUDIT_CATALOGUE.documentShared.type, newValue: shareFacts(share) });
    await shareEvent(uow, EVENT_CATALOGUE.documentShared.type, made);
    const [view] = await shown(uow, [(await deps.shares.find(uow, shareId))!]);
    return view!;
  }

  type Fields = ReturnType<typeof documentFields<typeof shareFields>>;

  function shareSummary(
    context: ExecutionContext,
    actor: Actor,
    fields: Extract<Fields, { kind: "report_summary" }>,
    title: string,
  ): Promise<StaffShare> {
    return runAs(deps, context, "shareDocuments", async (uow) => {
      // Read once to learn the job. What is compared and copied is read again under its lock.
      const seen = await getApprovedReport(uow, fields.submissionId);
      if (seen === null) throw new RefusedError("NOT_SHAREABLE");
      const job = await sharingJob(uow, seen.internalJobId, actor);
      const report = await getApprovedReport(uow, fields.submissionId);
      if (report === null) throw new RefusedError("NOT_SHAREABLE");
      // One statement gave the number and the text. A correction that commits after it leaves the
      // share with the earlier number, which the staff list then marks.
      if (report.correctionNo !== fields.correctionNo) throw new RefusedError("CONTENT_CHANGED");
      const lines = report.observations.filter((line) => fields.observationLines.includes(line.lineNo));
      if (lines.length !== fields.observationLines.length) {
        throw new InvalidValueError("observationLines", "Choose observations of this report, each once.");
      }
      return record(
        uow,
        {
          ...job,
          kind: "report_summary",
          category: fields.category,
          title,
          reportSubmissionId: report.submissionId,
          sourceFileId: null,
          correctionNo: report.correctionNo,
          workSummary: report.workSummary,
          storageKey: null,
          contentType: null,
          sizeBytes: null,
          sharedBy: actor.userId,
        },
        lines,
      );
    });
  }

  /** The photo, its job's owner and the actor's right to share it, all as they are now. */
  async function sharingPhoto(uow: UnitOfWork, fileId: string, actor: Actor) {
    const seen = await getApprovedReportPhoto(uow, fileId);
    if (seen === null) throw new RefusedError("NOT_SHAREABLE");
    const job = await sharingJob(uow, seen.internalJobId, actor);
    const photo = await getApprovedReportPhoto(uow, fileId);
    if (photo === null) throw new RefusedError("NOT_SHAREABLE");
    return { job, photo };
  }

  /** A copy that no row names. A failure changes no answer; the log holds what would find it. */
  async function discard(context: ExecutionContext, objectId: string, key: string): Promise<void> {
    try {
      await deps.storage.delete(key);
    } catch (error) {
      const problem = error instanceof Error ? error.name : "unknown";
      deps.logger.warn({ companyId: context.companyId, objectId, problem }, "shared_copy_not_deleted");
    }
  }

  /**
   * The picture is copied without its metadata between two units, so no lock is held while it is
   * processed, and everything is checked again before the copy is named. The copy is deleted unless
   * the second unit named it; where its commit fails it is kept, since the row may name it.
   */
  async function sharePhoto(
    context: ExecutionContext,
    actor: Actor,
    fields: Extract<Fields, { kind: "report_photo" }>,
    title: string,
  ): Promise<StaffShare> {
    const { photo } = await runAs(deps, context, "shareDocuments", (uow) => sharingPhoto(uow, fields.fileId, actor));

    // Its own id, not the share's: a client knows that one.
    const objectId = randomUUID();
    const copy = storedFileKey(context.companyId, objectId);
    let named = false;
    // Before anything is written, so that a copy left by a process that died can be found.
    deps.logger.info({ companyId: context.companyId, objectId }, "shared_copy_started");
    try {
      const contentType = photo.contentType as FileContentType;
      // A missing original of an approved report is a fault of the store, not of the file.
      if (!(await deps.storage.copyWithoutMetadata(photo.internalStorageKey, copy, contentType))) {
        throw new Error("The file of an approved report is not there");
      }
      const stored = await deps.storage.inspect(copy);
      if (stored === null) throw new Error("The copy of a shared photo is not there");
      return await runAs(deps, context, "shareDocuments", async (uow) => {
        const { job, photo: now } = await sharingPhoto(uow, fields.fileId, actor);
        const made = await record(
          uow,
          {
            ...job,
            kind: "report_photo",
            category: fields.category,
            title,
            reportSubmissionId: now.submissionId,
            sourceFileId: now.fileId,
            correctionNo: null,
            workSummary: null,
            storageKey: copy,
            contentType,
            sizeBytes: stored.byteSize,
            sharedBy: actor.userId,
          },
          [],
        );
        // The last statement of the work: only the commit is left, and one that fails may have happened.
        named = true;
        return made;
      });
    } catch (error) {
      if (named) deps.logger.warn({ companyId: context.companyId, objectId }, "shared_copy_commit_unknown");
      if (error instanceof UnreadablePictureError) throw new RefusedError("NOT_SHAREABLE");
      throw error;
    } finally {
      if (!named) await discard(context, objectId, copy);
    }
  }

  return {
    async share(context: ExecutionContext, body: unknown): Promise<StaffShare> {
      const actor = actorOf(context);
      const fields = documentFields(shareFields, body);
      const title = requestText("title", fields.title, SHARE_TITLE_MAX);
      return fields.kind === "report_summary"
        ? shareSummary(context, actor, fields, title)
        : sharePhoto(context, actor, fields, title);
    },

    /**
     * Final: the row and the file stay. One already revoked answers as it is and writes nothing. A PM
     * finds only the shares of jobs they manage now, whatever the job's status.
     */
    async revoke(context: ExecutionContext, id: unknown): Promise<StaffShare> {
      const actor = actorOf(context);
      const shareId = idOf(id);
      return runAs(deps, context, "shareDocuments", async (uow) => {
        const found = await deps.shares.find(uow, shareId);
        if (found === null) throw new NotFoundError();
        if (actor.role !== "ceo") {
          if (found.jobId === null) throw new NotFoundError();
          await lockJobForSubmission(uow, found.jobId);
          if (!(await isJobManager(uow, found.jobId, actor.userId))) throw new NotFoundError();
        }
        const share = (await deps.shares.lock(uow, shareId))!;
        if (share.status === "active") {
          await deps.shares.revoke(uow, shareId, actor.userId);
          await auditShare(uow, share, {
            entryType: AUDIT_CATALOGUE.documentRevoked.type,
            previousValue: { status: "active" },
            newValue: { status: "revoked", ...shareFacts(share) },
          });
          await shareEvent(uow, EVENT_CATALOGUE.documentRevoked.type, share);
        }
        const [view] = await shown(uow, [(await deps.shares.find(uow, shareId))!]);
        return view!;
      });
    },

    async list(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<StaffShare>> {
      const actor = actorOf(context);
      const { limit, after, filters } = documentQuery(query, documentFilters.staff, "shareId");
      return deps.run(context, async (uow) => {
        const found = await deps.shares.listForStaff(
          uow,
          {
            managedJobIds: actor.role === "ceo" ? null : await listManagedJobIds(uow, actor.userId),
            jobId: filters.jobId ?? null,
            siteId: filters.siteId ?? null,
          },
          after && { position: after.position, shareId: after.id },
          limit + 1,
        );
        const page = buildPage(found, limit, shareKey);
        return { data: await shown(uow, page.data), pagination: page.pagination };
      });
    },

    /** The job's approved reports, for a job the actor may share from. */
    async shareable(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Shareable> {
      const actor = actorOf(context);
      const asked = documentQuery(query, documentFilters.shareable, "submissionId");
      const { after, filters } = asked;
      // Each report of a page is read by a statement of its own.
      const limit = Math.min(asked.limit, SHAREABLE_PAGE_MAX);
      return deps.run(context, async (uow) => {
        const owner = await getJobOwner(uow, filters.jobId);
        if (owner === null) throw new NotFoundError();
        if (actor.role !== "ceo" && !(await isJobManager(uow, owner.jobId, actor.userId))) throw new ForbiddenError();
        const client = await deps.clients.read(uow, owner.clientId);
        const account = await deps.accounts.findByClient(uow, owner.clientId);
        const found = isVisible(owner.status)
          ? await listApprovedReports(uow, owner.jobId, {
              after: after && { position: after.position, submissionId: after.id },
              limit: limit + 1,
            })
          : [];
        const page = buildPage(found, limit, (row) => ({ at: row.position, submissionId: row.submissionId }));
        const data: ShareableReport[] = [];
        for (const { submissionId } of page.data) {
          const report = await getApprovedReport(uow, submissionId);
          if (report === null) continue;
          data.push({
            submissionId: report.submissionId,
            submittedAt: report.submittedAt,
            capturedAt: report.capturedAt,
            correctionNo: report.correctionNo,
            workSummary: report.workSummary,
            observations: report.observations,
            photos: report.photos,
          });
        }
        return {
          data,
          pagination: page.pagination,
          hasPortalAccess: client?.status === "active" && account?.status === "active",
        };
      });
    },
  };
}

export type StaffDocuments = ReturnType<typeof createStaffDocuments>;
