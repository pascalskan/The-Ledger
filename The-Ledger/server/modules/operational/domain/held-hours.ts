import type { ActorRole } from "./access-policy";
import type { UserId } from "./ids";
import type { Rate } from "./rate";
import { RefusalError } from "./refusals";

// Hours held for a closed or cancelled job (§4.14, D-27), and what the CEO's read adds (§6.3).

export type HeldStatus = "held" | "accepted" | "declined";
export type HeldDecision = Exclude<HeldStatus, "held">;

/**
 * Accept or decline, in the order of §4.14: the same decision by the same person again answers as it
 * is; any other decision on a decided record is `ALREADY_DECIDED`, before anything else about the
 * record; then own pay. Hours the CEO typed for another are theirs to decide.
 */
export function planHeldDecision(
  role: ActorRole | null,
  actorId: UserId,
  decision: HeldDecision,
  record: { readonly status: HeldStatus; readonly decidedBy: UserId | null; readonly workerId: UserId },
): { readonly changed: boolean } {
  if (role !== "ceo") throw new RefusalError("FORBIDDEN");
  if (record.status === decision && record.decidedBy === actorId) return { changed: false };
  if (record.status !== "held") throw new RefusalError("ALREADY_DECIDED");
  if (record.workerId === actorId) throw new RefusalError("OWN_PAY");
  return { changed: true };
}

/** The shift an acceptance writes says who typed the hours: a hand entry is a closed-by-someone one. */
export function acceptedClose(record: {
  readonly workerId: UserId;
  readonly recordedBy: UserId;
  readonly entryReason: string | null;
}): { readonly pmClosed: boolean; readonly pmClosedBy: UserId | null; readonly pmCloseReason: string | null } {
  return record.recordedBy === record.workerId
    ? { pmClosed: false, pmClosedBy: null, pmCloseReason: null }
    : { pmClosed: true, pmClosedBy: record.recordedBy, pmCloseReason: record.entryReason };
}

/**
 * What a worker's list shows of a record that was held (§6.3); `late` is null for a shift that never
 * was. The CEO's reason goes with a declined one only.
 */
export function lateView(
  held: { readonly status: HeldStatus; readonly decisionReason: string | null } | null,
): { readonly late: HeldStatus | null; readonly lateDecisionReason: string | null } {
  if (held === null) return { late: null, lateDecisionReason: null };
  return { late: held.status, lateDecisionReason: held.status === "declined" ? held.decisionReason : null };
}

export interface HeldFlags {
  readonly startsBeforeAssignment: boolean;
  readonly endsAfterRemoval: boolean;
  readonly endsAfterCompletion: boolean;
}

export function heldFlags(facts: {
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly assignedAt: Date;
  readonly removedAt: Date | null;
  readonly completedAt: Date | null;
}): HeldFlags {
  return {
    startsBeforeAssignment: facts.startedAt < facts.assignedAt,
    endsAfterRemoval: facts.removedAt !== null && facts.endedAt > facts.removedAt,
    endsAfterCompletion: facts.completedAt !== null && facts.endedAt > facts.completedAt,
  };
}

/** `endedAt` null: an open shift, which counts from its start on. */
export interface Span {
  readonly startedAt: Date;
  readonly endedAt: Date | null;
}

/**
 * Whether two records of one person share time (§6.3): each starts before the other ends, or both
 * are identical. Records that only touch do not.
 */
export function spansOverlap(a: Span, b: Span): boolean {
  if (a.startedAt.getTime() === b.startedAt.getTime() && a.endedAt?.getTime() === b.endedAt?.getTime()) return true;
  return (b.endedAt === null || a.startedAt < b.endedAt) && (a.endedAt === null || b.startedAt < a.endedAt);
}

const ZERO = BigInt(0);
const SECOND_MICROS = BigInt(1_000_000);
const HOUR_SECONDS = BigInt(3600);

/**
 * The duration rounded up to a whole second, less the break (Phase 4 §3.3). Times in microseconds
 * since 1970, so that no part of a second is lost on the way.
 */
export function billableSeconds(startedAtMicros: bigint, endedAtMicros: bigint, breakMinutes: number): bigint {
  const duration = endedAtMicros - startedAtMicros;
  if (duration <= ZERO) throw new Error("A shift ends after it starts");
  const seconds = (duration + SECOND_MICROS - BigInt(1)) / SECOND_MICROS - BigInt(breakMinutes) * BigInt(60);
  if (seconds <= ZERO) throw new Error("A break is shorter than its shift");
  return seconds;
}

/** `rate × seconds / 3600`, rounded once to the penny, half away from zero. Whole pence throughout. */
export function heldValue(rate: Rate, seconds: bigint): string {
  if (seconds < ZERO) throw new Error("Billable time is never negative");
  const pence = BigInt(rate.value.replace(".", ""));
  // Nothing is negative, so away from zero is up.
  const value = (pence * seconds * BigInt(2) + HOUR_SECONDS) / (HOUR_SECONDS * BigInt(2));
  const text = value.toString().padStart(3, "0");
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}
