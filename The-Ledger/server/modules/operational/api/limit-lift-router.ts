import type { Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { LimitLiftUseCases } from "../application/limit-lift-service";
import { handle } from "./errors";
import * as shape from "./responses";
import { noQuery, routerFor } from "./router";

// `POST /limit-lifts` (§4.15). The CEO only.

export function createLimitLiftRouter(deps: ModuleDeps, lifts: LimitLiftUseCases): Router {
  const { router, ceoOnly } = routerFor(deps);
  router.post(
    "/",
    ceoOnly,
    noQuery,
    handle(async (req, res) => {
      const { lift, created } = await lifts.liftLimits(deps.contextOf(req), req, req.body);
      shape.sendOne(res, shape.limitLift, lift, created ? 201 : 200);
    }),
  );
  return router;
}
