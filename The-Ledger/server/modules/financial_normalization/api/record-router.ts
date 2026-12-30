import { Router, type Request } from "express";
import type { ModuleDeps } from "../../../platform";
import { sightOf } from "../application/context";
import type { CorrectionCommands } from "../application/correction-commands";
import type { Reads } from "../read-dependencies";
import {
  approvalSchema,
  listedRequestSchema,
  recordDetailSchema,
  recordSchema,
  requestAnswerSchema,
  requestDetailSchema,
  sendOne,
  sendPage,
  totalsSchema,
  unappliedCorrectionSchema,
  unappliedUsageSchema,
} from "./record-responses";
import { allowing, handle, noQuery } from "./route-guards";

// `/api/v1/financial` (§6.1). Each route refuses the wrong role before it looks at its path, query or
// body; who that is, `access-policy.ts` says. No worker, client or portal route is here.

export function createRecordRouter(deps: ModuleDeps, { records, attention, corrections }: Reads,
  commands: CorrectionCommands): Router {
  const allow = allowing(deps);
  /** The shapes of the signed-in role; asked only after the role check. */
  const sight = (req: Request) => {
    const { actor } = deps.contextOf(req);
    return sightOf(actor.kind === "user" ? actor : { userId: "", role: "" });
  };
  const router = Router();
  // Express would answer these two by itself.
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));

  router.get(
    "/records",
    allow("readRecords"),
    handle(async (req, res) =>
      sendPage(res, recordSchema(sight(req)), await records.list(deps.contextOf(req), req.query)),
    ),
  );
  router.get(
    "/records/:recordId",
    allow("readRecords"),
    noQuery,
    handle(async (req, res) =>
      sendOne(res, recordDetailSchema(sight(req)), await records.get(deps.contextOf(req), req.params.recordId)),
    ),
  );
  router.get(
    "/jobs/:jobId/totals",
    allow("readJobTotals"),
    noQuery,
    handle(async (req, res) => sendOne(res, totalsSchema, await records.totals(deps.contextOf(req), req.params.jobId))),
  );
  router.get(
    "/attention/unapplied-usage",
    allow("checkUnappliedUsage"),
    handle(async (req, res) =>
      sendPage(res, unappliedUsageSchema, await attention.unappliedUsage(deps.contextOf(req), req.query)),
    ),
  );
  router.get(
    "/attention/unapplied-corrections",
    allow("checkUnappliedUsage"),
    handle(async (req, res) =>
      sendPage(res, unappliedCorrectionSchema, await attention.unappliedCorrections(deps.contextOf(req), req.query)),
    ),
  );
  router.get(
    "/correction-requests",
    allow("readCorrections"),
    handle(async (req, res) =>
      sendPage(res, listedRequestSchema(sight(req)), await corrections.list(deps.contextOf(req), req.query)),
    ),
  );
  router.get(
    "/correction-requests/:requestId",
    allow("readCorrections"),
    noQuery,
    handle(async (req, res) =>
      sendOne(res, requestDetailSchema(sight(req)), await corrections.get(deps.contextOf(req), req.params.requestId)),
    ),
  );
  router.post(
    "/records/:recordId/correction-requests",
    allow("requestCorrection"),
    noQuery,
    handle(async (req, res) => {
      const { view, created } = await commands.request(deps.contextOf(req), req.params.recordId, req.body);
      sendOne(res, requestAnswerSchema(sight(req)), view, created ? 201 : 200);
    }),
  );
  router.post(
    "/correction-requests/:requestId/approve",
    allow("approveCorrection"),
    noQuery,
    handle(async (req, res) =>
      sendOne(
        res,
        approvalSchema(sight(req)),
        await commands.approve(deps.contextOf(req), req.params.requestId, req.body),
      ),
    ),
  );
  router.post(
    "/correction-requests/:requestId/reject",
    allow("rejectCorrection"),
    noQuery,
    handle(async (req, res) =>
      sendOne(
        res,
        requestAnswerSchema(sight(req)),
        await commands.reject(deps.contextOf(req), req.params.requestId, req.body),
      ),
    ),
  );
  return router;
}
