// Where a line of usage is drawn from, and how equipment stood to a shift (Phase 4a spec §4.5, §4.6).

export interface UsagePlace {
  readonly locationId: string;
  readonly type: "depot" | "vehicle" | "site";
  readonly siteId: string | null;
  readonly holderWorkerId: string | null;
  readonly isDefault: boolean;
}

/** Of the job's site and the person whose work it is. */
export interface UsageTarget {
  readonly jobId: string;
  readonly siteId: string | null;
  readonly workerId: string;
}

/**
 * Steps 2 to 4 of §4.5, over the company's active places: the job's site store, unless its site is
 * archived, then the worker's van, each only with stock above 0; then the default depot, whatever it
 * holds. Null only where the company has no default depot.
 */
export function drawnFrom<P extends UsagePlace>(
  places: readonly P[],
  target: UsageTarget,
  siteArchived: (siteId: string) => boolean,
  stocked: (locationId: string) => boolean,
): P | null {
  const store = places.find(
    (place) =>
      place.type === "site" && place.siteId === target.siteId && !siteArchived(place.siteId!) && stocked(place.locationId),
  );
  if (store !== undefined) return store;
  const van = places.find(
    (place) => place.type === "vehicle" && place.holderWorkerId === target.workerId && stocked(place.locationId),
  );
  return van ?? places.find((place) => place.isDefault) ?? null;
}

export interface TouchingAssignment {
  readonly jobId: string | null;
  readonly workerId: string | null;
  readonly siteId: string | null;
  readonly endedAt: Date | null;
}

export type AssignmentStanding = "here" | "elsewhere" | "none";

/**
 * From the assignments of one asset that are open now or overlapped the shift: `here` for one to this
 * job, this worker or the job's site; else `elsewhere` for one open now; else `none`.
 */
export function assignmentStanding(rows: readonly TouchingAssignment[], target: UsageTarget): AssignmentStanding {
  const here = rows.some(
    (row) =>
      row.jobId === target.jobId ||
      row.workerId === target.workerId ||
      (row.siteId !== null && row.siteId === target.siteId),
  );
  if (here) return "here";
  return rows.some((row) => row.endedAt === null) ? "elsewhere" : "none";
}
