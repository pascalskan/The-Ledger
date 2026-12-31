import { describe, expect, it } from "vitest";
import { linkToSend, siteChanges } from "./domain/account";
import { contactName } from "./domain/contact-name";
import { may } from "./domain/access-policy";

describe("who manages accounts", () => {
  it("is the CEO alone (UC6a-01 to UC6a-05)", () => {
    expect(["ceo", "pm", "worker", "client", ""].filter((role) => may(role, "manageAccounts"))).toEqual(["ceo"]);
  });
});

describe("which link is sent", () => {
  it("is an invitation while the account is invited, whatever was asked for", () => {
    expect(linkToSend("invitation", "invited")).toBe("invitation");
    expect(linkToSend("reset", "invited")).toBe("invitation");
  });

  it("is a reset for an active account, and never an invitation", () => {
    expect(linkToSend("reset", "active")).toBe("reset");
    expect(linkToSend("invitation", "active")).toBeNull();
  });

  it("is nothing for a deactivated account", () => {
    expect(linkToSend("invitation", "deactivated")).toBeNull();
    expect(linkToSend("reset", "deactivated")).toBeNull();
  });
});

describe("the site list", () => {
  it("adds what is new and removes what is gone, once each", () => {
    expect(siteChanges(["a", "b"], ["b", "c", "c"])).toEqual({ add: ["c"], remove: ["a"] });
    expect(siteChanges(["a"], ["a"])).toEqual({ add: [], remove: [] });
  });
});

describe("a contact name", () => {
  it("is trimmed and at most 100 code points", () => {
    expect(contactName("  Bea ")).toBe("Bea");
    expect(contactName("é".repeat(100))).toHaveLength(100);
    expect(contactName("😀".repeat(100))).toHaveLength(200);
    for (const bad of ["", "   ", "x".repeat(101), "a\nb", "a\u2028b", "\ud800", 7, undefined]) {
      expect(() => contactName(bad), String(bad)).toThrow();
    }
  });
});
