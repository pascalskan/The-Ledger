import type { SubmissionFlag } from "./codes";

// Advice on one waiting submission (§6.3): how soon to look, why, and what to look at. It decides
// nothing, enters no token and holds no amount.

export const PRIORITY_BANDS = ["high", "medium", "low"] as const;
export type PriorityBand = (typeof PRIORITY_BANDS)[number];

const HIGH_FLAGS = ["receipt_missing", "overlap", "hours_differ", "uncorrected_ceo_expense"] as const;

export const PRIORITY_REASONS = ["requires_ceo", ...HIGH_FLAGS, "waiting_over_5_days", "waiting_over_2_days"] as const;
export type PriorityReason = (typeof PRIORITY_REASONS)[number];

export const PRIORITY_CHECKS = ["receipt", "hours", "related_expenses", "photos"] as const;
export type PriorityCheck = (typeof PRIORITY_CHECKS)[number];

const CHECKS: readonly { readonly check: PriorityCheck; readonly flags: readonly SubmissionFlag[] }[] = [
  { check: "receipt", flags: ["receipt_missing"] },
  { check: "hours", flags: ["overlap", "hours_differ"] },
  { check: "related_expenses", flags: ["same_day_expenses", "uncorrected_ceo_expense"] },
  { check: "photos", flags: ["files_missing"] },
];

export interface Priority {
  readonly band: PriorityBand;
  readonly reasons: readonly PriorityReason[];
  readonly checks: readonly PriorityCheck[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** `now` is the database's clock. A day is 24 hours, and "more than" leaves the exact time out. */
export function priorityOf(row: {
  readonly requiresCeo: boolean;
  readonly flags: ReadonlySet<SubmissionFlag>;
  readonly submittedAt: Date;
  readonly now: Date;
}): Priority {
  const waited = row.now.getTime() - row.submittedAt.getTime();
  const reasons: PriorityReason[] = [];
  if (row.requiresCeo) reasons.push("requires_ceo");
  reasons.push(...HIGH_FLAGS.filter((flag) => row.flags.has(flag)));
  if (waited > 5 * DAY_MS) reasons.push("waiting_over_5_days");
  const high = reasons.length > 0;
  if (waited <= 5 * DAY_MS && waited > 2 * DAY_MS) reasons.push("waiting_over_2_days");
  return {
    band: high ? "high" : waited > 2 * DAY_MS ? "medium" : "low",
    reasons,
    checks: CHECKS.filter(({ flags }) => flags.some((flag) => row.flags.has(flag))).map(({ check }) => check),
  };
}
