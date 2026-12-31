import { uploadWait } from "./domain/upload";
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

describe("what one person may upload", () => {
  const now = new Date("2031-03-10T12:00:00Z");
  const GIB = 1024 ** 3;
  const rows = (count: number, hoursAgo: number, sizeBytes = 1) =>
    Array.from({ length: count }, () => ({ createdAt: new Date(now.getTime() - hoursAgo * 3_600_000), sizeBytes }));

  it("is 300 files and 2 GiB a day, 600 files and 4 GiB a week, and says how long to wait", () => {
    expect(uploadWait(rows(299, 1), 1, now)).toBeNull();
    expect(uploadWait(rows(300, 1), 1, now)).toBe(23 * 3600);
    expect(uploadWait(rows(1, 1, 2 * GIB - 5), 5, now)).toBeNull();
    expect(uploadWait(rows(1, 1, 2 * GIB - 5), 6, now)).toBe(23 * 3600);
    // Older than a day: only the week counts them.
    expect(uploadWait(rows(599, 48), 1, now)).toBeNull();
    expect(uploadWait(rows(600, 48), 1, now)).toBe(5 * 24 * 3600);
    expect(uploadWait(rows(2, 48, 2 * GIB), 1, now)).toBe(5 * 24 * 3600);
    expect(uploadWait(rows(300, 24), 1, now)).toBeNull();
    expect(uploadWait(rows(600, 7 * 24), 1, now)).toBeNull();
    // Never under a minute.
    expect(uploadWait(rows(300, 24 - 1 / 3600), 1, now)).toBe(60);
  });
});
