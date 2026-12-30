import { buildPage, NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { isLiveWorker, mayChangeStore } from "../domain/access-policy";
import { RefusedError, type RefusalCode } from "../domain/errors";
import { parseId } from "../domain/ids";
import {
  checkLocationShape,
  LOCATION_STATUSES,
  locationName,
  parseLocationType,
} from "../domain/location";
import type { LocationRecord } from "../domain/repositories";
import { parseCode } from "../domain/text-rule";
import { command, query, type Actor, type InventoryDependencies } from "./context";
import { fieldsOf, locationBody, locationChanges, locationQuery, pageOf, timeCursor } from "./inputs";
import { audit } from "./records";
import { locationViews } from "./views";

// UC4a-05 to 09 and Q4a-03.

const optionalId = (field: "siteId" | "holderWorkerId", raw: unknown): string | null =>
  raw === undefined || raw === null ? null : parseId(field, raw);

/** A partial key broken by an update: two people changing two places at once. */
const KEYS: Readonly<Record<string, RefusalCode>> = {
  stock_locations_holder_key: "HOLDER_HAS_VAN",
  stock_locations_site_key: "SITE_HAS_STORE",
};

/** Around the whole unit: a broken key has aborted it (§4.13). */
async function refusingKeys<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    for (let cause: unknown = error; typeof cause === "object" && cause !== null; cause = (cause as { cause?: unknown }).cause) {
      const { code, constraint } = cause as { code?: unknown; constraint?: unknown };
      const refusal = code === "23505" && typeof constraint === "string" ? KEYS[constraint] : undefined;
      if (refusal !== undefined) throw new RefusedError(refusal);
    }
    throw error;
  }
}

async function viewOf(deps: InventoryDependencies, uow: UnitOfWork, locationId: string) {
  const location = await deps.locations.find(uow, locationId);
  if (location === null) throw new NotFoundError();
  return (await locationViews(deps, uow, [location]))[0]!;
}

interface Held {
  readonly location: LocationRecord;
  readonly siteArchived: boolean;
}

/**
 * The site `S` for a site's store, then the location `NKU`, then the location as it is now. The scope
 * is judged on the site read under its lock (D-45).
 */
async function lockedInScope(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  locationId: string,
): Promise<Held> {
  const peeked = await deps.locations.find(uow, locationId);
  if (peeked === null) throw new NotFoundError();
  const site = peeked.siteId === null ? null : await deps.operations.lockSiteForUse(uow, peeked.siteId);
  if (!(await deps.locations.lock(uow, locationId, "no_key_update"))) throw new NotFoundError();
  const location = (await deps.locations.find(uow, locationId))!;
  if (!mayChangeStore(actor, { type: location.type, sitePmId: (site?.assignedPmId as string | null) ?? null })) {
    throw new RefusedError("FORBIDDEN");
  }
  return { location, siteArchived: site?.status === "archived" };
}

async function requireLiveWorker(deps: InventoryDependencies, uow: UnitOfWork, userId: string): Promise<void> {
  if (!isLiveWorker(await deps.users.getUserContext(uow, userId))) throw new RefusedError("HOLDER_NOT_ALLOWED");
}

