import { textValue } from "./text";

// What staff write for a client to read (§3.2).

export const SUMMARY_MAX = 2000;
export const CREW_TEXT_MAX = 50;
/** What an erased person's entry holds (§3.6): shown as no name. */
export const ERASED = "[erased]";

export const jobSummary = (raw: unknown): string => textValue("summary", raw, SUMMARY_MAX, { lines: true });
export const firstName = (raw: unknown): string => textValue("firstName", raw, CREW_TEXT_MAX);
export const roleLabel = (raw: unknown): string => textValue("roleLabel", raw, CREW_TEXT_MAX);

export const shownText = (stored: string | undefined): string | null =>
  stored === undefined || stored === ERASED ? null : stored;
