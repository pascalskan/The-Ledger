import type { Request, Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { JobItemUseCases } from "../application/job-item-service";
import { handle } from "./errors";
import * as shape from "./responses";
import { noBody, noQuery, routerFor } from "./router";

// `/api/v1/jobs/:jobId/milestones` and `/deliverables` (§6.1), under the rules at the head of
// `router.ts`. No worker route reaches them.

/** Adds both lists to the `/jobs` router: a namespace holds no mounted router. */
export function addJobItemRoutes(
  deps: ModuleDeps,
  router: Router,
  lists: { readonly milestones: JobItemUseCases<"milestone">; readonly deliverables: JobItemUseCases<"deliverable"> },
): Router {
  const { managers } = routerFor(deps);
  const context = (req: Request) => deps.contextOf(req);

  for (const [path, schema, items] of [
    ["milestones", shape.milestone, lists.milestones],
    ["deliverables", shape.deliverable, lists.deliverables],
  ] as const) {
    router.get(
      `/:jobId/${path}`,
      managers,
      handle(async (req, res) => shape.sendPage(res, schema, await items.list(context(req), req.params.jobId, req.query))),
    );
    router.post(
      `/:jobId/${path}`,
      managers,
      noQuery,
      handle(async (req, res) => {
        const { item, created } = await items.create(context(req), req.params.jobId, req.body);
        shape.sendOne(res, schema, item, created ? 201 : 200);
      }),
    );
    router.patch(
      `/:jobId/${path}/:itemId`,
      managers,
      noQuery,
      handle(async (req, res) => {
        const { jobId, itemId } = req.params;
        shape.sendOne(res, schema, await items.update(context(req), jobId, itemId, req.body));
      }),
    );
    router.post(
      `/:jobId/${path}/:itemId/remove`,
      managers,
      noQuery,
      handle(async (req, res) => {
        noBody(req);
        const { jobId, itemId } = req.params;
        shape.sendOne(res, schema, await items.remove(context(req), jobId, itemId));
      }),
    );
  }
  return router;
}
