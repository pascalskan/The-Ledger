import { Router, type Request, type RequestHandler, type Response } from "express";
import { ForbiddenError, type ModuleDeps } from "../../../platform";
import type { CommandUseCases } from "../application/commands";
import { may, type Act } from "../application/context";
import { recordSchema, sendList, sendOne, sendPage, sendSchema } from "./responses";
import { noQuery } from "./router";

// The routes of UC6-05 to 09 under `/api/v1/accounting` (§6). The wrong role is refused before the path,
// query or body is looked at.

export function createCommandRouter(deps: ModuleDeps, commands: CommandUseCases): Router {
  const router = Router();
  const allow =
    (act: Act): RequestHandler =>
    (req, _res, next) => {
      const { actor } = deps.contextOf(req);
      next(actor.kind === "user" && may(actor.role, act) ? undefined : new ForbiddenError());
    };
  const handle =
    (work: (req: Request, res: Response) => Promise<void>): RequestHandler =>
    async (req, res, next) => {
      try {
        await work(req, res);
      } catch (error) {
        next(error);
      }
    };

  router.get(
    "/send-requests",
    allow("readAccounting"),
    handle(async (req, res) => sendPage(res, sendSchema, await commands.requests(deps.contextOf(req), req.query))),
  );
  router.post(
    "/send-requests",
    allow("sendRecords"),
    noQuery,
    handle(async (req, res) => sendOne(res, sendSchema, await commands.ask(deps.contextOf(req), req.body))),
  );
  router.post(
    "/send-requests/:requestId/withdraw",
    allow("sendRecords"),
    noQuery,
    handle(async (req, res) =>
      sendOne(res, sendSchema, await commands.withdraw(deps.contextOf(req), req.params.requestId, req.body)),
    ),
  );
  router.post(
    "/records/:recordId/retry",
    allow("sendRecords"),
    noQuery,
    handle(async (req, res) =>
      sendOne(res, recordSchema, await commands.retry(deps.contextOf(req), req.params.recordId, req.body)),
    ),
  );
  router.post(
    "/records/:recordId/held",
    allow("recordHeld"),
    noQuery,
    handle(async (req, res) =>
      sendOne(res, recordSchema, await commands.held(deps.contextOf(req), req.params.recordId, req.body)),
    ),
  );
  router.post(
    "/do-not-send",
    allow("excludeRecords"),
    noQuery,
    handle(async (req, res) => sendList(res, recordSchema, await commands.doNotSend(deps.contextOf(req), req.body))),
  );
  router.post(
    "/send-again",
    allow("excludeRecords"),
    noQuery,
    handle(async (req, res) => sendList(res, recordSchema, await commands.sendAgain(deps.contextOf(req), req.body))),
  );
  return router;
}
