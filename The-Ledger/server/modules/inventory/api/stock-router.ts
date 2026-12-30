import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ForbiddenError, ValidationError, type ModuleDeps } from "../../../platform";
import { may, type Act } from "../application/access";
import type { InventoryDependencies } from "../application/context";
import * as items from "../application/item-service";
import * as locations from "../application/location-service";
import * as movements from "../application/movement-service";
import * as requests from "../application/request-service";
import * as queries from "../application/stock-queries";
import { handle } from "./errors";
import * as shape from "./responses";

// `/api/v1/stock` (§6.1). Each route refuses the wrong role before it looks at its path or body; the
// use case confirms the actor again under its locks.

/** A route that takes nothing refuses anything sent. */
export function noBody(req: Request): void {
  const body: unknown = req.body;
  if (body !== undefined && !z.strictObject({}).safeParse(body).success) {
    throw new ValidationError(undefined, { body: ["This request takes no details."] });
  }
}

/** A body that may be left out. One sent and not parsed, as text or a form is, is refused. */
export function optionalBody(req: Request): unknown {
  const body: unknown = req.body;
  const sent = Number(req.headers["content-length"] ?? 0) > 0 || req.headers["transfer-encoding"] !== undefined;
  if (body === undefined && sent) {
    throw new ValidationError(undefined, { body: ["Send the details as JSON."] });
  }
  return body;
}

/** Only a list takes a query: elsewhere a key is unknown, so `400`. It runs after the role check. */
export const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};

