import type { Request, Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { HeldHoursUseCases } from "../application/held-hours-service";
import { handle } from "./errors";
import * as shape from "./responses";
import { noQuery, routerFor } from "./router";

// `/api/v1/held-hours` (§6.1): the CEO and every PM read, the CEO decides.

export function createHeldHoursRouter(deps: ModuleDeps, held: HeldHoursUseCases): Router {
  const { router, managers, ceoOnly } = routerFor(deps);
  const context = (req: Request) => deps.contextOf(req);

  router.get(
    "/",
    managers,
    handle(async (req, res) =>
      shape.sendPage(res, shape.heldRecord, await held.listHeldHours(context(req), req.query)),
    ),
  );
  router.get(
    "/:shiftId",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { actor } = context(req);
      // Only the CEO's shape has a key for a rate.
      const schema = actor.kind === "user" && actor.role === "ceo" ? shape.heldRecordDetail : shape.heldRecord;
      shape.sendOne(res, schema, await held.getHeldHours(context(req), req.params.shiftId));
    }),
  );
  router.post(
    "/:shiftId/accept",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.heldRecordDetail,
        await held.acceptHeldHours(context(req), req.params.shiftId, req.body),
      ),
    ),
  );
  router.post(
    "/:shiftId/decline",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.heldRecordDetail,
        await held.declineHeldHours(context(req), req.params.shiftId, req.body),
      ),
    ),
  );
  return router;
}
