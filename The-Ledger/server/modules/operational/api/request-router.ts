import type { Request, Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { RequestUseCases } from "../application/request-service";
import { handle } from "./errors";
import * as shape from "./responses";
import { noBody, noQuery, routerFor } from "./router";

// The request routes of §6.1. A PM asks and withdraws, the CEO decides, both read.

export function createRateRequestRouter(deps: ModuleDeps, requests: RequestUseCases): Router {
  const { router, managers, ceoOnly, pmOnly } = routerFor(deps);
  const context = (req: Request) => deps.contextOf(req);
  /** Only the CEO's shape has a key for what is in force. */
  const readShape = (req: Request) => {
    const { actor } = context(req);
    return actor.kind === "user" && actor.role === "ceo" ? shape.rateRequestForCeo : shape.rateRequest;
  };

  router.get(
    "/",
    managers,
    handle(async (req, res) =>
      shape.sendPage(res, shape.rateRequest, await requests.listRateRequests(context(req), req.query)),
    ),
  );
  router.post(
    "/",
    pmOnly,
    noQuery,
    handle(async (req, res) => {
      const { request, created } = await requests.createRateRequest(context(req), req.body);
      shape.sendOne(res, shape.rateRequest, request, created ? 201 : 200);
    }),
  );
  router.get(
    "/:requestId",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, readShape(req), await requests.getRateRequest(context(req), req.params.requestId)),
    ),
  );
  router.post(
    "/:requestId/approve",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.rateRequest,
        await requests.approveRateRequest(context(req), req.params.requestId, req.body),
      ),
    ),
  );
  router.post(
    "/:requestId/decline",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.rateRequest,
        await requests.endRateRequest(context(req), req.params.requestId, "declined", req.body),
      ),
    ),
  );
  router.post(
    "/:requestId/withdraw",
    pmOnly,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      shape.sendOne(
        res,
        shape.rateRequest,
        await requests.endRateRequest(context(req), req.params.requestId, "withdrawn", undefined),
      );
    }),
  );
  return router;
}

export function createCancellationRequestRouter(deps: ModuleDeps, requests: RequestUseCases): Router {
  const { router, managers, ceoOnly, pmOnly } = routerFor(deps);
  const context = (req: Request) => deps.contextOf(req);
  const readShape = (req: Request) => {
    const { actor } = context(req);
    return actor.kind === "user" && actor.role === "ceo"
      ? shape.cancellationRequestForCeo
      : shape.cancellationRequest;
  };

  router.get(
    "/",
    managers,
    handle(async (req, res) =>
      shape.sendPage(res, shape.cancellationRequest, await requests.listCancellationRequests(context(req), req.query)),
    ),
  );
  router.post(
    "/",
    pmOnly,
    noQuery,
    handle(async (req, res) => {
      const { request, created } = await requests.createCancellationRequest(context(req), req.body);
      shape.sendOne(res, shape.cancellationRequest, request, created ? 201 : 200);
    }),
  );
  router.get(
    "/:requestId",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, readShape(req), await requests.getCancellationRequest(context(req), req.params.requestId)),
    ),
  );
  router.post(
    "/:requestId/approve",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.cancellationRequest,
        await requests.approveCancellationRequest(context(req), req.params.requestId, req.body),
      ),
    ),
  );
  router.post(
    "/:requestId/decline",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.cancellationRequest,
        await requests.endCancellationRequest(context(req), req.params.requestId, "declined", req.body),
      ),
    ),
  );
  router.post(
    "/:requestId/withdraw",
    pmOnly,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      shape.sendOne(
        res,
        shape.cancellationRequest,
        await requests.endCancellationRequest(context(req), req.params.requestId, "withdrawn", undefined),
      );
    }),
  );
  return router;
}
