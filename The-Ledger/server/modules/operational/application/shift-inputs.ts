import { z } from "zod";
import { sentList } from "./inputs";

// The bodies and queries of the shift and held-hours routes (§6.1, §6.2): strict. Only the shape is
// checked here; the rules of a value are the domain's.

const text = z.string();
const optionalText = text.nullish();
const paging = { limit: z.unknown(), cursor: z.unknown() };

const startShape = {
  shiftId: text,
  jobId: text,
  startedAt: text,
  deviceId: optionalText,
  offlineQueued: z.boolean(),
};
/** A start takes no `breakMinutes` or `notes`: there they are unknown fields. */
export const startShiftBody = z.strictObject(startShape);
export const completedRecordBody = z.strictObject({
  ...startShape,
  endedAt: text,
  breakMinutes: z.number().optional(),
  notes: optionalText,
});
export const isCompletedRecord = (input: unknown): boolean =>
  typeof input === "object" && input !== null && "endedAt" in input;

export const endShiftBody = z.strictObject({
  endedAt: text,
  breakMinutes: z.number(),
  notes: optionalText,
  deviceId: optionalText,
  offlineQueued: z.boolean(),
});

export const handEntryBody = z.strictObject({
  shiftId: text,
  workerId: text,
  startedAt: text,
  endedAt: text,
  breakMinutes: z.number(),
  notes: optionalText,
  reason: text,
});

export const closeShiftBody = z.strictObject({ endedAt: text, breakMinutes: z.number(), reason: text });

export const acceptHeldBody = z.strictObject({ reason: text, confirmedOverlaps: sentList(text).optional() });
export const declineHeldBody = z.strictObject({ reason: text });

const shiftStatus = z.enum(["in_progress", "ended"]).optional();
export const shiftListQuery = z.strictObject({ ...paging, status: shiftStatus });
export const heldListQuery = z.strictObject({
  ...paging,
  status: z.enum(["held", "accepted", "declined"]).optional(),
  jobId: text.optional(),
});
