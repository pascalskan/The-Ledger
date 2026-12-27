import { describe, expect, it } from "vitest";
import { acceptedClose, billableSeconds, heldFlags, heldValue, lateView, planHeldDecision, spansOverlap } from "./domain/held-hours";
import { parseUserId } from "./domain/ids";
import { Rate } from "./domain/rate";
import { RefusalError, type RefusalCode } from "./domain/refusals";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [worker, ceo, otherCeo, pm] = [1, 2, 3, 4].map((n) => parseUserId("userId", uuid(n)));
const at = (time: string) => new Date(`2026-03-02T${time}Z`);
const n = (value: number) => BigInt(value);

const refused = (code: RefusalCode, work: () => unknown) => {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(RefusalError);
    expect((error as RefusalError).code).toBe(code);
    return;
  }
  throw new Error(`Not refused: ${code}`);
};

describe("deciding held hours (§4.14)", () => {
  const held = { status: "held" as const, decidedBy: null, workerId: worker! };

  it("is the CEO's alone", () => {
    for (const role of ["pm", "worker", null] as const) {
      refused("FORBIDDEN", () => planHeldDecision(role, pm!, "accepted", held));
    }
    expect(planHeldDecision("ceo", ceo!, "declined", held)).toEqual({ changed: true });
  });

  it("repeats for the same person, then refuses as decided, before own pay", () => {
    const accepted = { status: "accepted" as const, decidedBy: ceo!, workerId: worker! };
    expect(planHeldDecision("ceo", ceo!, "accepted", accepted)).toEqual({ changed: false });
    refused("ALREADY_DECIDED", () => planHeldDecision("ceo", ceo!, "declined", accepted));
    refused("ALREADY_DECIDED", () => planHeldDecision("ceo", otherCeo!, "accepted", accepted));
    refused("ALREADY_DECIDED", () => planHeldDecision("ceo", worker!, "declined", accepted));
    refused("OWN_PAY", () => planHeldDecision("ceo", worker!, "accepted", held));
    refused("OWN_PAY", () => planHeldDecision("ceo", worker!, "declined", held));
  });

  it("writes a hand entry as closed by its typist, the worker's own record as not", () => {
    expect(acceptedClose({ workerId: worker!, recordedBy: worker!, entryReason: null })).toEqual({
      pmClosed: false, pmClosedBy: null, pmCloseReason: null,
    });
    expect(acceptedClose({ workerId: worker!, recordedBy: pm!, entryReason: "lost phone" })).toEqual({
      pmClosed: true, pmClosedBy: pm, pmCloseReason: "lost phone",
    });
  });

  it("shows a worker the mark, and the reason of a declined record only", () => {
    expect(lateView(null)).toEqual({ late: null, lateDecisionReason: null });
    for (const status of ["held", "accepted"] as const) {
      expect(lateView({ status, decisionReason: "r" })).toEqual({ late: status, lateDecisionReason: null });
    }
    expect(lateView({ status: "declined", decisionReason: "r" })).toEqual({ late: "declined", lateDecisionReason: "r" });
  });
});

describe("the CEO's flags and overlaps (§6.3)", () => {
  const facts = {
    startedAt: at("08:00"), endedAt: at("16:00"), assignedAt: at("08:00"), removedAt: null, completedAt: null,
  };
  const none = { startsBeforeAssignment: false, endsAfterRemoval: false, endsAfterCompletion: false };

  it("is true exactly past each boundary", () => {
    expect(heldFlags(facts)).toEqual(none);
    expect(heldFlags({ ...facts, removedAt: at("16:00"), completedAt: at("16:00") })).toEqual(none);
    expect(heldFlags({ ...facts, assignedAt: at("08:00:00.001") })).toEqual({ ...none, startsBeforeAssignment: true });
    expect(heldFlags({ ...facts, removedAt: at("15:59:59.999") })).toEqual({ ...none, endsAfterRemoval: true });
    expect(heldFlags({ ...facts, completedAt: at("15:59:59.999") })).toEqual({ ...none, endsAfterCompletion: true });
  });

  it("overlaps when each starts before the other ends; touching does not; an open shift runs on", () => {
    const span = (from: string, to: string | null) => ({ startedAt: at(from), endedAt: to === null ? null : at(to) });
    const base = span("08:00", "12:00");
    const cases: [string, string | null, boolean][] = [
      ["08:00", "12:00", true], ["07:00", "08:00", false], ["12:00", "13:00", false], ["07:00", "08:00:00.001", true],
      ["11:59:59.999", "13:00", true], ["09:00", "10:00", true], ["07:00", "13:00", true],
      ["07:00", null, true], ["11:59", null, true], ["12:00", null, false],
    ];
    for (const [from, to, expected] of cases) {
      expect(spansOverlap(base, span(from, to)), `${from} ${to}`).toBe(expected);
      expect(spansOverlap(span(from, to), base), `${from} ${to} reversed`).toBe(expected);
    }
    expect(spansOverlap(span("08:00", "08:00"), span("08:00", "08:00"))).toBe(true);
  });
});

describe("billable time and value", () => {
  const second = 1_000_000;

  it("rounds the duration up to a whole second, then takes the break", () => {
    expect(billableSeconds(n(0), n(3600 * second), 0)).toBe(n(3600));
    expect(billableSeconds(n(0), n(3600 * second + 1), 0)).toBe(n(3601));
    expect(billableSeconds(n(0), n(3600 * second - 1), 0)).toBe(n(3600));
    expect(billableSeconds(n(0), n(3600 * second + 500_000), 30)).toBe(n(1801));
    expect(() => billableSeconds(n(5), n(5), 0)).toThrow(/ends after/);
    expect(() => billableSeconds(n(0), n(1800 * second), 30)).toThrow(/shorter/);
  });

  it("rounds once, half away from zero, in exact arithmetic (G3-172)", () => {
    expect(heldValue(new Rate("3600"), n(1801))).toBe("1801.00");
    expect(heldValue(new Rate("10.01"), n(1800))).toBe("5.01");
    expect(heldValue(new Rate("0.01"), n(1800))).toBe("0.01");
    expect(heldValue(new Rate("0.01"), n(1799))).toBe("0.00");
    expect(heldValue(new Rate("12.50"), n(3600))).toBe("12.50");
    // Beyond what a double holds exactly.
    expect(heldValue(new Rate("99999999.99"), n(360_000_000))).toBe("9999999999000.00");
  });
});
