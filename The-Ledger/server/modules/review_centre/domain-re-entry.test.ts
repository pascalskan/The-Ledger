import { describe, expect, it } from "vitest";
import { takesNew } from "./domain/intake";
import { canReenter, type ReentryFacts } from "./domain/re-entry";

// `canReenter` (§4.16) with no store.

const report = { submissionId: "a", type: "report", status: "rejected", isDirect: false } as const;
const cost = { ...report, type: "expense" } as const;
const facts: ReentryFacts = {
  mayEnter: true,
  authorLeft: true,
  corrected: false,
  jobStatus: "active",
  lineage: null,
};
const open = { live: false, latestRejected: "a", latest: null };

describe("canReenter", () => {
  it("holds of a departed person's rejected cost or report, and of no timesheet", () => {
    expect(canReenter(cost, facts)).toBe(true);
    expect(canReenter(report, { ...facts, lineage: open })).toBe(true);
    expect(canReenter({ ...cost, type: "timesheet" }, facts)).toBe(false);
  });

  it.each(["pending_review", "approved", "withdrawn"] as const)("does not hold of a %s row", (status) => {
    expect(canReenter({ ...cost, status }, facts)).toBe(false);
  });

  it.each<[string, Partial<ReentryFacts>]>([
    ["by one who may not enter it", { mayEnter: false }],
    ["while its author is here", { authorLeft: false }],
    ["twice", { corrected: true }],
    ["on a draft job", { jobStatus: "draft" }],
  ])("does not hold %s", (_name, change) => {
    expect(canReenter(cost, { ...facts, ...change })).toBe(false);
  });

  it("takes a cost on a finished job, and no report", () => {
    expect(takesNew("expense", "closed")).toBe(true);
    expect(takesNew("report", "closed")).toBe(false);
    expect(takesNew("report", "cancelled")).toBe(false);
  });

  it("asks of a report that none is live and that it is the latest rejected", () => {
    expect(canReenter(report, { ...facts, lineage: { ...open, live: true } })).toBe(false);
    expect(canReenter(report, { ...facts, lineage: { ...open, latestRejected: "b" } })).toBe(false);
  });
});
