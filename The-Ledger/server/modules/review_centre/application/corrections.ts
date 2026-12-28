import { RefusedError } from "../domain/errors";
import type { NewFile } from "../domain/repositories";

// Corrections are not built yet: job M3b builds them, deletes `refuseCorrectionUntilM3b` and writes
// `canCorrect`. Until then nothing with a reference is stored, so no unchecked reference exists.

export function refuseCorrectionUntilM3b(item: {
  readonly rejectedSubmissionRef?: string | null;
  readonly files: readonly Pick<NewFile, "copiedFromFileId">[];
}): void {
  if (item.rejectedSubmissionRef) throw new RefusedError("CORRECTION_NOT_ALLOWED");
  // A carried file is one of the row in the reference; with none there is nothing to carry from.
  if (item.files.some((file) => file.copiedFromFileId !== null)) throw new RefusedError("NOT_FOUND");
}

/** Whether §4.5 would accept a correction or replacement of this row now. M3b writes the rule. */
export const canCorrect = (): boolean => false;
