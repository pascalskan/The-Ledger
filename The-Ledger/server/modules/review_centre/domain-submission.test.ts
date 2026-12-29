import { describe, expect, it } from "vitest";
import type { SubmissionStatus } from "./domain/codes";
import { RefusedError } from "./domain/errors";
import {
  assertJobTakesDecision,
  assertOpenedForApproval,
  planSubmissionChange,
  type SubmissionAction,
  type SubmissionState,
} from "./domain/submission";

const outcome = (action: SubmissionAction, state: SubmissionState): string => {
  try {
    const change = planSubmissionChange(action, state);
    return change.kind === "already" ? "already" : change.to;
  } catch (error) {
    if (error instanceof RefusedError) return error.code;
    throw error;
  }
};

const AT = new Date("2026-03-01T10:00:00Z");

// Every action on every status, unopened and opened.
const TABLE: readonly [SubmissionAction, SubmissionStatus, string, string][] = [
  ["open", "pending_review", "pending_review", "already"],
  ["open", "approved", "already", "already"],
  ["open", "rejected", "already", "already"],
  ["open", "withdrawn", "already", "already"],
  ["approve", "pending_review", "approved", "approved"],
  ["approve", "approved", "already", "already"],
  ["approve", "rejected", "ALREADY_DECIDED", "ALREADY_DECIDED"],
  ["approve", "withdrawn", "ALREADY_DECIDED", "ALREADY_DECIDED"],
  ["reject", "pending_review", "rejected", "rejected"],
  ["reject", "approved", "ALREADY_DECIDED", "ALREADY_DECIDED"],
  ["reject", "rejected", "already", "already"],
  ["reject", "withdrawn", "ALREADY_DECIDED", "ALREADY_DECIDED"],
  ["withdraw", "pending_review", "withdrawn", "REVIEW_STARTED"],
  ["withdraw", "approved", "ALREADY_DECIDED", "ALREADY_DECIDED"],
  ["withdraw", "rejected", "ALREADY_DECIDED", "ALREADY_DECIDED"],
  ["withdraw", "withdrawn", "already", "already"],
];

describe("the submission state machine", () => {
  it.each(TABLE)("%s on %s: %s unopened, %s opened", (action, status, unopened, opened) => {
    expect(outcome(action, { status, openedAt: null })).toBe(unopened);
    expect(outcome(action, { status, openedAt: AT })).toBe(opened);
  });
});

describe("approving needs an open first", () => {
  it("refuses an unopened row, except a late acceptance", () => {
    expect(() => assertOpenedForApproval(null, null)).toThrowError("OPEN_REQUIRED");
    expect(() => assertOpenedForApproval(AT, null)).not.toThrow();
    expect(() => assertOpenedForApproval(null, "a-held-shift")).not.toThrow();
  });
});

describe("a finished job", () => {
  it("takes a decision only on a cost that arrived late", () => {
    for (const status of ["closed", "cancelled"]) {
      expect(() => assertJobTakesDecision(status, false)).toThrowError("JOB_NOT_OPEN");
      expect(() => assertJobTakesDecision(status, true)).not.toThrow();
    }
    expect(() => assertJobTakesDecision("active", false)).not.toThrow();
  });
});
