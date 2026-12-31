// What staff may upload for a client (§3.3, §4.5): PDF, JPEG and PNG of at most 10 MB.

export const UPLOAD_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];

const LEADING: Readonly<Record<UploadType, readonly number[]>> = {
  "application/pdf": [0x25, 0x50, 0x44, 0x46, 0x2d],
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};

/** Whether what arrived has the declared size and starts as the declared type does. */
export const isDeclaredUpload = (
  contentType: UploadType,
  sizeBytes: number,
  found: { readonly byteSize: number; readonly head: Uint8Array },
): boolean => found.byteSize === sizeBytes && LEADING[contentType].every((byte, i) => found.head[i] === byte);

const DAY_MS = 24 * 60 * 60 * 1000;
const GIB = 1024 * 1024 * 1024;

/** How far back a count reads: the longest window. */
export const UPLOAD_HISTORY_DAYS = 7;

// Review's figures for one person's files (Phase 4 §4.15), counted over what they asked to upload.
const LIMITS = [
  { days: 1, files: 300, bytes: 2 * GIB },
  { days: 7, files: 600, bytes: 4 * GIB },
] as const;

/** Null when one more file of this size is within every limit; else the seconds to wait, 60 or more. */
export function uploadWait(
  recent: readonly { readonly createdAt: Date; readonly sizeBytes: number }[],
  adding: number,
  now: Date,
): number | null {
  let wait: number | null = null;
  for (const limit of LIMITS) {
    const window = limit.days * DAY_MS;
    const inWindow = recent
      .filter((row) => row.createdAt.getTime() > now.getTime() - window)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    let files = inWindow.length + 1;
    let bytes = inWindow.reduce((sum, row) => sum + row.sizeBytes, adding);
    // The oldest leave first: as long as is over, wait until the next has left.
    for (const row of inWindow) {
      if (files <= limit.files && bytes <= limit.bytes) break;
      files -= 1;
      bytes -= row.sizeBytes;
      const seconds = Math.ceil((row.createdAt.getTime() + window - now.getTime()) / 1000);
      wait = Math.max(wait ?? 0, 60, seconds);
    }
  }
  return wait;
}
