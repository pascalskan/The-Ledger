import type { Logger } from "../../../platform";
import type { LimitWindow } from "../domain/record-limit";

// The `WARN` line of a refusal at a rolling-window limit (§4.6, §4.13): at most one a minute for
// each account in each process. The times are held in memory, for at most 1,000 accounts.

const EVERY_MS = 60_000;
export const LIMIT_LOG_ACCOUNTS = 1000;

export type LimitLog = (userId: string, windows: readonly LimitWindow[]) => void;

export function createLimitLog(logger: Logger, line: string, clock: () => number = Date.now): LimitLog {
  /** In the order last logged, the oldest first. */
  const logged = new Map<string, number>();
  return (userId, windows) => {
    const now = clock();
    const last = logged.get(userId);
    if (last !== undefined && now - last < EVERY_MS) return;
    logged.delete(userId);
    logged.set(userId, now);
    if (logged.size > LIMIT_LOG_ACCOUNTS) logged.delete(logged.keys().next().value!);
    logger.warn({ userId, windows }, line);
  };
}
