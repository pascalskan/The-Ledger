// The words the accounting tables hold (Phase 6 specification §3.2, §4.3): the one list of each, which the
// schema's checks and the state machine both follow.

export const SYNC_STATUSES = ["pending", "syncing", "synced", "failed", "needs_attention", "not_needed"] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

export const HELD_STATES = ["nothing", "present", "removed"] as const;
export type HeldState = (typeof HELD_STATES)[number];

export const CONFIRMED_HOW = ["provider", "by_hand"] as const;
export type ConfirmedHow = (typeof CONFIRMED_HOW)[number];

export const OPERATIONS = ["create", "update", "void"] as const;
export type Operation = (typeof OPERATIONS)[number];

export const OUTCOMES = ["accepted", "refused", "not_reached", "unknown", "not_made"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/**
 * What an answer arriving after the outcome can say: there was a call, so never `not_made`. A late
 * `unknown` says nothing and is not stored.
 */
export const LATE_OUTCOMES = ["accepted", "refused", "not_reached"] as const;
export type LateOutcome = (typeof LATE_OUTCOMES)[number];

/** A person's four answers to "what do the other books hold now" (§4.6). */
export const ANSWERS = ["attempt", "unchanged", "current", "nothing"] as const;
export type Answer = (typeof ANSWERS)[number];

/** `another`: the person named a different attempt. */
export const SETTLED_AS = [...ANSWERS, "another"] as const;
export type SettledAs = (typeof SETTLED_AS)[number];

export const SYNC_MODES = ["manual", "automatic"] as const;
export type SyncMode = (typeof SYNC_MODES)[number];

export const RETRY_MINUTES = [15, 30, 60, 240, 1440] as const;
export type RetryMinutes = (typeof RETRY_MINUTES)[number];

export const REQUEST_SCOPES = ["all", "records"] as const;
export type RequestScope = (typeof REQUEST_SCOPES)[number];

export const REQUEST_ENDINGS = ["done", "lapsed", "withdrawn", "provider_off"] as const;
export type RequestEnding = (typeof REQUEST_ENDINGS)[number];

/** The codes of this module; any other `failure_code` is a provider's own (§3.2). */
export const FAILURE_CODES = {
  maxRetries: "max_retries",
  cannotCorrect: "cannot_correct",
  outcomeUnknown: "outcome_unknown",
  lateAnswer: "late_answer",
  beforeSendFrom: "before_send_from",
} as const;

/** After this many `refused` or `not_reached` sends of one value a person is needed. */
export const MAX_ATTEMPTS = 5;
