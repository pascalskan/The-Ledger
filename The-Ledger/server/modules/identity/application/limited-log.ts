import type { Logger } from "../../../platform";

const EVERY_MS = 60_000;

/**
 * §6.4's lines that are written at most once a minute each per process, with the number held back
 * since. `key` tells apart the reasons of one line.
 */
export function createLimitedLog(logger: Logger, clock: () => number = Date.now) {
  const written = new Map<string, { at: number; suppressed: number }>();
  return (line: string, fields: Readonly<Record<string, string>> = {}, key = line): void => {
    const now = clock();
    const last = written.get(key);
    if (last !== undefined && now - last.at < EVERY_MS) {
      last.suppressed += 1;
      return;
    }
    written.set(key, { at: now, suppressed: 0 });
    logger.warn({ ...fields, suppressed: last?.suppressed ?? 0 }, line);
  };
}
