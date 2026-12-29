import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  incomingFileKey,
  storedFileKey,
  type ExecutionContext,
  type FileContentType,
  type FileStorage,
  type ModuleDeps,
  type UnitOfWork,
} from "../../../platform";
import { RefusedError } from "../domain/errors";
import { assertUploadOpen, isDeclaredContent } from "../domain/files";
import type { OwnedFile, StoredFile, UploadRepository } from "../domain/repositories";
import { actorWith, ANYONE, command, type Actor, type ReviewDependencies } from "./context";
import { fieldsOf } from "./fields";
import { fileRef } from "./issue-view";
import { mayReenter } from "./re-entry";

// UC4-14, UC4-15 and the sender's side of Q4-07 (§4.13). A file is uploaded and confirmed by the
// sender of its submission or problem alone. It is read by the sender (of another's work, only while
// they may review it) and, of a rejected entry a manager made of their work, by the author for the
// files that came from them (§4.16). Anyone else is answered as for no file.

export interface FileDependencies extends ReviewDependencies {
  readonly storage: FileStorage;
  readonly uploads: UploadRepository<UnitOfWork>;
  readonly logger: ModuleDeps["logger"];
}

export type UploadAnswer =
  | { readonly arrived: true }
  | {
      readonly arrived: false;
      readonly url: string;
      readonly method: "PUT";
      readonly headers: Readonly<Record<string, string>>;
      readonly expiresAt: Date;
    };

const uuid = z.strictObject({ fileId: z.string().uuid() });
/** In lower case: a key is built from it. */
const knownFileId = (value: unknown) => fieldsOf(uuid, { fileId: value }).fileId.toLowerCase();

/** A refusal that the next try would meet again. */
const isFinal = (error: unknown) =>
  error instanceof RefusedError && (error.code === "UPLOAD_CLOSED" || error.code === "JOB_NOT_OPEN");

async function ownFile(deps: FileDependencies, uow: UnitOfWork, actorId: string, fileId: string): Promise<OwnedFile> {
  const found = await deps.uploads.findFile(uow, fileId);
  if (found === null || found.ownerId !== actorId) throw new RefusedError("NOT_FOUND");
  return found;
}

/**
 * The author of the work, of a rejected entry a manager made of it: the files that came from them,
 * for reading only (§4.16). Uploading and confirming stay the sender's.
 */
async function authorMayRead(deps: FileDependencies, uow: UnitOfWork, actorId: string, found: OwnedFile) {
  const { submissionId, fileId } = found.file;
  if (submissionId === null) return false;
  const row = await deps.reviews.findHeader(uow, submissionId);
  if (row?.workOf !== actorId || row.status !== "rejected") return false;
  return (await deps.files.fromSender(uow, [fileId], actorId)).has(fileId);
}

/**
 * The sender, who of another's work reads the files only while they may review it (§4.16): they are a
 * leaver's, and a manager's access ends with the job.
 */
async function senderMayRead(deps: FileDependencies, uow: UnitOfWork, actor: Actor, found: OwnedFile) {
  const { submissionId } = found.file;
  if (submissionId === null) return true;
  const row = await deps.reviews.findHeader(uow, submissionId);
  return row!.workOf === null || (await mayReenter(deps, uow, actor, [row!.jobId]));
}

async function assertOpen(deps: FileDependencies, uow: UnitOfWork, found: OwnedFile, status: string | null) {
  if (status === null) throw new RefusedError("NOT_FOUND");
  // Only a problem's state depends on the time; for a submission it is not read.
  const now = found.owner.kind === "issue" ? await deps.issues.readClock(uow) : new Date();
  assertUploadOpen(found.owner, status, now);
}

/** `FileRef` of a file that has arrived, also where the row was read before this confirm named it. */
const arrivedRef = (file: StoredFile) => ({ ...fileRef(file), arrived: true });

/**
 * Deletes an object that is no longer wanted. A failure changes no answer: the object is one that no
 * row names, left to the clean-up of Phase 9.
 */
async function discard(deps: FileDependencies, context: ExecutionContext, fileId: string, key: string) {
  try {
    await deps.storage.delete(key);
  } catch (error) {
    const problem = error instanceof Error ? error.name : "unknown";
    deps.logger.warn({ companyId: context.companyId, fileId, problem }, "file_object_not_deleted");
  }
}

