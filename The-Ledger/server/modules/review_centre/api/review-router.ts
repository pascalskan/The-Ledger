import type { Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { ReviewDependencies } from "../application/context";
import { routerFor } from "./router";

// The managers' routes for review, history and closure (§6.2).

export function createReviewRouter(deps: ModuleDeps, _shared: ReviewDependencies): Router {
  return routerFor(deps).router;
}