export async function createLocation(deps: InventoryDependencies, context: ExecutionContext, input: unknown) {
  const parse = () => {
    const sent = fieldsOf(locationBody, input);
    const locationId = parseId("locationId", sent.locationId);
    const type = parseLocationType(sent.type);
    const name = locationName(sent.name)!;
    const siteId = optionalId("siteId", sent.siteId);
    const holderWorkerId = optionalId("holderWorkerId", sent.holderWorkerId);
    checkLocationShape(type, siteId, holderWorkerId);
    return { locationId, type, name, siteId, holderWorkerId };
  };
  return command(deps, context, "manageLocations", parse, async (uow, actor, sent) => {
    const { locationId, type, name, siteId, holderWorkerId } = sent;
    const site = siteId === null ? null : await deps.operations.lockSiteForUse(uow, siteId);
    if (siteId !== null && site === null) throw new RefusedError("SITE_NOT_FOUND");

    const repeat = async (found: LocationRecord) => {
      if (found.createdBy !== actor.userId || found.type !== type || found.siteId !== siteId) {
        throw new RefusedError("ID_IN_USE");
      }
      return { location: (await locationViews(deps, uow, [found]))[0]!, created: false };
    };
    const known = await deps.locations.find(uow, locationId);
    if (known !== null) return repeat(known);

    if (!mayChangeStore(actor, { type, sitePmId: (site?.assignedPmId as string | null) ?? null })) {
      throw new RefusedError("FORBIDDEN");
    }
    if (site !== null && siteId !== null) {
      if (site.status === "archived") throw new RefusedError("SITE_ARCHIVED");
      if (await deps.locations.hasOtherActiveStore(uow, siteId, locationId)) throw new RefusedError("SITE_HAS_STORE");
    }
    if (holderWorkerId !== null) {
      await requireLiveWorker(deps, uow, holderWorkerId);
      if (await deps.locations.hasOtherActiveVan(uow, holderWorkerId, locationId)) {
        throw new RefusedError("HOLDER_HAS_VAN");
      }
    }

    const fields = { locationId, type, name, siteId, holderWorkerId, createdBy: actor.userId };
    let isDefault = type === "depot" && !(await deps.locations.hasDefault(uow));
    if (!(await deps.locations.insert(uow, { ...fields, isDefault }))) {
      // Nothing was written: the id or one of the partial keys was taken meanwhile (§4.14).
      const raced = await deps.locations.find(uow, locationId);
      if (raced !== null) return repeat(raced);
      if (siteId !== null) throw new RefusedError("SITE_HAS_STORE");
      if (holderWorkerId !== null) throw new RefusedError("HOLDER_HAS_VAN");
      // Two first depots at once: this one is not the default.
      isDefault = false;
      if (!(await deps.locations.insert(uow, { ...fields, isDefault }))) {
        return repeat((await deps.locations.find(uow, locationId))!);
      }
    }
    await audit(uow, {
      type: "stockLocationCreated",
      source: "stock_location",
      id: locationId,
      newValue: { type, siteId, holderWorkerId, isDefault },
    });
    return { location: await viewOf(deps, uow, locationId), created: true };
  });
}

const state = (location: Pick<LocationRecord, "holderWorkerId" | "status" | "isDefault">) => ({
  holderWorkerId: location.holderWorkerId,
  status: location.status,
  isDefault: location.isDefault,
});

/** One entry: previous and new for holder, status and default; other fields only named. */
const updated = (
  uow: UnitOfWork,
  before: LocationRecord,
  after: Partial<ReturnType<typeof state>>,
  changed: readonly string[] = [],
) =>
  audit(uow, {
    type: "stockLocationUpdated",
    source: "stock_location",
    id: before.locationId,
    previousValue: state(before),
    newValue: { ...state(before), ...after },
    metadata: { changed },
  });

export async function updateLocation(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  const parse = () => {
      const locationId = parseId("locationId", rawId);
      const sent = fieldsOf(locationChanges, input);
      const name = sent.name === undefined ? undefined : locationName(sent.name)!;
      const holder =
        sent.holderWorkerId === undefined ? undefined : optionalId("holderWorkerId", sent.holderWorkerId);
      return { locationId, name, holder };
  };
  return refusingKeys(
    command(deps, context, "manageLocations", parse, async (uow, actor, { locationId, name, holder }) => {
      const { location } = await lockedInScope(deps, uow, actor, locationId);
      const next = {
        name: name ?? location.name,
        holderWorkerId: holder === undefined ? location.holderWorkerId : holder,
      };
      if (next.name === location.name && next.holderWorkerId === location.holderWorkerId) {
        return viewOf(deps, uow, locationId);
      }
      // The holder is judged only when a new one is named (§4.10).
      if (next.holderWorkerId !== null && next.holderWorkerId !== location.holderWorkerId) {
        checkLocationShape(location.type, location.siteId, next.holderWorkerId);
        await requireLiveWorker(deps, uow, next.holderWorkerId);
        if (
          location.status === "active" &&
          (await deps.locations.hasOtherActiveVan(uow, next.holderWorkerId, locationId))
        ) {
          throw new RefusedError("HOLDER_HAS_VAN");
        }
      }
      await deps.locations.update(uow, locationId, next);
      await updated(uow, location, { holderWorkerId: next.holderWorkerId }, next.name === location.name ? [] : ["name"]);
      return viewOf(deps, uow, locationId);
    }),
  );
}