export async function requestUpload(
  deps: FileDependencies,
  context: ExecutionContext,
  id: unknown,
): Promise<UploadAnswer> {
  const actor = actorWith(context, ANYONE);
  const fileId = knownFileId(id);
  const wanted = await command(deps, context, ANYONE, async (uow) => {
    const found = await ownFile(deps, uow, actor.userId, fileId);
    if (found.file.storageKey !== null) return null;
    const job = await deps.jobs.getJobContext(uow, found.jobId);
    await assertOpen(deps, uow, found, job?.status ?? null);
    return found.file;
  });
  if (wanted === null) return { arrived: true };
  const contentType = wanted.contentType as FileContentType;
  const signed = await deps.storage.signUpload(incomingFileKey(context.companyId, fileId), contentType, wanted.byteSize);
  return {
    arrived: false,
    url: signed.url,
    method: "PUT",
    headers: { "Content-Type": contentType },
    expiresAt: signed.expiresAt,
  };
}

/**
 * The incoming object is copied to a new key and the copy is checked, outside any unit: a URL that is
 * still valid can change the incoming object only. Then one unit takes the locks, reads the state
 * again and names the copy. The copy is deleted unless that unit named it; where the commit itself
 * fails it is kept, since the row may name it. The incoming object is deleted only after a commit or
 * a final refusal, because the phone sends the confirm again.
 */
export async function confirmUpload(deps: FileDependencies, context: ExecutionContext, id: unknown) {
  const actor = actorWith(context, ANYONE);
  const fileId = knownFileId(id);
  const incoming = incomingFileKey(context.companyId, fileId);
  const dropIncoming = () => discard(deps, context, fileId, incoming);
  const read = () =>
    command(deps, context, ANYONE, async (uow) => {
      const found = await ownFile(deps, uow, actor.userId, fileId);
      if (found.file.storageKey === null) {
        const job = await deps.jobs.getJobContext(uow, found.jobId);
        await assertOpen(deps, uow, found, job?.status ?? null);
      }
      return found;
    });

  try {
    const { file: declared, jobId } = await read();
    // A lost answer can leave the incoming object behind: the repeat drops it.
    if (declared.storageKey !== null) return dropIncoming().then(() => arrivedRef(declared));

    const copy = storedFileKey(context.companyId, randomUUID());
    if (!(await deps.storage.copy(incoming, copy))) {
      // Another confirm may have taken it since the read.
      const { file: again } = await read();
      if (again.storageKey !== null) return arrivedRef(again);
      throw new RefusedError("UPLOAD_MISSING");
    }

    // Whether the copy stays. Set as the last statement of the unit that names it: a unit whose work
    // fails leaves it unset, and one whose commit fails keeps the copy, which the row may name.
    let kept = false;
    try {
      const stored = await deps.storage.inspect(copy);
      // A copy just made and not found is a fault of the store, not of the file.
      if (stored === null) throw new Error("The copy of an upload is not there");
      if (!isDeclaredContent(declared.contentType, declared.byteSize, stored)) {
        await dropIncoming();
        throw new RefusedError("UPLOAD_MISMATCH");
      }
      const file = await command(deps, context, ANYONE, async (uow) => {
        const status = await deps.jobs.lockJobForSubmission(uow, jobId);
        await deps.uploads.lockFile(uow, declared);
        const found = await ownFile(deps, uow, actor.userId, fileId);
        // Another confirm won: answered as it stands.
        if (found.file.storageKey !== null) return found.file;
        await assertOpen(deps, uow, found, status);
        await deps.uploads.markArrived(uow, fileId, copy);
        // The last statement of the work: only the commit is left, and one that fails may have happened.
        kept = true;
        return found.file;
      });
      await dropIncoming();
      return arrivedRef(file);
    } finally {
      if (!kept) await discard(deps, context, fileId, copy);
    }
  } catch (error) {
    if (isFinal(error)) await dropIncoming();
    throw error;
  }
}

export async function downloadLink(deps: FileDependencies, context: ExecutionContext, id: unknown) {
  const actor = actorWith(context, ANYONE);
  const fileId = knownFileId(id);
  // A query: one unit, no lock (§5.5).
  const file = await deps.run(context, async (uow) => {
    const found = await deps.uploads.findFile(uow, fileId);
    if (found === null) throw new RefusedError("NOT_FOUND");
    const may =
      found.ownerId === actor.userId
        ? await senderMayRead(deps, uow, actor, found)
        : await authorMayRead(deps, uow, actor.userId, found);
    if (!may) throw new RefusedError("NOT_FOUND");
    if (found.file.storageKey === null) throw new RefusedError("NOT_FOUND");
    return found.file;
  });
  const signed = await deps.storage.signDownload(file.storageKey!, file.contentType as FileContentType);
  return { url: signed.url, expiresAt: signed.expiresAt };
}
