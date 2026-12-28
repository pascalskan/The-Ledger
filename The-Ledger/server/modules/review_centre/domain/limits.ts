import type { LimitCode } from "./repositories";

// The submission limits (§4.15, D-22): rolling windows for each account, the same everywhere. They are
// constants, with no option and no setting: a stolen account must not be able to lift them.

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const GIB = 1024 * 1024 * 1024;

/** How far back a count reads: the longest window. */
export const LIMIT_HISTORY_DAYS = 7;

/** `Retry-After` is never under this. */
const MIN_WAIT_SECONDS = 60;

export interface CountedItem {
  readonly at: Date;
  readonly jobId: string;
}

export interface CountedFile {
  readonly at: Date;
  readonly bytes: number;
}

/** What one request would add: one item, on its job, with the files it declares. */
export interface Adding {
  readonly jobId: string;
  readonly files: number;
  readonly bytes: number;
}

export interface Exceeded {
  readonly code: LimitCode;
  /** What the window holds now, before the request. */
  readonly stored: number;
  readonly retryAfterSeconds: number;
}

interface Unit {
  readonly at: Date;
  readonly weight: number;
}

/**
 * The limits the request is over, in the order of §3.9a: over when what the window holds and what the
 * request adds exceed the figure. The wait runs until enough of the oldest rows have left the window.
 */
export function exceededLimits(
  items: readonly CountedItem[],
  files: readonly CountedFile[],
  adding: Adding,
  now: Date,
): readonly Exceeded[] {
  const every = items.map(({ at }) => ({ at, weight: 1 }));
  const onJob = items.filter((item) => item.jobId === adding.jobId).map(({ at }) => ({ at, weight: 1 }));
  const fileCount = files.map(({ at }) => ({ at, weight: 1 }));
  const fileBytes = files.map(({ at, bytes }) => ({ at, weight: bytes }));
  const table: readonly [LimitCode, readonly Unit[], number, number, number][] = [
    ["items_day", every, 1, 100, DAY_MS],
    ["items_week", every, 1, 200, WEEK_MS],
    ["job_items_day", onJob, 1, 80, DAY_MS],
    ["job_items_week", onJob, 1, 150, WEEK_MS],
    ["files_day", fileCount, adding.files, 300, DAY_MS],
    ["files_week", fileCount, adding.files, 600, WEEK_MS],
    ["bytes_day", fileBytes, adding.bytes, 2 * GIB, DAY_MS],
    ["bytes_week", fileBytes, adding.bytes, 4 * GIB, WEEK_MS],
  ];

  const exceeded: Exceeded[] = [];
  for (const [code, units, added, figure, windowMs] of table) {
    if (added === 0) continue;
    const inWindow = units
      .filter((unit) => unit.at.getTime() > now.getTime() - windowMs)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    const stored = inWindow.reduce((sum, unit) => sum + unit.weight, 0);
    if (stored + added <= figure) continue;
    let left = stored;
    let waitMs = windowMs;
    for (const unit of inWindow) {
      left -= unit.weight;
      if (left + added <= figure) {
        waitMs = unit.at.getTime() + windowMs - now.getTime();
        break;
      }
    }
    exceeded.push({ code, stored, retryAfterSeconds: Math.max(MIN_WAIT_SECONDS, Math.ceil(waitMs / 1000)) });
  }
  return exceeded;
}
