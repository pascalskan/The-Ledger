// The audit entry types and event types this module owns (Phase 2 spec §7.1, §8). The use cases
// name them from here, so a type cannot be written that was not registered.

export const AUDIT_TYPES = {
  userCreated: "user_created",
  userReactivated: "user_reactivated",
  twoFactorEnabled: "two_factor_enabled",
  twoFactorReplaced: "two_factor_replaced",
  twoFactorReset: "two_factor_reset",
  recoveryCodesRegenerated: "recovery_codes_regenerated",
  recoveryCodeUsed: "recovery_code_used",
  twoFactorLocked: "two_factor_locked",
  userInvitationRequested: "user_invitation_requested",
  userAddressCorrected: "user_address_corrected",
  passwordSet: "password_set",
  passwordResetCompleted: "password_reset_completed",
  userRoleChanged: "user_role_changed",
  userDeactivated: "user_deactivated",
  sessionStarted: "session_started",
  sessionRevoked: "session_revoked",
  sessionTokenReused: "session_token_reused",
  tenantSessionsRevoked: "tenant_sessions_revoked",
  signInBlockCleared: "sign_in_block_cleared",
} as const;

export const EVENT_TYPES = {
  userCreated: "UserCreated",
  userRoleChanged: "UserRoleChanged",
  userDeactivated: "UserDeactivated",
  userReactivated: "UserReactivated",
  twoFactorChanged: "TwoFactorChanged",
  sessionStarted: "SessionStarted",
  sessionRevoked: "SessionRevoked",
  passwordLinkRequested: "PasswordLinkRequested",
} as const;
