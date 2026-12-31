import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ForbiddenError, ValidationError, type ModuleDeps } from "../../../platform";
import type { AccountCommands } from "../application/account-commands";
import type { AccountReads } from "../application/account-reads";
import { may, type Act } from "../application/context";
import { handle } from "./errors";
import { accountBody, accountDetailBody } from "./responses";

// `/api/v1/client-portal` (§6.2). The wrong role is refused before the path, query or body is
// looked at; the use case confirms the actor again under its locks.

/** A route that takes no query refuses one. It runs after the role check. */
export const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};

/** A route that takes no body refuses one, one that is not JSON included. */
const noBody: RequestHandler = (req: Request, _res, next) => {
  const sent = req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;
  const empty = req.body === undefined ? !sent : z.strictObject({}).safeParse(req.body).success;
  next(empty ? undefined : new ValidationError(undefined, { body: ["This request takes no body."] }));
};

export function createStaffRouter(deps: ModuleDeps, reads: AccountReads, commands: AccountCommands): Router {
  const allow =
    (act: Act): RequestHandler =>
    (req, _res, next) => {
      const { actor } = deps.contextOf(req);
      next(actor.kind === "user" && may(actor.role, act) ? undefined : new ForbiddenError());
    };
  const manage = allow("manageAccounts");

  const router = Router();
  // Express would answer these two by itself.
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));

  router.get(
    "/accounts",
    manage,
    handle(async (req, res) => {
      const page = await reads.list(deps.contextOf(req), req.query);
      res.json({ data: page.data.map(accountBody), pagination: page.pagination });
    }),
  );
  router.post(
    "/accounts",
    manage,
    noQuery,
    handle(async (req, res) => {
      const account = await commands.provision(deps.contextOf(req), req.body);
      res.status(201).json({ data: accountDetailBody(account) });
    }),
  );
  router.get(
    "/accounts/:accountId",
    manage,
    noQuery,
    handle(async (req, res) => {
      res.json({ data: accountDetailBody(await reads.get(deps.contextOf(req), req.params.accountId)) });
    }),
  );
  router.patch(
    "/accounts/:accountId",
    manage,
    noQuery,
    handle(async (req, res) => {
      const account = await commands.change(deps.contextOf(req), req.params.accountId, req.body);
      res.json({ data: accountDetailBody(account) });
    }),
  );
  router.put(
    "/accounts/:accountId/sites",
    manage,
    noQuery,
    handle(async (req, res) => {
      const account = await commands.setSites(deps.contextOf(req), req.params.accountId, req.body);
      res.json({ data: accountDetailBody(account) });
    }),
  );
  router.post(
    "/accounts/:accountId/deactivate",
    manage,
    noQuery,
    noBody,
    handle(async (req, res) => {
      const account = await commands.deactivate(deps.contextOf(req), req.params.accountId);
      res.json({ data: accountDetailBody(account) });
    }),
  );
  router.post(
    "/accounts/:accountId/reactivate",
    manage,
    noQuery,
    handle(async (req, res) => {
      const account = await commands.reactivate(deps.contextOf(req), req.params.accountId, req.body);
      res.json({ data: accountDetailBody(account) });
    }),
  );
  for (const [path, command, status] of [
    ["send-link", commands.sendLink, 202],
    ["reset-password", commands.resetPassword, 202],
    ["end-sessions", commands.endSessions, 204],
  ] as const) {
    router.post(
      `/accounts/:accountId/${path}`,
      manage,
      noQuery,
      noBody,
      handle(async (req, res) => {
        await command(deps.contextOf(req), req.params.accountId);
        res.status(status).end();
      }),
    );
  }
  return router;
}
