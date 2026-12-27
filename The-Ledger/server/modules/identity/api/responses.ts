import type { Response } from "express";
import { setRefreshCookie } from "../../../platform";
import type { SessionAnswer } from "../application/sessions";
import type { UserView } from "../application/users";

// The shapes of §6.2, field by field: nothing reaches a body by being on an object.

/** The refresh token goes into the cookie and never into the body. */
export function sendSession(res: Response, answer: SessionAnswer, extra: { recoveryCodes?: readonly string[] } = {}): void {
  const { accessToken, expiresIn, user, refresh } = answer;
  setRefreshCookie(res, refresh.token.reveal(), refresh.expiresAt);
  const { userId, companyId, role, displayName } = user;
  res.json({ data: { accessToken, expiresIn, user: { userId, companyId, role, displayName }, ...extra } });
}

export const userBody = (user: UserView) => ({
  userId: user.userId,
  displayName: user.displayName,
  email: user.email,
  role: user.role,
  status: user.status,
  createdAt: user.createdAt,
  activatedAt: user.activatedAt,
  deactivatedAt: user.deactivatedAt,
  twoFactorEnabled: user.twoFactorEnabled,
  canReactivate: user.canReactivate,
});
