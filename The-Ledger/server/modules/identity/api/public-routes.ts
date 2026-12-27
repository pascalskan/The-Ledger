import type { Request, Response } from "express";
import { clearRefreshCookie, readRefreshCookie, type ModuleDeps, type PublicRoute } from "../../../platform";
import type { IdentityDependencies } from "../application/context";
import { fieldsOf } from "../application/inputs";
import { requestPasswordReset, setPasswordByLink } from "../application/links";
import { resendSignInCode, submitSecondFactor } from "../application/second-factor";
import { refreshSession, signOut } from "../application/sessions";
import { signIn } from "../application/sign-in";
import { confirmTwoFactorSetup, startTwoFactorSetup } from "../application/two-factor";
import { RefusedError } from "../application/refusals";
import { handle } from "./errors";
import { sendSession } from "./responses";
import { resendBody, secondFactorBody } from "./schemas";

// The routes a person uses before being signed in (§6.1). `req.body` is passed straight on and
// kept by no handler.

export function identityPublicRoutes(dependenciesFor: (deps: ModuleDeps) => IdentityDependencies): PublicRoute[] {
  const post = (
    path: string,
    origin: "required" | "same_if_sent",
    work: (deps: IdentityDependencies, req: Request, res: Response) => Promise<void>,
  ): PublicRoute => ({
    surface: "api",
    method: "POST",
    path,
    origin,
    handler: (given) => {
      const deps = dependenciesFor(given);
      return handle((req, res) => work(deps, req, res));
    },
  });

  return [
    post("/auth/login", "required", async (deps, req, res) => {
      const answer = await signIn(deps, req, req.body);
      res.json({
        data: "challenge" in answer ? { next: answer.next, challenge: answer.challenge.reveal() } : { next: answer.next },
      });
    }),
    post("/auth/login/code", "required", async (deps, req, res) => {
      sendSession(res, await submitSecondFactor(deps, req, fieldsOf(secondFactorBody, req.body)));
    }),
    post("/auth/login/code/resend", "required", async (deps, req, res) => {
      const { next, challenge } = await resendSignInCode(deps, req, fieldsOf(resendBody, req.body));
      res.json({ data: { next, challenge: challenge.reveal() } });
    }),
    post("/auth/two-factor/setup", "required", async (deps, req, res) => {
      const { secret, otpauthUri } = await startTwoFactorSetup(deps, req, req.body);
      res.json({ data: { secret, otpauthUri } });
    }),
    post("/auth/two-factor/setup/confirm", "required", async (deps, req, res) => {
      const { recoveryCodes, ...session } = await confirmTwoFactorSetup(deps, req, req.body);
      sendSession(res, session, { recoveryCodes });
    }),
    post("/auth/refresh", "required", async (deps, req, res) => {
      try {
        sendSession(res, await refreshSession(deps, req, readRefreshCookie(req)));
      } catch (error) {
        // Ended: the cookie is of no more use. Every other refusal leaves it.
        if (error instanceof RefusedError && error.code === "UNAUTHENTICATED") clearRefreshCookie(res);
        throw error;
      }
    }),
    post("/auth/refresh/logout", "required", async (deps, req, res) => {
      await signOut(deps, req, readRefreshCookie(req));
      clearRefreshCookie(res);
      res.status(204).end();
    }),
    post("/auth/password-reset", "same_if_sent", async (deps, req, res) => {
      await requestPasswordReset(deps, req, req.body);
      res.status(202).json({ data: { message: "If the address has an account, a link will be sent." } });
    }),
    post("/auth/password-reset/confirm", "same_if_sent", async (deps, req, res) => {
      const answer = await setPasswordByLink(deps, req, req.body);
      if (answer.next === null) res.status(204).end();
      else res.json({ data: { next: answer.next, setupToken: answer.setupToken.reveal() } });
    }),
  ];
}
