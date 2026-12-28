import { RefusedError } from "./errors";
import { issueStatusAt, type IssueState } from "./issue";
import type { NewFile, StoredFile } from "./repositories";

// When a declared file may still arrive, and what may be stored as it (§4.13, UC4-14, UC4-15).

/** What a file belongs to: one of a submission or an issue. */
export type FileOwnerState =
  | { readonly kind: "submission"; readonly status: string; readonly arrivedLate: boolean }
  | { readonly kind: "issue"; readonly issue: IssueState };

/**
 * The owner first: a decided or withdrawn submission and a problem that reads as closed take no
 * file. Then the job: a finished one takes only the files of a late cost (D-35).
 */
export function assertUploadOpen(owner: FileOwnerState, jobStatus: string, now: Date): void {
  const closed =
    owner.kind === "submission" ? owner.status !== "pending_review" : issueStatusAt(owner.issue, now) === "closed";
  if (closed) throw new RefusedError("UPLOAD_CLOSED");
  const lateCost = owner.kind === "submission" && owner.arrivedLate;
  if ((jobStatus === "closed" || jobStatus === "cancelled") && !lateCost) throw new RefusedError("JOB_NOT_OPEN");
}

const LEADING: Readonly<Record<string, readonly number[]>> = {
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "application/pdf": [0x25, 0x50, 0x44, 0x46, 0x2d],
};

/** Whether what arrived has the declared size and starts as the declared type does. */
export function isDeclaredContent(
  contentType: string,
  byteSize: number,
  found: { readonly byteSize: number; readonly head: Uint8Array },
): boolean {
  const leading = LEADING[contentType];
  return leading !== undefined && found.byteSize === byteSize && leading.every((byte, i) => found.head[i] === byte);
}

/**
 * A carried file is an arrived one of the submission being corrected, with the same purpose; its type,
 * size and stored object are the source's (§4.13). Null when one names no such file.
 */
export function fillCarried(declared: readonly NewFile[], sources: readonly StoredFile[]): NewFile[] | null {
  const filled: NewFile[] = [];
  for (const file of declared) {
    if (file.copiedFromFileId === null) {
      filled.push(file);
      continue;
    }
    const source = sources.find((s) => s.fileId === file.copiedFromFileId && s.purpose === file.purpose);
    if (source === undefined || source.storageKey === null || source.uploadedAt === null) return null;
    const { contentType, byteSize, storageKey, uploadedAt } = source;
    filled.push({ ...file, contentType, byteSize, storageKey, uploadedAt });
  }
  return filled;
}
