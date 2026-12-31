import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ForbiddenError, ValidationError, type ModuleDeps } from "../../../platform";
import { may } from "../application/context";
import type { StaffRequests } from "../application/request-staff";
import { handle } from "./errors";
import { staffRequestBody, staffRequestDetailBody } from "./request-responses";

// `/api/v1/client-requests` (§6.2). The wrong role is refused before the path, query or body is
// looked at; the use case confirms the actor again under its locks.

const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};

const noBody: RequestHandler = (req: Request, _res, next) => {
  const sent = req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;
  const empty = req.body === undefined ? !sent : z.strictObject({}).safeParse(req.body).success;
  next(empty ? undefined : new ValidationError(undefined, { body: ["This request takes no body."] }));
};

export function createStaffRequestRouter(deps: ModuleDeps, requests: StaffRequests): Router {
  const allow: RequestHandler = (req, _res, next) => {
    const { actor } = deps.contextOf(req);
    next(actor.kind === "user" && may(actor.role, "handleRequests") ? undefined : new ForbiddenError());
  };

  const router = Router();
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));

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
