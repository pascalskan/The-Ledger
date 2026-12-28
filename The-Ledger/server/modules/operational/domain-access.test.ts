import { describe, expect, it } from "vitest";
import { mayChangeClient, mayChangeSite, mayOpenJobAtSite, scopeForPublicFunction, scopeOf } from "./domain/access-policy";
import type { UserId } from "./domain/ids";

// §4.3 (D-25, D-28): what each role sees and may change.

const me = "11111111-1111-4111-8111-111111111111" as UserId;
const other = "22222222-2222-4222-8222-222222222222" as UserId;
const scope = (role: string) => scopeOf({ role, userId: me, companyId: "c" });

describe("what a person sees", () => {
  it.each([
    ["ceo", "all", "all"],
    ["pm", "all", "all"],
    ["worker", "none", "own"],
    ["admin", "none", "none"],
  ])("%s: clients and sites %s, profiles %s", (role, accounts, profiles) => {
    expect(scope(role)).toMatchObject({ accounts, profiles, userId: me, companyId: "c" });
  });

  it("gives an unknown role no role, so that it may change nothing", () => {
    expect(scope("admin").role).toBeNull();
  });

  it("gives a public function the company's rows and names no person", () => {
    expect(scopeForPublicFunction("c")).toMatchObject({ accounts: "all", profiles: "all", userId: null, role: null });
  });
});

describe("who may change a client", () => {
  const client = (createdBy: UserId, hasCurrentSiteOfActor: boolean) => ({ createdBy, hasCurrentSiteOfActor });

  it.each([
    ["ceo", other, false, true],
    ["pm", me, false, true],
    ["pm", other, true, true],
    ["pm", other, false, false],
    ["worker", me, true, false],
    ["admin", me, true, false],
  ] as const)("%s, created by %s, a current site %s: %s", (role, createdBy, site, expected) => {
    expect(mayChangeClient(scope(role), client(createdBy, site))).toBe(expected);
  });

  it("gives a public function no right", () => {
    expect(mayChangeClient(scopeForPublicFunction("c"), client(me, true))).toBe(false);
  });
});

describe("who may change a site", () => {
  it.each([
    ["ceo", other, "active", true],
    ["pm", me, "active", true],
    ["pm", me, "inactive", true],
    // Refused later as archived, not as forbidden.
    ["pm", me, "archived", true],
    ["pm", other, "active", false],
    ["pm", null, "active", false],
    ["worker", me, "active", false],
  ] as const)("%s, PM %s, %s: %s", (role, assignedPmId, status, expected) => {
    expect(mayChangeSite(scope(role), { assignedPmId, status })).toBe(expected);
  });

  it("gives a public function no right over a site with no PM", () => {
    expect(mayChangeSite(scopeForPublicFunction("c"), { assignedPmId: null, status: "active" })).toBe(false);
  });
});

it("reaches every shift for a CEO, a PM and a public function, and a worker's own", () => {
  expect(["ceo", "pm", "worker", "admin"].map((role) => scope(role).shifts)).toEqual(["all", "all", "own", "none"]);
  expect(scopeForPublicFunction("c").shifts).toBe("all");
});

describe("who may open a job at a site", () => {
  it.each([
    ["ceo", other, false, true],
    ["pm", me, false, true],
    ["pm", other, true, true],
    ["pm", null, false, false],
    ["pm", other, false, false],
    ["worker", me, true, false],
  ] as const)("%s, assigned to %s, an open job of theirs %s: %s", (role, assignedPmId, hasOpenJobOfActor, expected) => {
    expect(mayOpenJobAtSite(scope(role), { assignedPmId, hasOpenJobOfActor })).toBe(expected);
  });
});
