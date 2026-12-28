import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ForbiddenError, ValidationError, type ModuleDeps } from "../../../platform";
import { createClient, getClient, listClients, setClientStatus, updateClient } from "../application/client-service";
import { addContact, removeContact, updateContact } from "../application/contact-service";
import type { OperationalDependencies } from "../application/context";
import type { OwnProfileUseCases } from "../application/own-profile-service";
import { listClientAddresses, listSiteAddresses } from "../application/previous-address-service";
import type { ProfileUseCases } from "../application/profile-service";
import {
  archiveSite,
  changeSitePm,
  createSite,
  getSite,
  listSites,
  setSiteStatus,
  updateSite,
} from "../application/site-service";
import type { WorkerRateUseCases } from "../application/worker-rate-service";
import { handle } from "./errors";
import * as shape from "./responses";

// `/api/v1/clients`, `/sites` and `/workers` (§6.1, §6.2). Each route refuses the wrong role before
// it looks at its path or body; the use case confirms the actor again under its locks.

export interface OperationalRoutes {
  readonly shared: OperationalDependencies;
  readonly workerRates: WorkerRateUseCases;
  readonly profiles: ProfileUseCases;
  readonly ownProfile: OwnProfileUseCases;
}

type Role = "ceo" | "pm" | "worker";

export function routerFor(deps: ModuleDeps) {
  const allow =
    (...roles: readonly Role[]): RequestHandler =>
    (req, _res, next) => {
      const { actor } = deps.contextOf(req);
      next(actor.kind === "user" && roles.includes(actor.role) ? undefined : new ForbiddenError());
    };
  const router = Router();
  // Express would answer these two by itself.
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));
  return { router, managers: allow("ceo", "pm"), ceoOnly: allow("ceo"), pmOnly: allow("pm"), workerOnly: allow("worker") };
}

/** A route that takes nothing refuses anything sent. */
export function noBody(req: Request): void {
  const body: unknown = req.body;
  if (body !== undefined && !z.strictObject({}).safeParse(body).success) {
    throw new ValidationError(undefined, { body: ["This request takes no details."] });
  }
}

/**
 * The body of a route that may take none. One that was sent and not parsed, as text or a form is, is
 * refused: read as absent, what it asked for would be replaced by the defaults.
 */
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

export function createClientRouter(deps: ModuleDeps, { shared }: OperationalRoutes): Router {
  const { router, managers } = routerFor(deps);
  const context = (req: Request) => deps.contextOf(req);

  router.get(
    "/",
    managers,
    handle(async (req, res) => shape.sendPage(res, shape.client, await listClients(shared, context(req), req.query))),
  );
  router.post(
    "/",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { client, created } = await createClient(shared, context(req), req.body);
      shape.sendOne(res, shape.client, client, created ? 201 : 200);
    }),
  );
  router.get(
    "/:clientId",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.client, await getClient(shared, context(req), req.params.clientId)),
    ),
  );
  router.patch(
    "/:clientId",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.client, await updateClient(shared, context(req), req.params.clientId, req.body)),
    ),
  );
  router.post(
    "/:clientId/status",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.client, await setClientStatus(shared, context(req), req.params.clientId, req.body)),
    ),
  );
  router.get(
    "/:clientId/previous-addresses",
    managers,
    handle(async (req, res) =>
      shape.sendPage(
        res,
        shape.previousAddress,
        await listClientAddresses(shared, context(req), req.params.clientId, req.query),
      ),
    ),
  );
  return router;
}

