import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutionContext } from "../../platform/testing/index";
import { assertCeoOfOwnCompany, assertPlatformAdministrator } from "./application/authority";
import { NotAuthorisedError } from "./domain/errors";

// The two authority checks (Phase 1 spec §5.2), with fake contexts. The brand check is stubbed to
// pass, so that each case is refused for exactly one reason. The real brand is proven against the
// script runtime in server/scripts/tenant-provisioning.db.test.ts.

const brand = vi.hoisted(() => ({ isScriptRuntimeContext: vi.fn() }));
vi.mock("../../platform", async (importOriginal) => ({ ...(await importOriginal<object>()), ...brand }));
beforeEach(() => {
  brand.isScriptRuntimeContext.mockReturnValue(true);
});

const fake = (actor: object, causation: object | null = null) =>
  ({ companyId: randomUUID(), actor, causation }) as unknown as ExecutionContext;

const operator = { kind: "system", component: "tenant-cli" };
const ceo = { kind: "user", role: "ceo", userId: randomUUID() };
const cause = { eventId: randomUUID() };

describe("assertPlatformAdministrator", () => {
  it("accepts the script's system context with no causation", () => {
    expect(() => assertPlatformAdministrator(fake(operator))).not.toThrow();
  });

  it.each([
    ["causation alone", fake(operator, cause)],
    ["another actor kind alone", fake({ kind: "user", component: "tenant-cli" })],
    ["another component alone", fake({ kind: "system", component: "platform.tenantStatus" })],
  ])("refuses %s", (_case, ctx) => {
    expect(() => assertPlatformAdministrator(ctx)).toThrow(NotAuthorisedError);
  });

  it("refuses an unbranded context alone", () => {
    brand.isScriptRuntimeContext.mockReturnValue(false);
    expect(() => assertPlatformAdministrator(fake(operator))).toThrow(NotAuthorisedError);
  });
});

describe("assertCeoOfOwnCompany", () => {
  it("accepts a CEO", () => {
    expect(() => assertCeoOfOwnCompany(fake(ceo))).not.toThrow();
  });

  it.each([
    ["another actor kind alone", fake({ kind: "portal_user", role: "ceo" })],
    ["a PM", fake({ kind: "user", role: "pm" })],
    ["a worker", fake({ kind: "user", role: "worker" })],
    ["causation alone", fake(ceo, cause)],
  ])("refuses %s", (_case, ctx) => {
    expect(() => assertCeoOfOwnCompany(ctx)).toThrow(NotAuthorisedError);
  });
});
