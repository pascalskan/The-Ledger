import { z } from "zod";
import { PRIORITY_BANDS, PRIORITY_CHECKS, PRIORITY_REASONS } from "../application/advisory/priorities";
import { whole } from "./responses";
import { queueItem } from "./review-responses";

// What the two advisory routes send (§6.3). Strict, so an amount or any other key fails the request.

export const priorityItem = queueItem.extend({
  band: z.enum(PRIORITY_BANDS),
  reasons: z.array(z.enum(PRIORITY_REASONS)),
  checks: z.array(z.enum(PRIORITY_CHECKS)),
});

const byOutcome = z.strictObject({ approved: whole, rejected: whole });

export const analytics = z.strictObject({
  pending: z.strictObject({ timesheet: whole, report: whole, expense: whole }),
  decisions: z.strictObject({ timesheet: byOutcome, report: byOutcome, expense: byOutcome }),
  medianHoursToDecision: z.number().nonnegative().nullable(),
});
