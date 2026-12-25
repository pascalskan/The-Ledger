import { describe, expect, it } from "vitest";
import * as surface from "./index";

// Phase 1 spec §4.5: what other modules get. The administrator functions of admin.ts are not here.

describe("the tenant module's public surface", () => {
  it("is exactly this", () => {
    expect(Object.keys(surface).sort()).toEqual([
      "assertTenantActive",
      "getPlan",
      "getTenantConfiguration",
      "getTenantContext",
      "tenantModule",
      "updateTenantConfiguration",
    ]);
  });
});
