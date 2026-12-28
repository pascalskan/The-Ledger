import { z } from "zod";
import { parseJobId } from "../domain/job-ids";
import { parseInstant, parseShiftId } from "../domain/shift";

// The cursors of the shift, held and grace-job lists (§6.5). The time is kept as text to the microsecond.

const microsecondText = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/)
  .transform((at) => {
    // A date PostgreSQL would refuse is an invalid cursor. `parseInstant` takes milliseconds.
    parseInstant("cursor", `${at.slice(0, 23)}Z`);
    return at;
  });

export const shiftCursor = z
  .strictObject({ startedAt: microsecondText, shiftId: z.string() })
  .transform(({ startedAt, shiftId }) => ({ startedAt, shiftId: parseShiftId(shiftId) }));

export const graceCursor = z
  .strictObject({ itemsUntil: microsecondText, jobId: z.string() })
  .transform(({ itemsUntil, jobId }) => ({ itemsUntil, jobId: parseJobId(jobId) }));

export const heldCursor = z
  .strictObject({ receivedAt: microsecondText, shiftId: z.string() })
  .transform(({ receivedAt, shiftId }) => ({ receivedAt, shiftId: parseShiftId(shiftId) }));
