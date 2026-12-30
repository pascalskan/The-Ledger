import { describe, expect, it } from "vitest";
import { isOnlyCeoForCorrection } from "./domain/approval-policy";

// Phase 5 spec §4.3: the one case in which a CEO decides a correction of their own entry.

const ME = "a";
const OTHER_CEO = "b";
const WORKER = "w";
const ceo = { userId: ME, role: "ceo" };
const direct = { submitterId: ME, workOf: null, isDirect: true };
const reentry = { submitterId: ME, workOf: WORKER, isDirect: false };

describe("the only CEO and a correction of their own entry", () => {
  it("holds for a direct cost and a re-entry of another's work when no other CEO may decide", () => {
    expect(isOnlyCeoForCorrection(ceo, direct, [ME])).toBe(true);
    expect(isOnlyCeoForCorrection(ceo, reentry, [ME])).toBe(true);
    // Whose work it is does not count as another CEO.
    expect(isOnlyCeoForCorrection(ceo, { ...reentry, workOf: OTHER_CEO }, [ME, OTHER_CEO])).toBe(true);
  });

  it("does not hold while another CEO is active", () => {
    expect(isOnlyCeoForCorrection(ceo, direct, [ME, OTHER_CEO])).toBe(false);
    expect(isOnlyCeoForCorrection(ceo, reentry, [ME, OTHER_CEO])).toBe(false);
  });

  it("does not hold for the CEO's own work, another's submission or a manager", () => {
    expect(isOnlyCeoForCorrection(ceo, { submitterId: ME, workOf: ME, isDirect: false }, [ME])).toBe(false);
    expect(isOnlyCeoForCorrection(ceo, { submitterId: ME, workOf: null, isDirect: false }, [ME])).toBe(false);
    expect(isOnlyCeoForCorrection(ceo, { ...direct, submitterId: WORKER }, [ME])).toBe(false);
    expect(isOnlyCeoForCorrection({ userId: ME, role: "pm" }, direct, [ME])).toBe(false);
  });
});
