import { describe, expect, it } from "vitest";
import { ceoReentryBounds, ceoReentryPort, createIdentityModule } from "./index";

describe("the identity registration (§7.1, §8)", () => {
  const registration = createIdentityModule();
  const names = (types: typeof registration.auditEntryTypes) => (types ?? []).map((entry) => entry.type).sort();

  it("registers exactly the specification's audit entry types", () => {
    expect(registration.name).toBe("identity");
    expect(names(registration.auditEntryTypes)).toEqual(
      [
        "user_created", "user_reactivated", "two_factor_enabled", "two_factor_replaced", "two_factor_reset",
        "recovery_codes_regenerated", "recovery_code_used", "two_factor_locked", "user_invitation_requested",
        "user_address_corrected", "password_set", "password_reset_completed", "user_role_changed", "user_deactivated",
        "session_started", "session_revoked", "session_token_reused", "tenant_sessions_revoked", "sign_in_block_cleared",
      ].sort(),
    );
  });

  it("registers exactly the eight events, none needing a job", () => {
    expect(names(registration.producesEvents)).toEqual(
      [
        "UserCreated", "UserRoleChanged", "UserDeactivated", "UserReactivated", "TwoFactorChanged", "SessionStarted",
        "SessionRevoked", "PasswordLinkRequested",
      ].sort(),
    );
    const all = [...(registration.auditEntryTypes ?? []), ...(registration.producesEvents ?? [])];
    expect(all.every((entry) => entry.jobRequired === false)).toBe(true);
  });
});

describe("identity.ceoReentry's option (Phase 5 §4.15)", () => {
  const provided = (options?: Parameters<typeof createIdentityModule>[0]) =>
    createIdentityModule(options).providesPorts!.map((port) => port.token.name);

  it("is off unless asked for, and the port is for a CEO alone", () => {
    expect(provided()).toEqual(["platform.userAuthority"]);
    expect(provided({ provideCeoReentry: true })).toEqual(["platform.userAuthority", "identity.ceoReentry"]);
    // With `uses` the platform hands the binding a `deps` of its own: the lookup of the router's
    // dependencies misses, and building new ones calls `ports.find` on closed ports, which throws.
    expect(createIdentityModule({ provideCeoReentry: true }).providesPorts!.map((port) => port.uses)).toEqual([undefined, undefined]);
    expect(ceoReentryPort).toMatchObject({ humanOnly: true, roles: ["ceo"] });
  });

  it("bounds the two values as Identity's own routes do, each optional", () => {
    const { currentPassword, code } = ceoReentryBounds;
    expect([currentPassword.safeParse(undefined).success, code.safeParse(undefined).success]).toEqual([true, true]);
    expect([currentPassword.safeParse("x".repeat(256)).success, code.safeParse("1".repeat(32)).success]).toEqual([true, true]);
    for (const bad of [currentPassword.safeParse(""), currentPassword.safeParse("x".repeat(257)), code.safeParse("1".repeat(33))]) {
      expect(bad.success).toBe(false);
    }
  });
});
