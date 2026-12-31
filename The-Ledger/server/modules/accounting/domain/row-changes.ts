import type { Provider } from "./providers";
import type { Decision, RowFacts } from "./state-machine";
import type { SyncStatus } from "./values";

// What the state machine's decisions mean for a row's columns, said once: every writer of a row asks here.

/** A row as it stands, as much of it as tells which columns a change touches. */
export interface ChangedRow {
  readonly status: SyncStatus;
  readonly provider: Provider;
  readonly attemptCount: number;
  readonly failureCode: string | null;
  readonly needsCheck: boolean;
  readonly sendRequestId: string | null;
  readonly nextAttempt: boolean;
}

/** Only what differs from the row. */
export interface RowColumns {
  readonly status?: SyncStatus;
  readonly attemptCount?: number;
  readonly failureCode?: string | null;
  readonly needsCheck?: boolean;
  /** `this`: `check_attempt_id` becomes the attempt that answered late. */
  readonly checkAttempt?: "cleared" | "this";
  readonly clearRequest?: true;
  readonly queuedNow?: true;
  readonly clearNextAttempt?: true;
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
  row: ChangedRow,
  decisions: readonly Decision[],
  to: { readonly default: Provider | null; readonly attempt?: Provider },
): RowColumns {
  const changes = decisions.flatMap((decision) => (decision.kind === "change" ? [decision.change] : []));
  const last = changes.at(-1);
  if (last === undefined) return {};
  const nextAttempt = changes.map((change) => change.nextAttempt).filter((next) => next !== "kept").at(-1);
  const checkAttempt = changes.map((change) => change.checkAttempt).filter((check) => check !== "kept").at(-1);
  const goes = changes.map((change) => change.provider).filter((provider) => provider !== "kept").at(-1);
  const provider = goes === "default" ? to.default : goes === "attempt" ? to.attempt : undefined;
  return {
    ...(last.status === row.status ? {} : { status: last.status }),
    ...(last.attemptCount === row.attemptCount ? {} : { attemptCount: last.attemptCount }),
    ...(last.failureCode === row.failureCode ? {} : { failureCode: last.failureCode }),
    ...(last.needsCheck === row.needsCheck ? {} : { needsCheck: last.needsCheck }),
    ...(checkAttempt === undefined ? {} : { checkAttempt }),
    ...(row.sendRequestId !== null && changes.some((change) => change.request === "cleared")
      ? { clearRequest: true as const }
      : {}),
    ...(changes.some((change) => change.queuedAt === "now") ? { queuedNow: true as const } : {}),
    ...(nextAttempt === "cleared" && row.nextAttempt ? { clearNextAttempt: true as const } : {}),
    ...(nextAttempt === "after_retry" ? { retryLater: true as const } : {}),
    ...(provider == null || provider === row.provider ? {} : { provider }),
  };
}
