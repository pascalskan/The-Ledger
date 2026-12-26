import { DAY_MS, MINUTE_MS, within } from "./time";

// Wrong codes, for the app (§4.13) and for e-mailed codes (§4.15) alike: 5 in 15 minutes and
// 30 in 30 days. A right code removes nothing.

export type CodeLimitWindow = "short" | "month";

const LIMITS: readonly { readonly window: CodeLimitWindow; readonly ms: number; readonly max: number }[] = [
  { window: "short", ms: 15 * MINUTE_MS, max: 5 },
  { window: "month", ms: 30 * DAY_MS, max: 30 },
];
const KEPT = 30;

export interface CodeLimitState {
  /** True: refuse without looking at the code. */
  readonly blocked: boolean;
  readonly reached: readonly CodeLimitWindow[];
  /** When the oldest counted failure of every reached limit has aged out. */
  readonly retryAt: Date | null;
}

export function codeLimitState(failures: readonly Date[], now: Date): CodeLimitState {
  const reached: CodeLimitWindow[] = [];
  let retryAt: Date | null = null;
  for (const limit of LIMITS) {
    const counted = within(failures, now, limit.ms)
      .map((time) => time.getTime())
      .sort((a, b) => a - b);
    if (counted.length < limit.max) continue;
    reached.push(limit.window);
    const free = counted[counted.length - limit.max] + limit.ms;
    if (retryAt === null || free > retryAt.getTime()) retryAt = new Date(free);
  }
  return { blocked: reached.length > 0, reached, retryAt };
}

/** The list to store after a wrong code, and the limits it has just reached for the first time. */
export function recordCodeFailure(
  failures: readonly Date[],
  now: Date,
): { failures: Date[]; newlyReached: CodeLimitWindow[] } {
  const before = codeLimitState(failures, now).reached;
  const next = [...within(failures, now, 30 * DAY_MS), now]
    .sort((a, b) => a.getTime() - b.getTime())
    .slice(-KEPT);
  return {
    failures: next,
    newlyReached: codeLimitState(next, now).reached.filter((window) => !before.includes(window)),
  };
}
