import { z } from "zod";
import { sentList } from "./inputs";

// The bodies and queries of the request routes (§6.1), under the rules at the head of `inputs.ts`.

const text = z.string();
const optionalText = text.nullish();

export const rateRequestBody = z.strictObject({
  requestId: text,
  kind: text,
  jobId: text,
  workerId: text,
  amount: text,
  note: optionalText,
});
/** What the CEO was shown: the special rate's row is named, `null` for none, on a special request only. */
export const approveRateBody = z.strictObject({
  normalRateId: text,
  specialRateRowId: text.nullable().optional(),
  note: optionalText,
});
export const cancellationRequestBody = z.strictObject({ requestId: text, jobId: text, reason: text });
export const approveCancellationBody = z.strictObject({
  reason: optionalText,
  acknowledgedLosses: sentList(text).optional(),
  note: optionalText,
});
export const declineBody = z.strictObject({ note: optionalText });
export const requestListQuery = z.strictObject({ limit: z.unknown(), cursor: z.unknown(), status: text.optional() });
