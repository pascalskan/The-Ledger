import {
  InvalidValueError,
  LastActiveCeoError,
  NotACeoError,
  NotArchivedError,
  NotInvitedError,
  OperatorOnlyError,
  UserDeactivatedError,
} from "./errors";

// The User aggregate's role and status rules (§4.2, §4.3, §4.14).

export const DOCTRINE_ROLES = ["ceo", "pm", "worker"] as const;
export type DoctrineRole = (typeof DOCTRINE_ROLES)[number];

export const USER_STATUSES = ["invited", "active", "deactivated"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export function parseRole(raw: unknown): DoctrineRole {
  const role = DOCTRINE_ROLES.find((candidate) => candidate === raw);
  if (role === undefined) throw new InvalidValueError("role", "format", "Choose a role.");
  return role;
}

export interface UserState {
  readonly status: UserStatus;
  readonly role: DoctrineRole;
  /** Set when the first password was set, and never again. */
  readonly activatedAt: Date | null;
  /** False once the address has been released. */
  readonly addressHeld: boolean;
}

export function isActiveCeo(user: Pick<UserState, "status" | "role">): boolean {
  return user.status === "active" && user.role === "ceo";
}

/** `otherActiveCeos` is counted after the locks of §4.3, the target excluded. */
function assertAnotherCeoRemains(user: UserState, otherActiveCeos: number): void {
  if (isActiveCeo(user) && otherActiveCeos < 1) throw new LastActiveCeoError();
}

export function planRoleChange(
  user: UserState,
  role: DoctrineRole,
  otherActiveCeos: number,
): { readonly changed: boolean } {
  if (user.role === role) return { changed: false };
  if (user.status === "deactivated") throw new UserDeactivatedError();
  assertAnotherCeoRemains(user, otherActiveCeos);
  return { changed: true };
}

export type ArchivePlan =
  | { readonly changed: false }
  /** The address is released only for an invitation that was never accepted. */
  | { readonly changed: true; readonly releaseAddress: boolean };

export function planArchive(user: UserState, otherActiveCeos: number): ArchivePlan {
  if (user.status === "deactivated") return { changed: false };
  assertAnotherCeoRemains(user, otherActiveCeos);
  return { changed: true, releaseAddress: user.activatedAt === null };
}

/**
 * The operator's `--replace` (§4.3, UC2-22): the one archive the last-CEO rule does not stop,
 * because a new CEO is created in the same transaction. No route uses it.
 */
export function planReplacement(target: UserState): { readonly releaseAddress: boolean } {
  assertUnarchivedCeo(target);
  return { releaseAddress: target.activatedAt === null };
}

export type DeactivatedKind = "archived" | "cancelled_invitation" | "ended";

export function deactivatedKind(user: UserState): DeactivatedKind | null {
  if (user.status !== "deactivated") return null;
  if (user.activatedAt === null) return "cancelled_invitation";
  return user.addressHeld ? "archived" : "ended";
}

export function canReactivate(user: UserState): boolean {
  return deactivatedKind(user) === "archived";
}

/** Reactivation gives `invited` (OQ2-48). */
export function statusAfterReactivation(user: UserState): UserStatus {
  if (!canReactivate(user)) throw new NotArchivedError();
  return "invited";
}

/** Setting a password by link. `activatedAt` is kept if the account was used before. */
export function afterPasswordSet(
  user: Pick<UserState, "status" | "activatedAt">,
  now: Date,
): { readonly status: "active"; readonly activatedAt: Date } {
  if (user.status === "deactivated") throw new UserDeactivatedError();
  return { status: "active", activatedAt: user.activatedAt ?? now };
}

export function assertAwaitingInvitation(user: Pick<UserState, "status">): void {
  if (user.status !== "invited") throw new NotInvitedError();
}

export function assertNotDeactivated(user: Pick<UserState, "status">): void {
  if (user.status === "deactivated") throw new UserDeactivatedError();
}

/** A CEO resets a project manager or a worker, never a CEO, themselves included (UC2-34). */
export function assertCeoMayResetTwoFactor(target: Pick<UserState, "status" | "role">): void {
  if (target.role === "ceo") throw new OperatorOnlyError();
  assertNotDeactivated(target);
}

/** For `create-recovery-ceo --replace` and the operator's two-factor reset (UC2-22, UC2-35). */
export function assertUnarchivedCeo(target: Pick<UserState, "status" | "role">): void {
  if (target.role !== "ceo") throw new NotACeoError();
  assertNotDeactivated(target);
}
