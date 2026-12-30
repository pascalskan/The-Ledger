import { describe, expect, it } from "vitest";
import { mayNameForUsage } from "./domain/access-policy";
import { assignmentStanding, drawnFrom, type UsagePlace } from "./domain/usage";

const target = { jobId: "job", siteId: "site", workerId: "worker" };
const place = (locationId: string, over: Partial<UsagePlace>): UsagePlace => ({
  locationId, type: "depot", siteId: null, holderWorkerId: null, isDefault: false, ...over,
});
const places = [
  place("depot", { isDefault: true }),
  place("van", { type: "vehicle", holderWorkerId: "worker" }),
  place("store", { type: "site", siteId: "site" }),
];
const from = (stocked: readonly string[], archived = false) =>
  drawnFrom(places, target, () => archived, (id) => stocked.includes(id))?.locationId ?? null;

describe("where a line is drawn from (§4.5)", () => {
  it("takes the site's store with stock, then the worker's van with stock, then the depot whatever it holds", () => {
    expect(from(["store", "van", "depot"])).toBe("store");
    expect(from(["van"])).toBe("van");
    expect(from([])).toBe("depot");
    expect(from(["store", "van"], true)).toBe("van");
  });

  it("is nowhere only without a default depot", () => {
    expect(drawnFrom(places.slice(1), target, () => false, () => false)).toBeNull();
  });
});

describe("how equipment stood to a shift (§4.6)", () => {
  const row = (over: object) => ({ jobId: null, workerId: null, siteId: null, endedAt: null, ...over });
  const ended = new Date();

  it.each([
    ["this job", [row({ jobId: "job" })], "here"],
    ["this worker, since ended", [row({ workerId: "worker", endedAt: ended })], "here"],
    ["the job's site", [row({ siteId: "site" })], "here"],
    ["another now, after this job", [row({ jobId: "job", endedAt: ended }), row({ jobId: "other" })], "here"],
    ["another open now", [row({ jobId: "other" })], "elsewhere"],
    ["another, since ended", [row({ workerId: "other", endedAt: ended })], "none"],
    ["nothing", [], "none"],
  ])("%s", (_name, rows, standing) => {
    expect(assignmentStanding(rows, target)).toBe(standing);
  });

  it("does not take a job without a site for every site", () => {
    expect(assignmentStanding([row({ jobId: "other" })], { ...target, siteId: null })).toBe("elsewhere");
  });
});

describe("a store named by hand (D-45)", () => {
  const pm = { userId: "pm", role: "pm" as const };
  const store = (sitePmId: string | null) => ({ type: "site" as const, sitePmId });

  it("closes another manager's and an unmanaged store to a PM, the job's own site excepted, and none to the CEO", () => {
    expect(mayNameForUsage(pm, store("other"), false)).toBe(false);
    expect(mayNameForUsage(pm, store(null), false)).toBe(false);
    expect(mayNameForUsage(pm, store("other"), true)).toBe(true);
    expect(mayNameForUsage(pm, store("pm"), false)).toBe(true);
    expect(mayNameForUsage({ userId: "c", role: "ceo" }, store("other"), false)).toBe(true);
  });
});
