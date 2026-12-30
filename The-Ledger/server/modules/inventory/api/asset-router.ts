import { Router, type Request, type RequestHandler } from "express";
import { ForbiddenError, type ModuleDeps } from "../../../platform";
import { may, type Act } from "../application/access";
import * as queries from "../application/asset-queries";
import * as requests from "../application/asset-request-service";
import * as assets from "../application/asset-service";
import * as assignments from "../application/assignment-service";
import type { InventoryDependencies } from "../application/context";
import { handle } from "./errors";
import * as shape from "./responses";
import { noBody, noQuery, optionalBody } from "./stock-router";

// `/api/v1/assets` (§6.2). The fixed paths are registered before `/:assetId`. Each route refuses the
// wrong role before it looks at its path or body.

export function createAssetRouter(deps: ModuleDeps, shared: InventoryDependencies): Router {
  const context = (req: Request) => deps.contextOf(req);
  const allow = (act: Act): RequestHandler => {
    return (req, _res, next) => {
      const { actor } = context(req);
      next(actor.kind === "user" && may(actor.role, act) ? undefined : new ForbiddenError());
    };
  };
  const router = Router();
  // Express would answer these two by itself.
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));

  const see = allow("seeAssets");
  const create = allow("createAssets");
  const edit = allow("editAssets");
  const price = allow("setAssetCosts");
  const assign = allow("assignAssets");
  const maintain = allow("maintainAssets");

  router.get(
    "/catalogue",
    allow("useReportCatalogue"),
    handle(async (req, res) =>
      shape.sendPage(res, shape.catalogueAsset, await queries.listEquipmentCatalogue(shared, context(req), req.query)),
    ),
  );
  for (const list of queries.EQUIPMENT_LISTS) {
    router.get(
      `/attention/${list}`,
      see,
      handle(async (req, res) =>
        shape.sendPage(res, shape.asset, await queries.listEquipmentAttention(shared, context(req), list, req.query)),
      ),
    );
  }
  router.get(
    "/rate-changes",
    allow("seeRateChanges"),
    handle(async (req, res) =>
      shape.sendPage(res, shape.rateChange, await queries.listRateChanges(shared, context(req), req.query)),
    ),
  );

  // Requests.
  const seeRequests = allow("seeRequests");
  router.get(
    "/requests",
    seeRequests,
    handle(async (req, res) =>
      shape.sendPage(res, shape.assetRequest, await requests.listAssetRequests(shared, context(req), req.query)),
    ),
  );
  router.post(
    "/requests",
    allow("askForAsset"),
    noQuery,
    handle(async (req, res) => {
      const { request, created } = await requests.askForAsset(shared, context(req), req.body);
      shape.sendOne(res, shape.assetRequest, request, created ? 201 : 200);
    }),
  );
  router.get(
    "/requests/:requestId",
    seeRequests,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.assetRequestDetail,
        await requests.getAssetRequest(shared, context(req), req.params.requestId),
      ),
    ),
  );
  router.post(
    "/requests/:requestId/approve",
    allow("decideRequests"),
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.assetRequest,
        await requests.approveAssetRequest(shared, context(req), req.params.requestId, optionalBody(req)),
      ),
    ),
  );
  router.post(
    "/requests/:requestId/decline",
    allow("decideRequests"),
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.assetRequest,
        await requests.declineAssetRequest(shared, context(req), req.params.requestId, req.body),
      ),
    ),
  );
  router.post(
    "/requests/:requestId/withdraw",
    allow("withdrawRequests"),
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      shape.sendOne(res, shape.assetRequest, await requests.withdrawAssetRequest(shared, context(req), req.params.requestId));
    }),
  );

  // The register.
  router.get(
    "/",
    see,
    handle(async (req, res) => shape.sendPage(res, shape.asset, await queries.listAssets(shared, context(req), req.query))),
  );
  router.post(
    "/",
    create,
    noQuery,
    handle(async (req, res) => {
      const { asset, created } = await assets.createAsset(shared, context(req), req.body);
      shape.sendOne(res, shape.asset, asset, created ? 201 : 200);
    }),
  );
  router.get(
    "/:assetId",
    see,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.asset, await queries.getAsset(shared, context(req), req.params.assetId)),
    ),
  );
  router.patch(
    "/:assetId",
    edit,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.asset, await assets.updateAsset(shared, context(req), req.params.assetId, req.body)),
    ),
  );
  for (const [action, run] of [
    ["rate", assets.setAssetRate],
    ["purchase-cost", assets.setPurchaseCost],
  ] as const) {
    router.post(
      `/:assetId/${action}`,
      price,
      noQuery,
      handle(async (req, res) =>
        shape.sendOne(res, shape.asset, await run(shared, context(req), req.params.assetId, req.body)),
      ),
    );
  }
  router.post(
    "/:assetId/retire",
    allow("retireAssets"),
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      shape.sendOne(res, shape.asset, await assets.retireAsset(shared, context(req), req.params.assetId));
    }),
  );
  router.post(
    "/:assetId/assignments",
    assign,
    noQuery,
    handle(async (req, res) => {
      const { asset, created } = await assignments.assignAsset(shared, context(req), req.params.assetId, req.body);
      shape.sendOne(res, shape.asset, asset, created ? 201 : 200);
    }),
  );
  router.post(
    "/:assetId/assignments/:assignmentId/end",
    assign,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      const { assetId, assignmentId } = req.params;
      shape.sendOne(res, shape.asset, await assignments.endAssignment(shared, context(req), assetId, assignmentId));
    }),
  );
  router.post(
    "/:assetId/maintenance",
    maintain,
    noQuery,
    handle(async (req, res) => {
      const { asset, created } = await assignments.startMaintenance(shared, context(req), req.params.assetId, req.body);
      shape.sendOne(res, shape.asset, asset, created ? 201 : 200);
    }),
  );
  router.post(
    "/:assetId/maintenance/:maintenanceId/complete",
    maintain,
    noQuery,
    handle(async (req, res) => {
      const { assetId, maintenanceId } = req.params;
      shape.sendOne(
        res,
        shape.asset,
        await assignments.completeMaintenance(shared, context(req), assetId, maintenanceId, optionalBody(req)),
      );
    }),
  );
  for (const [path, schema, list] of [
    ["assignments", shape.assignmentRow, queries.listAssignments],
    ["maintenance", shape.maintenanceRow, queries.listMaintenance],
    ["usage", shape.usageRow, queries.listUsage],
    ["rates", shape.rate, queries.listRates],
    ["purchase-costs", shape.purchaseCost, queries.listPurchaseCosts],
  ] as const) {
    router.get(
      `/:assetId/${path}`,
      see,
      handle(async (req, res) =>
        shape.sendPage(res, schema, await list(shared, context(req), req.params.assetId, req.query)),
      ),
    );
  }
  return router;
}
