import { describe, expect, it } from "vitest";
import { profileRef, workerFor } from "./responses";

// §4.4: a rate cannot leave through a shape that has no key for it.

const worker = { userId: "u", displayName: "Ada", archived: false, profileLabel: null, classification: "employee" };
const paid = { ...worker, baseRate: "12.50", rateCurrency: "GBP" };

describe("the Worker shapes", () => {
  it("send a CEO the rate", () => {
    expect(workerFor("ceo").parse(paid)).toEqual(paid);
  });

  it("refuse a rate for anyone else, and in a picker", () => {
    for (const role of ["pm", "worker", ""]) {
      expect(workerFor(role).safeParse(paid).success).toBe(false);
      expect(workerFor(role).parse(worker)).toEqual(worker);
    }
    expect(profileRef.safeParse({ userId: "u", displayName: "A", profileLabel: null, baseRate: "1" }).success).toBe(false);
  });
});
