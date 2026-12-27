import type { JobRefs } from "./job-common";
import { entityOf } from "./job-common";
import type { ShiftId } from "../domain/shift";

/** What an entry about a shift or held record names (§4.8). */
export const entityOfShift = (job: JobRefs, shiftId: ShiftId) => ({
  ...entityOf(job),
  sourceObjectType: "Shift",
  sourceObjectId: shiftId,
});
