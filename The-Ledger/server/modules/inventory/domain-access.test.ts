import { describe, expect, it } from "vitest";
import {
  isLiveWorker,
  isStoreOpenForGoods,
  may,
  mayChangeStore,
  requestsSeenBy,
  rolesFor,
  seesJobContent,
  seesRequestFigures,
  type Act,
  type StoreFacts,
} from "./domain/access-policy";

// §4.3, D-43 to D-46: who may do what.

const ceo = { userId: "c", role: "ceo" } as const;
const pm = { userId: "p", role: "pm" } as const;
const worker = { userId: "w", role: "worker" } as const;

describe("who may (§4.3)", () => {
  const table: readonly (readonly [Act, ceo: boolean, pm: boolean, worker: boolean])[] = [
    ["seeStock", true, true, false],
    ["manageItems", true, true, false],
    ["manageLocations", true, true, false],
    ["moveDefaultDepot", true, false, false],
    ["moveStock", true, true, false],
    ["writeOff", true, false, false],
    ["askForWriteOff", false, true, false],
    ["decideRequests", true, false, false],
    ["withdrawRequests", false, true, false],
    ["seeRequests", true, true, false],
    ["seePriceChanges", true, false, false],
    ["useReportCatalogue", true, true, true],
  ];

  it.each(table)("%s", (act, forCeo, forPm, forWorker) => {
    expect([may("ceo", act), may("pm", act), may("worker", act)]).toEqual([forCeo, forPm, forWorker]);
    expect(may("client", act)).toBe(false);
    expect([...rolesFor(act)].sort()).toEqual(
      [forCeo && "ceo", forPm && "pm", forWorker && "worker"].filter(Boolean).sort(),
    );
  });
});

describe("a PM's stores (D-25, D-45)", () => {
  const stores: readonly (readonly [string, StoreFacts, pm: boolean])[] = [
    ["a depot", { type: "depot", sitePmId: null }, true],
    ["a van", { type: "vehicle", sitePmId: null }, true],
    ["their site's store", { type: "site", sitePmId: "p" }, true],
    ["another PM's site store", { type: "site", sitePmId: "q" }, false],
    ["the store of a site with no PM", { type: "site", sitePmId: null }, false],
  ];

  it.each(stores)("%s", (_name, store, allowed) => {
    expect(mayChangeStore(pm, store)).toBe(allowed);
    expect(isStoreOpenForGoods(pm, store)).toBe(allowed);
    expect(mayChangeStore(ceo, store)).toBe(true);
    expect(isStoreOpenForGoods(ceo, store)).toBe(true);
    expect(mayChangeStore(worker, store)).toBe(false);
    expect(isStoreOpenForGoods(worker, store)).toBe(false);
  });
});

describe("what a PM sees (§4.11)", () => {
  it("hides another PM's job, and shows the CEO everything", () => {
    expect(seesJobContent(pm, "p")).toBe(true);
    expect(seesJobContent(pm, "q")).toBe(false);
    expect(seesJobContent(pm, null)).toBe(false);
    expect(seesJobContent(ceo, null)).toBe(true);
    expect(seesJobContent(worker, "w")).toBe(false);
  });

  it("shows a PM their own requests alone, and the CEO the figures", () => {
    expect(requestsSeenBy(ceo)).toBeNull();
    expect(requestsSeenBy(pm)).toBe("p");
    expect(seesRequestFigures(ceo)).toBe(true);
    expect(seesRequestFigures(pm)).toBe(false);
  });

  it("shows everyone's requests to whoever the policy lets decide them", () => {
    const deciders = rolesFor("decideRequests") as string[];
    deciders.push("pm");
    try {
      expect(requestsSeenBy(pm)).toBeNull();
    } finally {
      deciders.pop();
    }
    expect(requestsSeenBy(pm)).toBe("p");
  });

  it("counts a live worker as an account of that role that is not archived", () => {
    expect(isLiveWorker({ role: "worker", status: "active" })).toBe(true);
    expect(isLiveWorker({ role: "worker", status: "invited" })).toBe(true);
    expect(isLiveWorker({ role: "worker", status: "deactivated" })).toBe(false);
    expect(isLiveWorker({ role: "pm", status: "active" })).toBe(false);
    expect(isLiveWorker(null)).toBe(false);
  });
});
