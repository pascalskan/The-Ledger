import { InvalidValueError } from "../domain/errors";
import { parseUserId, type UserId } from "../domain/ids";
import { parseJobId, type JobId } from "../domain/job-ids";

// An id that is no UUID names nothing: a function another module calls answers it as unknown.

function known<Id>(parse: (raw: unknown) => Id, raw: unknown): Id | null {
  try {
    return parse(raw);
  } catch (error) {
    if (error instanceof InvalidValueError) return null;
    throw error;
  }
}

export const knownJobId = (raw: string) => known<JobId>(parseJobId, raw);
export const knownUserId = (raw: string) => known<UserId>((value) => parseUserId("userId", value), raw);
