import type { Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { ReviewDependencies } from "../application/context";
import { routerFor } from "./router";

// The submitter's own routes, under `/me` (§6.1).

export function createSubmitterRouter(deps: ModuleDeps, _shared: ReviewDependencies): Router {
  return routerFor(deps).router;
}
