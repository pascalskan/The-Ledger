import { randomUUID } from "node:crypto";
import {
  ForbiddenError,
  incomingFileKey,
  MAX_FILE_BYTES,
  NotFoundError,
  storedFileKey,
  UnreadablePictureError,
  type ExecutionContext,
  type UnitOfWork,
} from "../../../platform";
import { RefusedError } from "../domain/errors";
import { isDeclaredUpload, UPLOAD_HISTORY_DAYS, uploadWait, type UploadType } from "../domain/upload";
import type { UploadRecord, UploadRepository } from "../domain/upload-repository";
import { actorFor, idOf, runAs } from "./context";
import type { DocumentDependencies } from "./document-context";
import { documentFields, uploadFields } from "./document-inputs";
import { sharingPlace, type Sharer } from "./sharing-authority";

// UC6a-08 for a file staff upload (§4.5 `file`, §6.2). The incoming object is copied to a new key,
// the copy is checked and, of a picture, stripped, between two units; the second asks the right again
// and names what was checked. An upload is completed once, by the person who asked for it.

export interface UploadDependencies extends DocumentDependencies {
  readonly uploads: UploadRepository<UnitOfWork>;
}

export interface UploadLink {
  readonly uploadId: string;
  readonly url: string;
  readonly method: "PUT";
  readonly headers: Readonly<Record<string, string>>;
  readonly expiresAt: Date;
}

export interface CompletedUpload {
  readonly uploadId: string;
  readonly siteId: string;
  readonly jobId: string | null;
  readonly contentType: UploadType;
  readonly sizeBytes: number;
  /** A PDF is kept as it is, its author's name and all: the screen says so. */
  readonly keptAsItIs: boolean;
}

export const completedUpload = (upload: UploadRecord): CompletedUpload => ({
  uploadId: upload.uploadId,
  siteId: upload.siteId,
  jobId: upload.jobId,
  contentType: upload.contentType,
  sizeBytes: upload.sizeBytes,
  keptAsItIs: upload.contentType === "application/pdf",
});

