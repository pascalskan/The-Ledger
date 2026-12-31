import type { Provider } from "./providers";
import { queuePatch, type QueuePatch } from "./row-change";
import type { Decision, RowFacts } from "./state-machine";

// What an answer, a claim or a passed lease writes beyond the queue's columns (row-change.ts): the flags,
// the retry time and the provider.

export interface SendColumns extends QueuePatch {
  readonly needsCheck?: boolean;
  /** `this`: `check_attempt_id` becomes the attempt that answered late. */
  readonly checkAttempt?: "cleared" | "this";
  /** `next_attempt_at` is set after the company's retry interval. */
  readonly retryLater?: true;
  readonly provider?: Provider;
}

/** The row as a decision leaves it, to judge it again. */
export const applied = (row: RowFacts, decision: Decision): RowFacts =>
  decision.kind === "change"
    ? {
        ...row,
        status: decision.change.status,
        failureCode: decision.change.failureCode,
        attemptCount: decision.change.attemptCount,
        needsCheck: decision.change.needsCheck,
        excluded: decision.change.excluded,
      }
    : row;

/** Several decisions about one row, each judged on what the one before left, as one write. */
export function columnsOf(
  row: Parameters<typeof queuePatch>[0] & { readonly needsCheck: boolean; readonly provider: Provider },
  decisions: readonly Decision[],
  to: { readonly default: Provider | null; readonly attempt?: Provider },
): SendColumns {
  const changes = decisions.flatMap((decision) => (decision.kind === "change" ? [decision.change] : []));
  const last = changes.at(-1);
  if (last === undefined) return {};
  const nextAttempt = changes.map((change) => change.nextAttempt).filter((next) => next !== "kept").at(-1);
  const checkAttempt = changes.map((change) => change.checkAttempt).filter((check) => check !== "kept").at(-1);
  const goes = changes.map((change) => change.provider).filter((provider) => provider !== "kept").at(-1);
  const provider = goes === "default" ? to.default : goes === "attempt" ? to.attempt : undefined;
  return {
    ...queuePatch(row, changes),
    ...(last.needsCheck === row.needsCheck ? {} : { needsCheck: last.needsCheck }),
    ...(checkAttempt === undefined ? {} : { checkAttempt }),
    ...(nextAttempt === "after_retry" ? { retryLater: true as const } : {}),
    ...(provider == null || provider === row.provider ? {} : { provider }),
  };
}
