import type { Request, Response } from "express";

// PA2-04 and PA6a-04, Phase 0 §4.11.4: the refresh cookies' only reader, writer and clearer. There
// are exactly two, one for each surface. Their names, their attributes and the duplicate rule are
// here, so a module cannot vary them.

interface Surface {
  readonly name: string;
  readonly attributes: string;
}

const surface = (name: string, path: string): Surface =>
  Object.freeze({ name, attributes: `Path=${path}; HttpOnly; Secure; SameSite=Strict` });

const STAFF = surface("ledger_refresh", "/api/v1/auth/refresh");
const PORTAL = surface("ledger_portal_refresh", "/portal/v1/auth/refresh");

/** What a token is made of: nothing that could add an attribute or a header. */
const TOKEN = /^[A-Za-z0-9._~-]+$/;

/** The cookie's value. A request carrying more than one cookie of the name carries none. */
function read({ name }: Surface, req: Request): string | undefined {
  const found: string[] = [];
  for (const pair of (req.headers.cookie ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at >= 0 && pair.slice(0, at).trim() === name) found.push(pair.slice(at + 1).trim());
  }
  return found.length === 1 && TOKEN.test(found[0]!) ? found[0] : undefined;
}

/**
 * `Max-Age` runs to the token's expiry, from `now` (a module's clock, if it has its own), and is
 * never under 1: by now the rotation has committed, so a session with under a second left, or an app
 * clock ahead of the database's, must not turn the answer into a failure.
 */
function set({ name, attributes }: Surface, res: Response, token: string, expiresAt: Date, now: Date): void {
  if (!TOKEN.test(token)) throw new Error("The refresh token has characters a cookie cannot carry");
  const left = expiresAt.getTime() - now.getTime();
  if (!Number.isFinite(left)) throw new Error("The refresh token's expiry is not a date");
  const seconds = Math.max(1, Math.floor(left / 1000));
  res.append("Set-Cookie", `${name}=${token}; Max-Age=${seconds}; ${attributes}`);
}

function clear({ name, attributes }: Surface, res: Response): void {
  res.append("Set-Cookie", `${name}=; Max-Age=0; ${attributes}`);
}

/** Staff (`/api/v1`). */
export const readRefreshCookie = (req: Request): string | undefined => read(STAFF, req);
export const setRefreshCookie = (res: Response, token: string, expiresAt: Date, now: Date = new Date()): void =>
  set(STAFF, res, token, expiresAt, now);
export const clearRefreshCookie = (res: Response): void => clear(STAFF, res);

/** The client portal (`/portal/v1`). */
export const readPortalRefreshCookie = (req: Request): string | undefined => read(PORTAL, req);
export const setPortalRefreshCookie = (res: Response, token: string, expiresAt: Date, now: Date = new Date()): void =>
  set(PORTAL, res, token, expiresAt, now);
export const clearPortalRefreshCookie = (res: Response): void => clear(PORTAL, res);
