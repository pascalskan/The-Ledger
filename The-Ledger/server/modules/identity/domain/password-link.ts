import { usesApp } from "./second-factor";
import { DAY_MS, HOUR_MS, after } from "./time";
import type { DoctrineRole, UserStatus } from "./user";

// §3.7, §4.7 and UC2-19: the single-use links.

export const LINK_PURPOSES = ["invitation", "reset", "two_factor"] as const;
export type LinkPurpose = (typeof LINK_PURPOSES)[number];

const LIFETIME_MS: Readonly<Record<LinkPurpose, number>> = {
  invitation: 3 * DAY_MS,
  reset: HOUR_MS,
  two_factor: HOUR_MS,
};

export function linkExpiry(purpose: LinkPurpose, createdAt: Date): Date {
  return after(createdAt, LIFETIME_MS[purpose]);
}

export function isLinkLive(
  token: { readonly usedAt: Date | null; readonly supersededAt: Date | null; readonly expiresAt: Date },
  now: Date,
): boolean {
  return token.usedAt === null && token.supersededAt === null && now.getTime() < token.expiresAt.getTime();
}

/** The kind of link to send for a request, from the user's status now. Null sends nothing. */
export function linkToSend(requested: LinkPurpose, status: UserStatus, role: DoctrineRole): LinkPurpose | null {
  if (status === "deactivated") return null;
  if (requested === "invitation" && status !== "invited") return null;
  if (status === "invited") return "invitation";
  if (requested === "two_factor") return usesApp(role) ? "two_factor" : null;
  return "reset";
}