export async function deactivateLocation(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("locationId", rawId);
  return command(deps, context, "manageLocations", parse, async (uow, actor, locationId) => {
    const { location } = await lockedInScope(deps, uow, actor, locationId);
    if (location.status === "inactive") return viewOf(deps, uow, locationId);
    if (location.isDefault) throw new RefusedError("DEFAULT_LOCATION");
    const held = await deps.levels.stockHeld(uow, locationId);
    if (held !== null) {
      throw new RefusedError("LOCATION_HOLDS_STOCK", undefined, held === "negative" ? "negativeLevel" : undefined);
    }
    await deps.locations.setStatus(uow, locationId, "inactive", location.holderWorkerId);
    await updated(uow, location, { status: "inactive" });
    return viewOf(deps, uow, locationId);
  });
}

export async function reactivateLocation(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("locationId", rawId);
  return refusingKeys(
    command(deps, context, "manageLocations", parse, async (uow, actor, locationId) => {
      const { location, siteArchived } = await lockedInScope(deps, uow, actor, locationId);
      if (location.status === "active") return viewOf(deps, uow, locationId);
      if (siteArchived) throw new RefusedError("SITE_ARCHIVED");
      if (location.siteId !== null && (await deps.locations.hasOtherActiveStore(uow, location.siteId, locationId))) {
        throw new RefusedError("SITE_HAS_STORE");
      }
      let holder = location.holderWorkerId;
      if (holder !== null) {
        if (!isLiveWorker(await deps.users.getUserContext(uow, holder))) holder = null;
        else if (await deps.locations.hasOtherActiveVan(uow, holder, locationId)) {
          throw new RefusedError("HOLDER_HAS_VAN");
        }
      }
      await deps.locations.setStatus(uow, locationId, "active", holder);
      await updated(uow, location, { status: "active", holderWorkerId: holder });
      return viewOf(deps, uow, locationId);
    }),
  );
}

export async function moveDefaultDepot(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("locationId", rawId);
  return command(deps, context, "moveDefaultDepot", parse, async (uow, _actor, locationId) => {
    // The named one too, so that what is read of it here holds until the unit ends.
    await deps.locations.lockDepots(uow, locationId);
    const current = await deps.locations.findDefault(uow);
    if (current?.locationId === locationId) return viewOf(deps, uow, locationId);
    const named = await deps.locations.find(uow, locationId);
    if (named === null) throw new NotFoundError();
    if (named.type !== "depot" || named.status !== "active") throw new RefusedError("NOT_A_DEPOT");
    // The old one is cleared first: the partial unique index is checked at once (§4.5).
    if (current !== null) {
      await deps.locations.setDefault(uow, current.locationId, false);
      await updated(uow, current, { isDefault: false });
    }
    await deps.locations.setDefault(uow, locationId, true);
    await updated(uow, named, { isDefault: true });
    return viewOf(deps, uow, locationId);
  });
}

export async function getLocation(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("locationId", rawId);
  return query(deps, context, "seeStock", parse, (uow, _actor, locationId) => viewOf(deps, uow, locationId));
}

export async function listLocations(deps: InventoryDependencies, context: ExecutionContext, raw: Record<string, unknown>) {
  const parse = () => {
    const { type, status } = fieldsOf(locationQuery, raw);
    const filter = {
      type: type === undefined ? undefined : parseLocationType(type),
      status: status === undefined ? undefined : parseCode("status", status, LOCATION_STATUSES),
    };
    return { filter, ...pageOf(raw, timeCursor) };
  };
  return query(deps, context, "seeStock", parse, async (uow, _actor, { filter, limit, after }) => {
    const rows = await deps.locations.list(uow, filter, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.locationId }));
    return { ...page, data: await locationViews(deps, uow, page.data) };
  });
}
