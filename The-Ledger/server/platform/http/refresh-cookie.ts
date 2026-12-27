import type { Request, Response } from "express";

// PA2-04, Phase 0 §4.11.4: the refresh cookie's only reader, writer and clearer. Its name, its
// attributes and the duplicate rule are here, so a module cannot vary them.

const NAME = "ledger_refresh";
const ATTRIBUTES = "Path=/api/v1/auth/refresh; HttpOnly; Secure; SameSite=Strict";
/** What a token is made of: nothing that could add an attribute or a header. */
const TOKEN = /^[A-Za-z0-9._~-]+$/;

/** The cookie's value. A request carrying more than one cookie of the name carries none. */
export function readRefreshCookie(req: Request): string | undefined {
  const found: string[] = [];
  for (const pair of (req.headers.cookie ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at >= 0 && pair.slice(0, at).trim() === NAME) found.push(pair.slice(at + 1).trim());
  }
  return found.length === 1 && TOKEN.test(found[0]!) ? found[0] : undefined;
}

/**
 * `Max-Age` runs to the token's expiry, from `now` (a module's clock, if it has its own), and is
 * never under 1: by now the rotation has committed, so a session with under a second left, or an app
 * clock ahead of the database's, must not turn the answer into a failure.
 */
export function setRefreshCookie(res: Response, token: string, expiresAt: Date, now: Date = new Date()): void {
  if (!TOKEN.test(token)) throw new Error("The refresh token has characters a cookie cannot carry");
  const left = expiresAt.getTime() - now.getTime();
  if (!Number.isFinite(left)) throw new Error("The refresh token's expiry is not a date");
  const seconds = Math.max(1, Math.floor(left / 1000));
  res.append("Set-Cookie", `${NAME}=${token}; Max-Age=${seconds}; ${ATTRIBUTES}`);
}

export function clearRefreshCookie(res: Response): void {
  res.append("Set-Cookie", `${NAME}=; Max-Age=0; ${ATTRIBUTES}`);
}
