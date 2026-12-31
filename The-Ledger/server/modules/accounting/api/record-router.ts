import { Router, type Request, type RequestHandler, type Response } from "express";
import { ForbiddenError, type ModuleDeps } from "../../../platform";
import { may } from "../application/context";
import type { RecordUseCases } from "../application/records";
import { recordDetailSchema, recordSchema, sendOne, sendPage, summarySchema } from "./responses";

// The read routes of records under `/api/v1/accounting` (§6). The wrong role is refused before the path or
// query is looked at.

export function createRecordRouter(deps: ModuleDeps, records: RecordUseCases): Router {
  const router = Router();
  const read: RequestHandler = (req, _res, next) => {
    const { actor } = deps.contextOf(req);
    next(actor.kind === "user" && may(actor.role, "readAccounting") ? undefined : new ForbiddenError());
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
    "/records",
    read,
    handle(async (req, res) => sendPage(res, recordSchema, await records.list(deps.contextOf(req), req.query))),
  );
  router.get(
    "/records/:recordId",
    read,
    handle(async (req, res) =>
      sendOne(res, recordDetailSchema, await records.one(deps.contextOf(req), req.params.recordId, req.query)),
    ),
  );
  router.get(
    "/summary",
    read,
    handle(async (req, res) => sendOne(res, summarySchema, await records.summary(deps.contextOf(req), req.query))),
  );
  return router;
}
