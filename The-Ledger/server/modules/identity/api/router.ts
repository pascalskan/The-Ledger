import { Router, type Request, type RequestHandler } from "express";
import { clearRefreshCookie, ForbiddenError, type ModuleDeps } from "../../../platform";
import { changeRole, deactivateUser, getReactivationCheck, reactivateUser } from "../application/account-changes";
import { userIdOf, type IdentityDependencies } from "../application/context";
import { fieldsOf, notJson } from "../application/inputs";
import { resetUserTwoFactor } from "../application/reset-two-factor";
import { revokeOwnSessions, revokeUserSessions } from "../application/sessions";
import {
  confirmReplacement,
  getOwnTwoFactor,
  regenerateRecoveryCodes,
  startReplacement,
} from "../application/two-factor";
import { createUser, getOwnContext, getUser, listUsers, resendInvitation } from "../application/users";
import type { DoctrineRole } from "../application/refusals";
import { handle } from "./errors";
import { userBody } from "./responses";
import { confirmReplacementBody } from "./schemas";

// The signed-in routes under `/api/v1/auth` (§6.1). Each refuses the wrong role before it looks
// at its path or body (§6.3); the use case confirms the actor again under its locks.

const hasBody = (req: Request): boolean =>
  req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;

export function createAuthRouter(deps: ModuleDeps, identity: IdentityDependencies): Router {
  const allow =
    (...roles: readonly DoctrineRole[]): RequestHandler =>
    (req, _res, next) => {
      const { actor } = deps.contextOf(req);
      next(actor.kind === "user" && roles.includes(actor.role) ? undefined : new ForbiddenError());
    };
  const anyone = allow("ceo", "pm", "worker");
  const usesApp = allow("ceo", "pm");
  const ceoOnly = allow("ceo");

  const router = Router();
  // Express would answer these two by itself.
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));

  router.get(
    "/me",
    anyone,
    handle(async (req, res) => {
      res.json({ data: await getOwnContext(identity, deps.contextOf(req)) });
    }),
  );
  router.get(
    "/me/two-factor",
    anyone,
    handle(async (req, res) => {
      res.json({ data: await getOwnTwoFactor(identity, deps.contextOf(req)) });
    }),
  );
  router.post(
    "/me/two-factor/replace",
    usesApp,
    handle(async (req, res) => {
      const context = deps.contextOf(req);
      const { secret, otpauthUri } = await startReplacement(identity, req, context, deps.sessionIdOf(req), req.body);
      res.json({ data: { secret, otpauthUri } });
    }),
  );
  router.post(
    "/me/two-factor/replace/confirm",
    usesApp,
    handle(async (req, res) => {
      const input = fieldsOf(confirmReplacementBody, req.body);
      const { recoveryCodes } = await confirmReplacement(identity, deps.contextOf(req), deps.sessionIdOf(req), input);
      res.json({ data: { recoveryCodes } });
    }),
  );
  router.post(
    "/me/two-factor/recovery-codes",
    usesApp,
    handle(async (req, res) => {
      const { recoveryCodes } = await regenerateRecoveryCodes(identity, req, deps.contextOf(req), req.body);
      res.json({ data: { recoveryCodes } });
    }),
  );
  router.post(
    "/sessions/revoke-all",
    anyone,
    handle(async (req, res) => {
      await revokeOwnSessions(identity, deps.contextOf(req));
      clearRefreshCookie(res);
      res.status(204).end();
    }),
  );

  router.get(
    "/users",
    ceoOnly,
    handle(async (req, res) => {
      const page = await listUsers(identity, deps.contextOf(req), req.query);
      res.json({ data: page.data.map(userBody), pagination: page.pagination });
    }),
  );
  router.post(
    "/users",
    ceoOnly,
    handle(async (req, res) => {
      const user = await createUser(identity, req, deps.contextOf(req), req.body);
      res.status(201).json({ data: userBody(user) });
    }),
  );
  router.get(
    "/users/:userId",
    ceoOnly,
    handle(async (req, res) => {
      const user = await getUser(identity, deps.contextOf(req), req.params.userId);
      const addressHistory = user.addressHistory.map(({ previousEmail, newEmail, changedBy, changedAt }) => ({
        previousEmail,
        newEmail,
        changedBy,
        changedAt,
      }));
      res.json({ data: { ...userBody(user), addressHistory } });
    }),
  );
  router.post(
    "/users/:userId/role",
    ceoOnly,
    handle(async (req, res) => {
      const { user } = await changeRole(identity, req, deps.contextOf(req), req.params.userId, req.body);
      res.json({ data: userBody(user) });
    }),
  );
  router.post(
    "/users/:userId/deactivate",
    ceoOnly,
    handle(async (req, res) => {
      // A body that was sent but is not JSON would otherwise read as none at all.
      if (req.body === undefined && hasBody(req)) throw notJson();
      const { user } = await deactivateUser(identity, req, deps.contextOf(req), req.params.userId, req.body);
      res.json({ data: userBody(user) });
    }),
  );
  router.get(
    "/users/:userId/reactivation",
    ceoOnly,
    handle(async (req, res) => {
      res.json({ data: await getReactivationCheck(identity, deps.contextOf(req), req.params.userId) });
    }),
  );
  router.post(
    "/users/:userId/reactivate",
    ceoOnly,
    handle(async (req, res) => {
      const user = await reactivateUser(identity, req, deps.contextOf(req), req.params.userId, req.body);
      res.json({ data: userBody(user) });
    }),
  );
  router.post(
    "/users/:userId/two-factor/reset",
    ceoOnly,
    handle(async (req, res) => {
      await resetUserTwoFactor(identity, req, deps.contextOf(req), userIdOf(req.params.userId), req.body);
      res.status(204).end();
    }),
  );
  router.post(
    "/users/:userId/sessions/revoke",
    ceoOnly,
    handle(async (req, res) => {
      await revokeUserSessions(identity, deps.contextOf(req), userIdOf(req.params.userId));
      res.status(204).end();
    }),
  );
  router.post(
    "/users/:userId/invitation",
    ceoOnly,
    handle(async (req, res) => {
      await resendInvitation(identity, deps.contextOf(req), req.params.userId);
      res.status(202).end();
    }),
  );
  return router;
}