export function createSiteRouter(deps: ModuleDeps, { shared }: OperationalRoutes): Router {
  const { router, managers, ceoOnly } = routerFor(deps);
  const context = (req: Request) => deps.contextOf(req);

  router.get(
    "/",
    managers,
    handle(async (req, res) => shape.sendPage(res, shape.site, await listSites(shared, context(req), req.query))),
  );
  router.post(
    "/",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { site, created } = await createSite(shared, context(req), req.body);
      shape.sendOne(res, shape.site, site, created ? 201 : 200);
    }),
  );
  router.get(
    "/:siteId",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.siteWithContacts, await getSite(shared, context(req), req.params.siteId)),
    ),
  );
  router.patch(
    "/:siteId",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.site, await updateSite(shared, context(req), req.params.siteId, req.body)),
    ),
  );
  router.post(
    "/:siteId/status",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.site, await setSiteStatus(shared, context(req), req.params.siteId, req.body)),
    ),
  );
  router.post(
    "/:siteId/pm",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.site, await changeSitePm(shared, context(req), req.params.siteId, req.body)),
    ),
  );
  router.post(
    "/:siteId/archive",
    ceoOnly,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      shape.sendOne(res, shape.site, await archiveSite(shared, context(req), req.params.siteId));
    }),
  );
  router.get(
    "/:siteId/previous-addresses",
    managers,
    handle(async (req, res) =>
      shape.sendPage(
        res,
        shape.previousAddress,
        await listSiteAddresses(shared, context(req), req.params.siteId, req.query),
      ),
    ),
  );
  router.post(
    "/:siteId/contacts",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { contact, created } = await addContact(shared, context(req), req.params.siteId, req.body);
      shape.sendOne(res, shape.siteContact, contact, created ? 201 : 200);
    }),
  );
  router.patch(
    "/:siteId/contacts/:contactId",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { siteId, contactId } = req.params;
      shape.sendOne(res, shape.siteContact, await updateContact(shared, context(req), siteId, contactId, req.body));
    }),
  );
  router.post(
    "/:siteId/contacts/:contactId/remove",
    managers,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      const { siteId, contactId } = req.params;
      shape.sendOne(res, shape.siteContact, await removeContact(shared, context(req), siteId, contactId));
    }),
  );
  return router;
}

export function createWorkerRouter(
  deps: ModuleDeps,
  { workerRates, profiles, ownProfile }: OperationalRoutes,
  routes = routerFor(deps),
): Router {
  const { router, managers, ceoOnly, workerOnly } = routes;
  const context = (req: Request) => deps.contextOf(req);
  /** The Worker shape the signed-in role may be sent. */
  const workerShape = (req: Request) => {
    const { actor } = context(req);
    return shape.workerFor(actor.kind === "user" ? actor.role : "");
  };

  router.get(
    "/",
    managers,
    handle(async (req, res) => shape.sendPage(res, workerShape(req), await profiles.listWorkers(context(req), req.query))),
  );
  router.post(
    "/",
    ceoOnly,
    noQuery,
    handle(async (req, res) => {
      const { worker, created } = await workerRates.createWorkerProfile(context(req), req.body);
      shape.sendOne(res, workerShape(req), worker, created ? 201 : 200);
    }),
  );
  // The literal paths come before `/:userId`.
  router.get(
    "/me",
    workerOnly,
    noQuery,
    handle(async (req, res) => shape.sendOne(res, shape.workerSelf, await ownProfile.getOwnProfile(context(req)))),
  );
  router.get(
    "/assignable",
    managers,
    handle(async (req, res) =>
      shape.sendPage(res, shape.profileRef, await profiles.listAssignableWorkers(context(req), req.query)),
    ),
  );
  router.get(
    "/managers",
    managers,
    handle(async (req, res) =>
      shape.sendPage(res, shape.profileRef, await profiles.listProjectManagers(context(req), req.query)),
    ),
  );
  router.post(
    "/managers/:userId",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.profileRef, await profiles.setPmLabel(context(req), req.params.userId, req.body)),
    ),
  );
  router.get(
    "/:userId",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, workerShape(req), await profiles.getWorker(context(req), req.params.userId)),
    ),
  );
  router.patch(
    "/:userId",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, workerShape(req), await profiles.setWorkerLabel(context(req), req.params.userId, req.body)),
    ),
  );
  router.post(
    "/:userId/classification",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(
        res,
        workerShape(req),
        await profiles.changeClassification(context(req), req.params.userId, req.body),
      ),
    ),
  );
  router.post(
    "/:userId/rate",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, workerShape(req), await workerRates.setBaseRate(context(req), req.params.userId, req.body)),
    ),
  );
  return router;
}
