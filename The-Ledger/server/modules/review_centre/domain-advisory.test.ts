import { describe, expect, it } from "vitest";
import { priorityOf } from "./domain/advisory";
import type { SubmissionFlag } from "./domain/codes";

const now = new Date("2026-03-20T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const of = (waited: number, flags: readonly SubmissionFlag[] = [], requiresCeo = false) =>
  priorityOf({ requiresCeo, flags: new Set(flags), submittedAt: new Date(now.getTime() - waited), now });

describe("the priority of a waiting submission (§6.3)", () => {
  it.each([
    [0, "low", []],
    [2 * DAY, "low", []],
    [2 * DAY + 1, "medium", ["waiting_over_2_days"]],
    [5 * DAY, "medium", ["waiting_over_2_days"]],
    [5 * DAY + 1, "high", ["waiting_over_5_days"]],
  ])("waiting %d ms is %s", (waited, band, reasons) => {
    expect(of(waited as number)).toEqual({ band, reasons, checks: [] });
  });

  it.each(["receipt_missing", "overlap", "hours_differ", "uncorrected_ceo_expense"] as const)(
    "%s is high at once",
    (flag) => expect([of(0, [flag]).band, of(0, [flag]).reasons]).toEqual(["high", [flag]]),
  );

  it("one that requires the CEO is high, and still says how long it has waited", () => {
    expect(of(3 * DAY, [], true)).toMatchObject({ band: "high", reasons: ["requires_ceo", "waiting_over_2_days"] });
  });

  it("same-day costs and missing files are something to look at and do not raise it", () => {
    expect(of(0, ["same_day_expenses", "files_missing"])).toEqual({
      band: "low",
      reasons: [],
      checks: ["related_expenses", "photos"],
    });
  });

  it("names each thing to look at once, and nothing for the other flags", () => {
    expect(of(0, ["overlap", "hours_differ", "receipt_missing", "manual_entry", "offline"]).checks).toEqual([
      "receipt",
      "hours",
    ]);
  });
});
