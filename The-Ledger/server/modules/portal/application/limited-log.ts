import type { Logger } from "../../../platform";

// Identity's `limited-log.ts`, which it does not export: a line at most once a minute in a process,
// with the number held back since.

const EVERY_MS = 60_000;

export function createLimitedLog(logger: Logger, clock: () => number = Date.now) {
  const written = new Map<string, { at: number; suppressed: number }>();
  return (line: string): void => {
    const now = clock();
    const last = written.get(line);
    if (last !== undefined && now - last.at < EVERY_MS) {
      last.suppressed += 1;
      return;
    }
    written.set(line, { at: now, suppressed: 0 });
    logger.warn({ suppressed: last?.suppressed ?? 0 }, line);
  };
}
