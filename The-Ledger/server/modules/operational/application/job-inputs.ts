import { z } from "zod";
import { sentList } from "./inputs";

// The bodies and queries of part 3.2 (§6.1), under the rules at the head of `inputs.ts`.

const text = z.string();
const optionalText = text.nullish();
const paging = { limit: z.unknown(), cursor: z.unknown() };

/** What the user was shown of the clashes (§4.5). */
const overrideConflicts = sentList(z.strictObject({ workerId: text, jobId: text })).optional();

export const createJobBody = z.strictObject({
  jobId: text,
  siteId: text,
  clientId: text,
  title: text,
  description: optionalText,
  assignedPmId: text,
  scheduledDate: text,
  scheduledEndDate: optionalText,
});
export const updateJobBody = z.strictObject({ title: text.optional(), description: optionalText });
/** The end date is named, `null` for none. */
export const jobDatesBody = z.strictObject({
  scheduledDate: text,
  scheduledEndDate: text.nullable(),
  overrideConflicts,
});
export const reopenBody = z.strictObject({ overrideConflicts });
export const jobPmBody = z.strictObject({ assignedPmId: text });
export const assignBody = z.strictObject({ workerId: text, overrideConflicts });
export const cancelJobBody = z.strictObject({ reason: optionalText, acknowledgedLosses: sentList(text).optional() });
/** The body may be absent. The number of days is the domain's to judge. */
export const removeBody = z.strictObject({ graceDays: z.unknown() });
export const specialRateBody = z.strictObject({ rate: text.nullable() });

export const jobListQuery = z.strictObject({
  ...paging,
  status: text.optional(),
  clientId: text.optional(),
  siteId: text.optional(),
  assignedPmId: text.optional(),
  managerUnavailable: z.enum(["true", "false"]).optional(),
});
export const scheduleQuery = z.strictObject({ ...paging, from: text, to: text, assignedPmId: text.optional() });
export const myJobsQuery = z.strictObject({ ...paging, from: text, to: text });
