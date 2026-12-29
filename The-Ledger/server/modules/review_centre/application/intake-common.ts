import { randomUUID } from "node:crypto";
import type { UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { assertWithinGrace, isJobLimit } from "../domain/intake";
import { fillCarried } from "../domain/files";
import { exceededLimits } from "../domain/limits";
import type { NewFile } from "../domain/repositories";
import type { Actor, ReviewDependencies } from "./context";

// What the intakes and corrections share (§4.5, §4.13, §4.15).

export type Refused = Readonly<Record<string, unknown>>;

/** Stored, new or a repeat; or over a limit, which the unit commits with its notice (§4.15). */
export type IntakeResult<View> =
  | { readonly kind: "stored"; readonly created: boolean; readonly view: View }
  | { readonly kind: "limited"; readonly details: Refused };

export const keyReused = () => new RefusedError("SUBMISSION_KEY_REUSED");

/**
 * The grace period of a first-time cost or problem (D-34), after the replay answer and before the
 * job's state. A correction that stays on its job is not first-time. Answers the removal of the
 * author, who on a re-entry is not the sender; every new row carries it.
 */
export async function admitted(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  jobId: string,
  authorId: string,
  firstTime = true,
  /** For a cost moved here: when its chain began. Read only once the period is over. */
  chainBegan?: () => Promise<Date>,
): Promise<{ readonly now: Date; readonly removedAt: Date | null }> {
  const removal = await deps.jobs.getLastRemoval(uow, jobId, authorId);
  const now = await deps.intake.now(uow);
  if (firstTime) {
    const over = removal !== null && now.getTime() > removal.itemsUntil.getTime();
    // A chain that began in time is judged by when it began (D-34).
    assertWithinGrace(removal, over && chainBegan !== undefined ? await chainBegan() : now);
  }
  return { now, removedAt: removal?.removedAt ?? null };
}

/**
 * The limits (§4.15), after the other row checks and before any write. Over one: a notice for each
 * limit, one audit entry for those that are new, and the details of the refusal, which the caller
 * returns so that the unit commits them. Null when the item fits.
 */
export async function overLimit(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  accountId: string,
  jobId: string,
  files: readonly NewFile[],
): Promise<Refused | null> {
  // A carried file adds nothing: it shares a stored object.
  const added = files.filter((file) => file.copiedFromFileId === null);
  const lifted = await deps.jobs.getLimitLiftedAt(uow, accountId);
  const counted = await deps.intake.countedFor(uow, accountId, lifted);
  const exceeded = exceededLimits(
    counted.items,
    counted.files,
    { jobId, files: added.length, bytes: added.reduce((sum, file) => sum + file.byteSize, 0) },
    await deps.intake.now(uow),
  );
  if (exceeded.length === 0) return null;

  const noticed: { readonly noticeId: string; readonly code: string; readonly stored: number }[] = [];
  for (const { code, stored } of exceeded) {
    const noticeId = randomUUID();
    if (await deps.notices.recordNotice(uow, { noticeId, accountId, jobId, limitCode: code })) {
      noticed.push({ noticeId, code, stored });
    }
  }
  if (noticed.length > 0) {
    await uow.audit.append({
      entryType: AUDIT_CATALOGUE.submissionLimitReached.type,
      sourceObjectType: "SubmissionLimitNotice",
      sourceObjectId: noticed[0]!.noticeId,
      jobId,
      externalReference: jobId,
      newValue: Object.fromEntries(noticed.map((n) => [n.code, n.stored])),
    });
  }
  return {
    retryAfterSeconds: Math.max(...exceeded.map((e) => e.retryAfterSeconds)),
    limits: exceeded.map((e) => e.code),
    ...(exceeded.some((e) => isJobLimit(e.code)) ? { jobId } : {}),
  };
}

/**
 * The files to store: a carried one is filled from the row being corrected, else 404. From a manager's
 * entry of their work, the author carries only what came from them (§4.16).
 */
export async function carriedFiles(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actorId: string,
  ref: string | null,
  declared: readonly NewFile[],
): Promise<readonly NewFile[]> {
  const carries = declared.some((file) => file.copiedFromFileId !== null);
  let sources = carries && ref !== null ? await deps.files.listForSubmission(uow, ref) : [];
  if (sources.length > 0 && (await deps.reviews.findHeader(uow, ref!))?.workOf === actorId) {
    const own = await deps.files.fromSender(
      uow,
      sources.map((file) => file.fileId),
      actorId,
    );
    sources = sources.filter((file) => own.has(file.fileId));
  }
  const files = fillCarried(declared, sources);
  if (files === null) throw new RefusedError("NOT_FOUND");
  return files;
}
