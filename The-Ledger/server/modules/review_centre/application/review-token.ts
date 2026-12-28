import { createHash } from "node:crypto";
import type { Flag } from "../domain/review-flags";

// The review token (§4.7): the one function, for the reviewer's detail and for the approval. It stops
// an approval of what has changed since it was shown. It is not a secret.

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function entry(flag: Flag): object {
  const { code } = flag;
  // Whether the twin is approved by now changes the decision (§4.7), as an overlap's status does.
  if (flag.code === "overlap" || flag.code === "same_cost_other_sender") {
    const rows = flag.rows.map((row) => ({ id: row.submissionId, status: row.status }));
    return { code, rows: rows.sort((a, b) => byText(a.id, b.id)) };
  }
  if ("rows" in flag) return { code, ids: flag.rows.map((row) => row.submissionId).sort(byText) };
  if ("lines" in flag) {
    const lines = flag.lines.map(({ lineNo, id }) => ({ lineNo, id }));
    return { code, lines: lines.sort((a, b) => a.lineNo - b.lineNo) };
  }
  return { code };
}

export function reviewToken(input: {
  readonly submissionId: string;
  readonly viewerId: string;
  /** The ids of the files that have arrived. */
  readonly arrivedFileIds: readonly string[];
  /** Every flag, those the viewer is shown less of included. */
  readonly flags: readonly Flag[];
}): string {
  const text = JSON.stringify({
    v: 1,
    submissionId: input.submissionId,
    viewerId: input.viewerId,
    files: [...input.arrivedFileIds].sort(byText),
    flags: [...input.flags].sort((a, b) => byText(a.code, b.code)).map(entry),
  });
  return createHash("sha256").update(text, "utf8").digest("hex");
}
