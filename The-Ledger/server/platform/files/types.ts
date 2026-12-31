import type { RequestHandler } from "express";

// File storage (D-11, Phase 4 spec §6.5). Records name their files by key; no bytes are kept in
// the database. A key is built by the server: `<company_id>/incoming/<file_id>` for what a browser
// uploads, `<company_id>/files/<uuid>` for a checked copy. Every operation refuses any other shape.

export type FileContentType = "image/jpeg" | "image/png" | "application/pdf";

export interface SignedFileUrl {
  /** Same-origin and relative. Whoever holds it may use it until it expires: never log it. */
  readonly url: string;
  readonly method: "PUT" | "GET";
  readonly expiresAt: Date;
}

export interface StoredFileInfo {
  readonly byteSize: number;
  /** The first 16 bytes, or fewer for a shorter file. */
  readonly head: Uint8Array;
}

/** What a module gets as `deps.fileStorage`. */
export interface FileStorage {
  /** For an `incoming/` key only: an upload can never change a checked file. */
  signUpload(key: string, contentType: FileContentType, byteSize: number): Promise<SignedFileUrl>;
  /** `lifetimeSeconds` shortens the link's life: a whole number from 1 to the usual 15 minutes. */
  signDownload(key: string, contentType: FileContentType, lifetimeSeconds?: number): Promise<SignedFileUrl>;
  /** False when there is no source. Both keys are of one company; an object that is there is never replaced. */
  copy(from: string, to: string): Promise<boolean>;
  /**
   * PA6a-10: a copy of a stored JPEG or PNG without its metadata, written once, to a new `files/` key.
   * False when there is no source. `UnreadablePictureError` for a picture that cannot be read, is not
   * of the type named, or is of any other type. The source is not touched.
   */
  copyWithoutMetadata(from: string, to: string, contentType: FileContentType): Promise<boolean>;
  inspect(key: string): Promise<StoredFileInfo | null>;
  /** Silent when there is no object. */
  delete(key: string): Promise<void>;
}

/** The platform's own view: the same object, with the handler `createApiApp` mounts at `/files-local`. */
export interface PlatformFileStorage extends FileStorage {
  readonly route: RequestHandler;
}
