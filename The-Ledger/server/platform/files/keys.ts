import { FileStorageError } from "./errors";
import type { FileContentType } from "./types";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const URL_LIFETIME_SECONDS = 15 * 60;
/** How long a link a client downloads with lasts (PA6a-10). */
export const PORTAL_URL_LIFETIME_SECONDS = 60;

export const EXTENSIONS: Readonly<Record<FileContentType, string>> = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
});

export function isContentType(value: unknown): value is FileContentType {
  return typeof value === "string" && Object.hasOwn(EXTENSIONS, value);
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// Lower case only, and nothing but these three segments: no dot, backslash, colon, percent sign,
// drive letter, device name or stream name can be part of a key.
const KEY = new RegExp(`^${UUID}/(?:incoming|files)/${UUID}$`);
const INCOMING_KEY = new RegExp(`^${UUID}/incoming/${UUID}$`);

const checked = (key: string): string => {
  if (!KEY.test(key)) throw new FileStorageError("the key is not in the accepted form");
  return key;
};

/** Where a browser uploads a file. The ids are lower-case UUIDs: validate a caller's before this. */
export const incomingFileKey = (companyId: string, fileId: string) => checked(`${companyId}/incoming/${fileId}`);
/** Where a checked copy is kept, under an id the server has just made. */
export const storedFileKey = (companyId: string, id: string) => checked(`${companyId}/files/${id}`);

export function isFileKey(value: unknown): value is string {
  return typeof value === "string" && KEY.test(value);
}

export function isIncomingKey(value: unknown): value is string {
  return typeof value === "string" && INCOMING_KEY.test(value);
}
