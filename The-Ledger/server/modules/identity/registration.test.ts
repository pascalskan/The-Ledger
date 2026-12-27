import { describe, expect, it } from "vitest";
import { createIdentityModule } from "./index";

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
