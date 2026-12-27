import { sharesADay, type DateRange } from "./calendar-date";
import type { UserId } from "./ids";
import type { JobStatus } from "./job";
import type { JobId } from "./job-ids";

// Scheduling conflicts (§4.5, SCHEDULING_DOMAIN): a worker holds current assignments on two jobs in
// `draft`, `scheduled` or `active` whose date ranges share a day. A warning, never a hard block.

export const CONFLICT_STATUSES = ["draft", "scheduled", "active"] as const satisfies readonly JobStatus[];

export const countsForConflicts = (status: JobStatus): boolean =>
  (CONFLICT_STATUSES as readonly JobStatus[]).includes(status);

/** A worker's assignment and what a clash needs of its job. */
export interface Holding {
  readonly workerId: UserId;
  readonly jobId: JobId;
  readonly status: JobStatus;
  readonly dates: DateRange;
  readonly removedAt: Date | null;
}

export interface ConflictPair {
  readonly workerId: UserId;
  readonly jobId: JobId;
}

/**
 * The holdings that clash with a job on these dates, for the commands: assign, change dates and
 * reopen. The job's own status is not asked: a job being reopened is still `pending_closure` and is
 * checked as the active job it becomes. The holdings are those of the workers concerned.
 */
export function findClashes<H extends Holding>(
  target: { readonly jobId: JobId; readonly dates: DateRange },
  holdings: readonly H[],
): H[] {
  return holdings.filter(
    (held) =>
      held.jobId !== target.jobId &&
      held.removedAt === null &&
      countsForConflicts(held.status) &&
      sharesADay(held.dates, target.dates),
  );
}

/**
 * The indicators of one schedule entry (§4.5): for each of its crew, the other jobs that clash. An
 * entry that does not itself count, a `pending_closure` one, has none.
 */
export function indicatorClashes<H extends Holding>(
  entry: {
    readonly jobId: JobId;
    readonly status: JobStatus;
    readonly dates: DateRange;
    readonly crew: ReadonlySet<UserId>;
  },
  holdings: readonly H[],
): H[] {
  if (!countsForConflicts(entry.status)) return [];
  return findClashes(entry, holdings).filter((held) => entry.crew.has(held.workerId));
}

/**
 * `overrideConflicts`: the pairs the user was shown, ids parsed. Refused only if a present clash is
 * not named; a named clash that has gone is ignored. `clashes` are all the present ones: what a
 * refusal lists, and, when allowed and not empty, what the override entry and events cover.
 */
export function checkOverride<C extends ConflictPair>(
  present: readonly C[],
  named: readonly ConflictPair[],
): { readonly allowed: boolean; readonly clashes: readonly C[] } {
  const key = (pair: ConflictPair) => `${pair.workerId}:${pair.jobId}`;
  const shown = new Set(named.map(key));
  return { allowed: present.every((clash) => shown.has(key(clash))), clashes: present };
}
