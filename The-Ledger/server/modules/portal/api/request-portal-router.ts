import { Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { PortalRequests } from "../application/request-portal";
import { handle } from "./errors";
import { clientRequestBody, clientRequestDetailBody, submittedBody } from "./request-responses";

// `/portal/v1/requests` (§6.1). The platform has checked the portal token, the account, its session
// and its client before a handler runs.

export function createPortalRequestRouter(deps: ModuleDeps, requests: PortalRequests): Router {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));

  router.get(
    "/",
    handle(async (req, res) => {
      const page = await requests.list(deps.contextOf(req), req.query);
      res.json({ data: page.data.map(clientRequestBody), pagination: page.pagination });
    }),
  );
  router.get(
    "/:requestId",
    handle(async (req, res) => {
      res.json({ data: clientRequestDetailBody(await requests.get(deps.contextOf(req), req.params.requestId)) });
    }),
  );
  router.post(
    "/",
    handle(async (req, res) => {
      const made = await requests.submit(deps.contextOf(req), deps.sessionIdOf(req), req.body);
      res.status(made.created ? 201 : 200).json({ data: submittedBody(made) });
    }),
  );
  return router;
}
