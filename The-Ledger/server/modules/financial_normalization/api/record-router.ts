import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { ForbiddenError, ValidationError, type ModuleDeps } from "../../../platform";
import type { RecordReads } from "../application/record-reads";
import { rolesFor, type Act } from "../domain/access-policy";
import { recordDetailSchema, recordSchema, sendOne, sendPage, sightOf, totalsSchema } from "./record-responses";

// `/api/v1/financial`, the reads (§6.1). Each route refuses the wrong role before it looks at its path
// or query; who that is, `access-policy.ts` says. No worker, client or portal route is here.

/** A route that takes no query refuses one. It runs after the role check. */
const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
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

export function createRecordRouter(deps: ModuleDeps, reads: RecordReads): Router {
  const allow =
    (act: Act): RequestHandler =>
    (req, _res, next) => {
      const { actor } = deps.contextOf(req);
      const allowed = actor.kind === "user" && (rolesFor(act) as readonly string[]).includes(actor.role);
      next(allowed ? undefined : new ForbiddenError());
    };
  /** The shapes of the signed-in role; asked only after the role check. */
  const sight = (req: Request) => {
    const { actor } = deps.contextOf(req);
    return sightOf(actor.kind === "user" ? actor.role : "");
  };
  const router = Router();
  // Express would answer these two by itself.
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));

  router.get(
    "/records",
    allow("readRecords"),
    handle(async (req, res) =>
      sendPage(res, recordSchema(sight(req)), await reads.list(deps.contextOf(req), req.query)),
    ),
  );
  router.get(
    "/records/:recordId",
    allow("readRecords"),
    noQuery,
    handle(async (req, res) =>
      sendOne(res, recordDetailSchema(sight(req)), await reads.get(deps.contextOf(req), req.params.recordId)),
    ),
  );
  router.get(
    "/jobs/:jobId/totals",
    allow("readJobTotals"),
    noQuery,
    handle(async (req, res) => sendOne(res, totalsSchema, await reads.totals(deps.contextOf(req), req.params.jobId))),
  );
  return router;
}