export function createStockRouter(deps: ModuleDeps, shared: InventoryDependencies): Router {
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

  const see = allow("seeStock");
  const manage = allow("manageItems");
  const places = allow("manageLocations");
  const move = allow("moveStock");

  // Items.
  router.get(
    "/items",
    see,
    handle(async (req, res) => shape.sendPage(res, shape.item, await items.listStockItems(shared, context(req), req.query))),
  );
  router.post(
    "/items",
    manage,
    noQuery,
    handle(async (req, res) => {
      const { item, created } = await items.createStockItem(shared, context(req), req.body);
      shape.sendOne(res, shape.item, item, created ? 201 : 200);
    }),
  );
  router.get(
    "/items/:itemId",
    see,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.item, await items.getStockItem(shared, context(req), req.params.itemId)),
    ),
  );
  router.patch(
    "/items/:itemId",
    manage,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.item, await items.updateStockItem(shared, context(req), req.params.itemId, req.body)),
    ),
  );
  router.post(
    "/items/:itemId/cost",
    manage,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.item, await items.setStockItemCost(shared, context(req), req.params.itemId, req.body)),
    ),
  );
  router.post(
    "/items/:itemId/discontinue",
    manage,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      shape.sendOne(res, shape.item, await items.discontinueStockItem(shared, context(req), req.params.itemId));
    }),
  );
  router.get(
    "/items/:itemId/costs",
    see,
    handle(async (req, res) =>
      shape.sendPage(res, shape.cost, await items.listCostHistory(shared, context(req), req.params.itemId, req.query)),
    ),
  );
  router.get(
    "/items/:itemId/levels",
    see,
    handle(async (req, res) =>
      shape.sendPage(res, shape.level, await queries.listItemLevels(shared, context(req), req.params.itemId, req.query)),
    ),
  );

  // Locations.
  router.get(
    "/locations",
    see,
    handle(async (req, res) =>
      shape.sendPage(res, shape.location, await locations.listLocations(shared, context(req), req.query)),
    ),
  );
  router.post(
    "/locations",
    places,
    noQuery,
    handle(async (req, res) => {
      const { location, created } = await locations.createLocation(shared, context(req), req.body);
      shape.sendOne(res, shape.location, location, created ? 201 : 200);
    }),
  );
  router.get(
    "/locations/:locationId",
    see,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.location, await locations.getLocation(shared, context(req), req.params.locationId)),
    ),
  );
  router.patch(
    "/locations/:locationId",
    places,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.location,
        await locations.updateLocation(shared, context(req), req.params.locationId, req.body),
      ),
    ),
  );
  for (const [action, act, run] of [
    ["deactivate", "manageLocations", locations.deactivateLocation],
    ["reactivate", "manageLocations", locations.reactivateLocation],
    ["make-default", "moveDefaultDepot", locations.moveDefaultDepot],
  ] as const) {
    router.post(
      `/locations/:locationId/${action}`,
      allow(act),
      noQuery,
      handle(async (req, res) => {
        noBody(req);
        shape.sendOne(res, shape.location, await run(shared, context(req), req.params.locationId));
      }),
    );
  }
  router.get(
    "/locations/:locationId/levels",
    see,
    handle(async (req, res) =>
      shape.sendPage(
        res,
        shape.level,
        await queries.listLocationLevels(shared, context(req), req.params.locationId, req.query),
      ),
    ),
  );

  // Movements.
  router.post(
    "/replenishments",
    move,
    noQuery,
    handle(async (req, res) => {
      const { movement, created } = await movements.replenish(shared, context(req), req.body);
      shape.sendOne(res, shape.movement, movement, created ? 201 : 200);
    }),
  );
  router.post(
    "/transfers",
    move,
    noQuery,
    handle(async (req, res) => {
      const { movements: rows, created } = await movements.transfer(shared, context(req), req.body);
      shape.sendOne(res, shape.transfer, { movements: rows }, created ? 201 : 200);
    }),
  );
  router.post(
    "/write-offs",
    allow("writeOff"),
    noQuery,
    handle(async (req, res) => {
      const { movement, created } = await movements.writeOff(shared, context(req), req.body);
      shape.sendOne(res, shape.movement, movement, created ? 201 : 200);
    }),
  );
  router.get(
    "/movements",
    see,
    handle(async (req, res) =>
      shape.sendPage(res, shape.movement, await movements.listMovements(shared, context(req), req.query)),
    ),
  );

  // Write-off requests.
  const seeRequests = allow("seeRequests");
  router.get(
    "/write-off-requests",
    seeRequests,
    handle(async (req, res) =>
      shape.sendPage(res, shape.writeOffRequest, await requests.listWriteOffRequests(shared, context(req), req.query)),
    ),
  );
  router.post(
    "/write-off-requests",
    allow("askForWriteOff"),
    noQuery,
    handle(async (req, res) => {
      const { request, created } = await requests.askForWriteOff(shared, context(req), req.body);
      shape.sendOne(res, shape.writeOffRequest, request, created ? 201 : 200);
    }),
  );
  router.get(
    "/write-off-requests/:requestId",
    seeRequests,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.writeOffRequestDetail,
        await requests.getWriteOffRequest(shared, context(req), req.params.requestId),
      ),
    ),
  );
  router.post(
    "/write-off-requests/:requestId/approve",
    allow("decideRequests"),
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.writeOffRequest,
        await requests.approveWriteOffRequest(shared, context(req), req.params.requestId, optionalBody(req)),
      ),
    ),
  );
  router.post(
    "/write-off-requests/:requestId/decline",
    allow("decideRequests"),
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        shape.writeOffRequest,
        await requests.declineWriteOffRequest(shared, context(req), req.params.requestId, req.body),
      ),
    ),
  );
  router.post(
    "/write-off-requests/:requestId/withdraw",
    allow("withdrawRequests"),
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      shape.sendOne(
        res,
        shape.writeOffRequest,
        await requests.withdrawWriteOffRequest(shared, context(req), req.params.requestId),
      );
    }),
  );

  // Lists across places.
  router.get(
    "/price-changes",
    allow("seePriceChanges"),
    handle(async (req, res) =>
      shape.sendPage(res, shape.priceChange, await queries.listPriceChanges(shared, context(req), req.query)),
    ),
  );
  for (const list of queries.ATTENTION_LISTS) {
    router.get(
      `/attention/${list}`,
      see,
      handle(async (req, res) => {
        const page = await queries.listAttention(shared, context(req), list, req.query);
        shape.sendPage(res, page.list === "levels" ? shape.level : shape.location, page);
      }),
    );
  }
  router.get(
    "/catalogue",
    allow("useReportCatalogue"),
    handle(async (req, res) =>
      shape.sendPage(res, shape.catalogueItem, await queries.listCatalogue(shared, context(req), req.query)),
    ),
  );
  return router;
}
