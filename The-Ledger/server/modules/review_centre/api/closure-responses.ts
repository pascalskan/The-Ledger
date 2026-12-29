import { z } from "zod";
import { historyItem } from "./review-responses";
import { personRef, text, time } from "./responses";

// The answers of the two closure routes (§6.3). Each is strict: a key not listed fails the request.

const summaries = z.array(historyItem);
const unfinishedItem = z.strictObject({ kind: text, id: text });

export const closingOutcome = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("closed") }),
  z.strictObject({ outcome: z.literal("blocked"), pending: summaries }),
]);

export const closurePreview = z.strictObject({
  jobStatus: text,
  pending: summaries,
  shiftsInProgress: z.array(z.strictObject({ shiftId: text, worker: personRef, startedAt: time })),
  unacknowledgedIssueIds: z.array(text),
  unfinished: z.array(unfinishedItem),
  uncorrectedRejections: summaries,
  unreplacedWithdrawals: summaries,
  issues: z.array(z.strictObject({ issueId: text, severity: text, status: text, title: text })),
});
