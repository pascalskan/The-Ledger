import { type Router, type RequestHandler } from "express";
import { ForbiddenError, type ModuleDeps } from "../../../platform";
import { may } from "../application/context";
import type { StaffRequests } from "../application/request-staff";
import { handle } from "./errors";
import { newRouter, noBody, noQuery } from "./guards";
import { staffRequestBody, staffRequestDetailBody } from "./request-responses";

// `/api/v1/client-requests` (§6.2). The wrong role is refused before the path, query or body is
// looked at; the use case confirms the actor again under its locks.

export function createStaffRequestRouter(deps: ModuleDeps, requests: StaffRequests): Router {
  const allow: RequestHandler = (req, _res, next) => {
    const { actor } = deps.contextOf(req);
    next(actor.kind === "user" && may(actor.role, "handleRequests") ? undefined : new ForbiddenError());
  };

  const router = newRouter();

  router.get(
    "/",
    allow,
    handle(async (req, res) => {
      const page = await requests.list(deps.contextOf(req), req.query);
      res.json({ data: page.data.map(staffRequestBody), pagination: page.pagination });
    }),
  );
  router.get(
    "/:requestId",
    allow,
    noQuery,
    handle(async (req, res) => {
      res.json({ data: staffRequestDetailBody(await requests.get(deps.contextOf(req), req.params.requestId)) });
    }),
  );
  for (const [path, command] of [
    ["acknowledge", requests.acknowledge],
    ["start", requests.start],
    ["close", requests.close],
  ] as const) {
    router.post(
      `/:requestId/${path}`,
      allow,
      noQuery,
      noBody,
      handle(async (req, res) => {
        res.json({ data: staffRequestDetailBody(await command(deps.contextOf(req), req.params.requestId)) });
      }),
    );
  }
  for (const [path, command] of [
    ["resolve", requests.resolve],
    ["decline", requests.decline],
    ["job", requests.linkJob],
  ] as const) {
    router.post(
      `/:requestId/${path}`,
      allow,
      noQuery,
      handle(async (req, res) => {
        res.json({
          data: staffRequestDetailBody(await command(deps.contextOf(req), req.params.requestId, req.body)),
        });
      }),
    );
  }
  return router;
}
