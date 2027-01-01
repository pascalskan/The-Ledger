import type { UploadType } from "./upload";

// The uploads of §3.3. One changes once: when the checked copy is named.

export interface NewUpload {
  readonly uploadId: string;
  readonly siteId: string;
  readonly jobId: string | null;
  readonly contentType: UploadType;
  /** As declared, until the upload is completed: then the size of what is kept. */
  readonly sizeBytes: number;
  readonly uploadedBy: string;
}

export interface UploadRecord extends NewUpload {
  readonly storageKey: string | null;
  readonly createdAt: Date;
  /** `createdAt` as a cursor writes it, to the microsecond. */
  readonly position: string;
}

export interface UploadRepository<Uow> {
  insert(uow: Uow, upload: NewUpload): Promise<void>;
  find(uow: Uow, uploadId: string): Promise<UploadRecord | null>;
  /** The row locked. */
  lock(uow: Uow, uploadId: string): Promise<UploadRecord | null>;
  complete(uow: Uow, uploadId: string, storageKey: string, sizeBytes: number): Promise<void>;
  /** What this person asked to upload since, finished or not, at the sizes asked for, and the time now. */
  recent(uow: Uow, uploadedBy: string, days: number): Promise<{ createdAt: Date; sizeBytes: number; now: Date }[]>;
  /** Completed ones only, newest first: of a job, or the site's own documents. */
  listCompleted(
    uow: Uow,
    of: { readonly siteId: string; readonly jobId: string | null },
    after: { readonly position: string; readonly uploadId: string } | null,
    limit: number,
  ): Promise<UploadRecord[]>;
}
