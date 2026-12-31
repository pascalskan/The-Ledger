import { ForbiddenError, NotFoundError, type UnitOfWork } from "../../../platform";
import {
  getJobOwner,
  getSiteOwner,
  isJobManager,
  lockJobForSubmission,
  lockSiteForUse,
} from "../../operational";
import { VISIBLE_JOB_STATUSES } from "../domain/access-policy";
import { RefusedError } from "../domain/errors";

// Who may share and upload, asked at the moment of the act under the source's lock (§4.5, §5.4): the
// CEO, or the manager of the job, or of the site for a site's own document.

export interface Sharer {
  readonly userId: string;
  readonly role: string;
}

/** Where a document belongs: the client comes from the source, never from the request. */
export interface DocumentPlace {
  readonly clientId: string;
  readonly siteId: string;
  readonly jobId: string | null;
}

export const isVisibleStatus = (status: string) => (VISIBLE_JOB_STATUSES as readonly string[]).includes(status);

/**
 * The job's owner, if the actor may share from it now: the job is locked first, so that neither its
 * manager nor its status changes until this unit ends.
 */
export async function sharingJob(uow: UnitOfWork, jobId: string, actor: Sharer) {
  if ((await lockJobForSubmission(uow, jobId)) === null) throw new RefusedError("NOT_SHAREABLE");
  const owner = (await getJobOwner(uow, jobId))!;
  if (actor.role !== "ceo" && !(await isJobManager(uow, jobId, actor.userId))) throw new ForbiddenError();
  if (!isVisibleStatus(owner.status)) throw new RefusedError("NOT_SHAREABLE");
  return { clientId: owner.clientId, siteId: owner.siteId, jobId: owner.jobId };
}

/**
 * The place of a document of the site, or of a job on it, if the actor may share there now. An unknown
 * site, and a job that is not on the site named, are 404.
 */
export async function sharingPlace(
  uow: UnitOfWork,
  { siteId, jobId }: { readonly siteId: string; readonly jobId: string | null },
  actor: Sharer,
): Promise<DocumentPlace> {
  if (jobId !== null) {
    const job = await sharingJob(uow, jobId, actor);
    if (job.siteId !== siteId) throw new NotFoundError();
    return job;
  }
  const site = await lockSiteForUse(uow, siteId);
  if (site === null) throw new NotFoundError();
  if (actor.role !== "ceo" && site.assignedPmId !== actor.userId) throw new ForbiddenError();
  const owner = (await getSiteOwner(uow, siteId))!;
  return { clientId: owner.clientId, siteId: owner.siteId, jobId: null };
}
