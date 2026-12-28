import { describe, expect, it } from "vitest";
import type { IssueStatus } from "./domain/codes";
import { InvalidValueError, RefusedError } from "./domain/errors";
import {
  isIssueStepDone,
  issueStatusAt,
  planIssueChange,
  planIssueClose,
  RESOLVED_ISSUE_OPEN_MS,
  type IssueState,
  type IssueStep,
} from "./domain/issue";

const AT = new Date("2026-03-01T10:00:00.000Z");
const after = (ms: number) => new Date(AT.getTime() + ms);
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
const NOW = after(1000);

const issue = (status: IssueStatus, over: Partial<IssueState> = {}): IssueState => ({
  status,
  acknowledgedAt: null,
  inProgressAt: null,
  resolvedAt: null,
  closedAt: null,
  ...over,
});

// Each history an issue can have.
const HISTORIES = {
  open: issue("open"),
  acknowledged: issue("acknowledged", { acknowledgedAt: AT }),
  inProgress: issue("in_progress", { acknowledgedAt: AT, inProgressAt: AT }),
  resolved: issue("resolved", { acknowledgedAt: AT, resolvedAt: AT }),
  resolvedAfterProgress: issue("resolved", { acknowledgedAt: AT, inProgressAt: AT, resolvedAt: AT }),
  closedFromResolved: issue("closed", { acknowledgedAt: AT, resolvedAt: AT, closedAt: AT }),
  closedFromOpen: issue("closed", { closedAt: AT }),
};

const attempt = (run: () => unknown): unknown => {
  try {
    return run();
  } catch (error) {
    if (error instanceof RefusedError) return error.code;
    if (error instanceof InvalidValueError) return `${error.field}:${error.rule}`;
    throw error;
  }
};

const step = (state: IssueState, action: Exclude<IssueStep, "close">, now = NOW) =>
  isIssueStepDone(state, action, now) ? "already" : attempt(() => planIssueChange(state, action));

const BAD = "INVALID_TRANSITION";

describe("acknowledge, start and resolve", () => {
  it.each([
    ["open", "acknowledged", BAD, BAD],
    ["acknowledged", "already", "in_progress", "resolved"],
    ["inProgress", "already", "already", "resolved"],
    ["resolved", "already", BAD, "already"],
    ["resolvedAfterProgress", "already", "already", "already"],
    ["closedFromResolved", "already", BAD, "already"],
    ["closedFromOpen", BAD, BAD, BAD],
  ] as const)("on %s: %s, %s, %s", (history, acknowledge, start, resolve) => {
    const state = HISTORIES[history];
    expect([step(state, "acknowledge"), step(state, "start"), step(state, "resolve")]).toEqual([
      acknowledge,
      start,
      resolve,
    ]);
  });
});

describe("close", () => {
  const close = (state: IssueState, role: "ceo" | "pm", reason?: unknown, now = NOW) => {
    if (isIssueStepDone(state, "close", now)) return "already";
    return attempt(() => planIssueClose(state, role, reason, now)?.value ?? "closed");
  };
  const REASON = "Raised twice by mistake";

  it("closes a resolved issue for either reviewer, with no reason", () => {
    for (const role of ["ceo", "pm"] as const) {
      expect(close(HISTORIES.resolved, role)).toBe("closed");
      expect(close(HISTORIES.resolved, role, null)).toBe("closed");
      expect(close(HISTORIES.resolved, role, " ")).toBe("closed");
      expect(close(HISTORIES.resolved, role, REASON)).toBe("reason:not_allowed");
    }
  });

  it.each(["open", "acknowledged"] as const)("closes from %s for the CEO only, with a reason", (from) => {
    expect(close(HISTORIES[from], "ceo", REASON)).toBe(REASON);
    expect(close(HISTORIES[from], "ceo")).toBe("REASON_REQUIRED");
    for (const blank of [null, "", "   ", "\n"]) expect(close(HISTORIES[from], "ceo", blank)).toBe("REASON_REQUIRED");
    expect(close(HISTORIES[from], "ceo", "too short")).toBe("reason:too_short");
    // The role is checked before the reason.
    expect(close(HISTORIES[from], "pm", REASON)).toBe("FORBIDDEN");
    expect(close(HISTORIES[from], "pm")).toBe("FORBIDDEN");
  });

  it("is impossible from in_progress, for anyone", () => {
    expect(close(HISTORIES.inProgress, "ceo", REASON)).toBe(BAD);
    expect(close(HISTORIES.inProgress, "pm")).toBe(BAD);
  });

  it("answers a closed issue", () => {
    expect(close(HISTORIES.closedFromResolved, "pm")).toBe("already");
    expect(close(HISTORIES.closedFromOpen, "pm")).toBe("already");
  });
});

describe("the closure derived after 7 days", () => {
  it("is never written, even by a caller who did not ask whether close is done", () => {
    expect(() => planIssueClose(HISTORIES.resolved, "ceo", null, after(SEVEN_DAYS + 1))).toThrow("INVALID_TRANSITION");
    expect(planIssueClose(HISTORIES.resolved, "ceo", null, after(SEVEN_DAYS))).toBeNull();
    expect(RESOLVED_ISSUE_OPEN_MS).toBe(SEVEN_DAYS);
  });

  it("is for a resolved issue more than 7 days old", () => {
    expect(issueStatusAt(HISTORIES.resolved, after(SEVEN_DAYS))).toBe("resolved");
    expect(issueStatusAt(HISTORIES.resolved, after(SEVEN_DAYS + 1))).toBe("closed");
    for (const history of ["open", "acknowledged", "inProgress"] as const) {
      expect(issueStatusAt(HISTORIES[history], after(10 * SEVEN_DAYS))).toBe(HISTORIES[history].status);
    }
  });

  it("makes close answer with the issue, and leaves the stamps to answer the rest", () => {
    const later = after(SEVEN_DAYS + 1);
    expect(isIssueStepDone(HISTORIES.resolved, "close", after(SEVEN_DAYS))).toBe(false);
    expect(isIssueStepDone(HISTORIES.resolved, "close", later)).toBe(true);
    expect(step(HISTORIES.resolved, "resolve", later)).toBe("already");
    expect(step(HISTORIES.resolved, "start", later)).toBe(BAD);
  });
});
