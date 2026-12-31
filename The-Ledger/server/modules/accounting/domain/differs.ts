import type { HeldState } from "./values";

// "Differs" and what follows from it (Phase 6 specification §4.3).

/** The four things that are sent: a correction of anything else sends nothing. */
export interface SentValue {
  readonly voided: boolean;
  readonly amount: string;
  readonly entryDate: string;
  readonly category: string;
}

/** What the other books are recorded as holding, of what is compared. */
export interface Held {
  readonly state: HeldState;
  readonly amount: string | null;
  readonly entryDate: string | null;
  readonly category: string | null;
}

/** Decimal text without the zeros that say nothing. Money never goes through a number. */
function plain(amount: string): string {
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(amount);
  if (!parts) throw new Error("An amount is not decimal text");
  const whole = parts[1]!.replace(/^0+(?=\d)/, "");
  const fraction = (parts[2] ?? "").replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}

const sameAmount = (a: string, b: string): boolean => plain(a) === plain(b);

export const sameSentValue = (a: SentValue, b: SentValue): boolean =>
  a.voided === b.voided &&
  sameAmount(a.amount, b.amount) &&
  a.entryDate === b.entryDate &&
  a.category === b.category;

export function differs(current: SentValue, held: Held): boolean {
  if (current.voided) return held.state === "present";
  if (held.state !== "present" || held.amount === null) return true;
  return (
    !sameAmount(current.amount, held.amount) ||
    current.entryDate !== held.entryDate ||
    current.category !== held.category
  );
}

/** `sync_correction_required` and `*_post_sync`: worked out, never stored. */
export const correctionRequired = (current: SentValue, held: Held): boolean =>
  held.state !== "nothing" && differs(current, held);

/**
 * What the unit that stored a new sent value, or set what is held, does about `correction_required_for`:
 * `report` writes `accounting_sync_correction_required`, `close` clears the column.
 */
export function correctionNotice(
  current: SentValue,
  held: Held,
  correctionId: string | null,
  requiredFor: string | null,
): "report" | "close" | "none" {
  if (correctionRequired(current, held)) {
    return correctionId !== null && correctionId !== requiredFor ? "report" : "none";
  }
  return requiredFor !== null && !differs(current, held) ? "close" : "none";
}
