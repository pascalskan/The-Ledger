import { Router, type Request, type RequestHandler, type Response } from "express";
import {
  clearPortalRefreshCookie,
  readPortalRefreshCookie,
  setPortalRefreshCookie,
  type ModuleDeps,
  type PublicRoute,
} from "../../../platform";
import type { AuthDependencies } from "../application/auth-context";
import { requestPasswordReset, setPasswordByLink } from "../application/password-links";
import { RefusedError } from "../application/refusals";
import { refreshSession, signOut, type SessionAnswer } from "../application/sessions";
import { signIn } from "../application/sign-in";
import { handle } from "./errors";
import { noBody, noQuery } from "./guards";

// The routes a client uses with no access token (§6.1). `req.body` is passed straight on and kept by
// no handler. A query, or a body a route does not take, is refused before the handler's work; where a
// body is taken, its schema refuses the unknown fields.

/** The refresh token goes into the cookie and never into the body. */
function sendSession(res: Response, { accessToken, refresh }: SessionAnswer): void {
  setPortalRefreshCookie(res, refresh.token.reveal(), refresh.expiresAt);
  res.json({ data: { accessToken } });
}

export function portalPublicRoutes(dependenciesFor: (deps: ModuleDeps) => AuthDependencies): PublicRoute[] {
  const post = (
    path: string,
    origin: "required" | "same_if_sent",
    work: (deps: AuthDependencies, req: Request, res: Response) => Promise<void>,
    ...guards: RequestHandler[]
  ): PublicRoute => ({
    surface: "portal",
    method: "POST",
    path,
    origin,
    handler: (given) => {
      const deps = dependenciesFor(given);
      return Router().use(noQuery, ...guards, handle((req, res) => work(deps, req, res)));
    },
  });

  return [
    post("/auth/login", "required", async (deps, req, res) => {
      sendSession(res, await signIn(deps, req, req.body));
    }),
    post("/auth/refresh", "required", async (deps, req, res) => {
      try {
        sendSession(res, await refreshSession(deps, req, readPortalRefreshCookie(req)));
      } catch (error) {
        // A refused cookie is of no more use. Not for a second tab's `REFRESH_SUPERSEDED`: the clear
        // could arrive after the first tab's new cookie and take it away.
        if (error instanceof RefusedError && error.code !== "REFRESH_SUPERSEDED") clearPortalRefreshCookie(res);
        throw error;
      }
    }, noBody),
    post("/auth/refresh/logout", "required", async (deps, req, res) => {
      await signOut(deps, req, readPortalRefreshCookie(req));
      clearPortalRefreshCookie(res);
      res.status(204).end();
    }, noBody),
    post("/auth/password-reset", "same_if_sent", async (deps, req, res) => {
      await requestPasswordReset(deps, req, req.body);
      res.status(202).end();
    }),
    post("/auth/password", "same_if_sent", async (deps, req, res) => {
      await setPasswordByLink(deps, req, req.body);
      res.status(204).end();
    }),
  ];
}