export function createStaffUploads(deps: UploadDependencies) {
  const sharer = (context: ExecutionContext): Sharer => ({
    userId: actorFor(context, "shareDocuments"),
    role: context.actor.kind === "user" ? context.actor.role : "",
  });

  /** A failure changes no answer; the log holds what would find the object. */
  async function discard(context: ExecutionContext, key: string): Promise<void> {
    try {
      await deps.storage.delete(key);
    } catch (error) {
      const problem = error instanceof Error ? error.name : "unknown";
      const objectId = key.slice(key.lastIndexOf("/") + 1);
      deps.logger.warn({ companyId: context.companyId, objectId, problem }, "upload_object_not_deleted");
    }
  }

  /** A new key to copy to. Logged before anything is written, so that a left object can be found. */
  function newCopy(context: ExecutionContext): string {
    const objectId = randomUUID();
    deps.logger.info({ companyId: context.companyId, objectId }, "upload_copy_started");
    return storedFileKey(context.companyId, objectId);
  }

  /**
   * The upload, asked for by this person, where they may still share. `refused` is told of a refusal
   * that stands: the job can take no document, or is no longer theirs.
   */
  async function openUpload(uow: UnitOfWork, uploadId: string, actor: Sharer, locked: boolean, refused: () => void) {
    const seen = await deps.uploads.find(uow, uploadId);
    if (seen === null || seen.uploadedBy !== actor.userId) throw new NotFoundError();
    try {
      await sharingPlace(uow, seen, actor);
    } catch (error) {
      if (error instanceof ForbiddenError || (error instanceof RefusedError && error.code === "NOT_SHAREABLE")) refused();
      throw error;
    }
    // Read again under the place's lock and, to name the copy, its own.
    const upload = locked ? (await deps.uploads.lock(uow, uploadId))! : (await deps.uploads.find(uow, uploadId))!;
    return upload;
  }

  return {
    async ask(context: ExecutionContext, body: unknown): Promise<UploadLink> {
      const actor = sharer(context);
      const fields = documentFields(uploadFields, body);
      const uploadId = randomUUID();
      // Signed before the unit: where there is no file store, nothing is written.
      const signed = await deps.storage.signUpload(
        incomingFileKey(context.companyId, uploadId),
        fields.contentType,
        fields.sizeBytes,
      );
      // The user's row is locked first, so one person's requests are counted one at a time.
      await runAs(deps, context, "shareDocuments", async (uow) => {
        const place = await sharingPlace(uow, { siteId: fields.siteId, jobId: fields.jobId ?? null }, actor);
        const recent = await deps.uploads.recent(uow, actor.userId, UPLOAD_HISTORY_DAYS);
        // With nothing to count, no time is needed.
        const wait = recent.length === 0 ? null : uploadWait(recent, fields.sizeBytes, recent[0]!.now);
        if (wait !== null) throw new RefusedError("RATE_LIMITED", { retryAfterSeconds: wait });
        await deps.uploads.insert(uow, {
          uploadId,
          siteId: place.siteId,
          jobId: place.jobId,
          contentType: fields.contentType,
          sizeBytes: fields.sizeBytes,
          uploadedBy: actor.userId,
        });
      });
      return {
        uploadId,
        url: signed.url,
        method: "PUT",
        headers: { "Content-Type": fields.contentType },
        expiresAt: signed.expiresAt,
      };
    },

    async complete(context: ExecutionContext, id: unknown): Promise<CompletedUpload> {
      const actor = sharer(context);
      const uploadId = idOf(id);
      const incoming = incomingFileKey(context.companyId, uploadId);
      // As review does, a final refusal drops what was sent. A passing fault leaves it for another try.
      let final = false;
      const refused = () => {
        final = true;
      };
      const dropIfFinal = async (error: unknown): Promise<never> => {
        if (final) await discard(context, incoming);
        throw error;
      };
      const declared = await runAs(deps, context, "shareDocuments", (uow) =>
        openUpload(uow, uploadId, actor, false, refused),
      ).catch(dropIfFinal);
      if (declared.storageKey !== null) {
        // The link lives on after a completion: what was put under it since is not kept.
        await discard(context, incoming);
        throw new RefusedError("STEP_NOT_ALLOWED");
      }

      // What is checked and what is kept are copies: the upload URL can change the incoming object only.
      const taken = newCopy(context);
      let kept = taken;
      let named = false;
      try {
        // Nothing was uploaded, or another completion has taken it.
        if (!(await deps.storage.copy(incoming, taken))) throw new RefusedError("STEP_NOT_ALLOWED");
        const found = await deps.storage.inspect(taken);
        if (found === null) throw new Error("The copy of an upload is not there");
        if (!isDeclaredUpload(declared.contentType, declared.sizeBytes, found)) {
          await discard(context, incoming);
          throw new RefusedError("NOT_SHAREABLE");
        }
        let sizeBytes = found.byteSize;
        if (declared.contentType !== "application/pdf") {
          kept = newCopy(context);
          if (!(await deps.storage.copyWithoutMetadata(taken, kept, declared.contentType))) {
            throw new Error("The copy of an upload is not there");
          }
          const stripped = await deps.storage.inspect(kept);
          if (stripped === null) throw new Error("The copy of an upload is not there");
          // A header written anew can add a few bytes to a picture at the limit.
          if (stripped.byteSize > MAX_FILE_BYTES) {
            await discard(context, incoming);
            throw new RefusedError("NOT_SHAREABLE");
          }
          sizeBytes = stripped.byteSize;
        }
        const done = await runAs(deps, context, "shareDocuments", async (uow) => {
          const upload = await openUpload(uow, uploadId, actor, true, refused);
          // Another completion won.
          if (upload.storageKey !== null) throw new RefusedError("STEP_NOT_ALLOWED");
          await deps.uploads.complete(uow, uploadId, kept, sizeBytes);
          // The last statement of the work: only the commit is left, and one that fails may have happened.
          named = true;
          return completedUpload({ ...upload, sizeBytes });
        });
        await discard(context, incoming);
        return done;
      } catch (error) {
        if (named) {
          const objectId = kept.slice(kept.lastIndexOf("/") + 1);
          deps.logger.warn({ companyId: context.companyId, objectId }, "upload_copy_commit_unknown");
        }
        if (error instanceof UnreadablePictureError) {
          await discard(context, incoming);
          throw new RefusedError("NOT_SHAREABLE");
        }
        return await dropIfFinal(error);
      } finally {
        if (kept !== taken) await discard(context, taken);
        if (!named) await discard(context, kept);
      }
    },
  };
}

export type StaffUploads = ReturnType<typeof createStaffUploads>;
