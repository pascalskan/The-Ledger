import {
  buildPage,
  encodeCursor,
  MAX_LIMIT,
  NotFoundError,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { isLiveWorker } from "../domain/access-policy";
import { InvalidValueError } from "../domain/errors";
import { parseId } from "../domain/ids";
import type { LocationRecord, PairPosition, PriceChangeRecord } from "../domain/repositories";
import { query, type InventoryDependencies } from "./context";
import { catalogueQuery, fieldsOf, idCursor, pageOf, pageQuery, pairCursor, timeCursor } from "./inputs";
import { personRefs, userContexts } from "./people";
import { archivedSites, levelViews, locationViews } from "./views";

// Q4a-04, 06, 07 and 11.

/** The most ids a report's catalogue is asked for at once (§6.1). */
const CATALOGUE_IDS = 50;

export async function listItemLevels(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    const itemId = parseId("itemId", rawId);
    fieldsOf(pageQuery, raw);
    return { itemId, ...pageOf(raw, idCursor) };
  };
  return query(deps, context, "seeStock", parse, async (uow, _actor, { itemId, limit, after }) => {
    if ((await deps.items.find(uow, itemId)) === null) throw new NotFoundError();
    const rows = await deps.levels.listByItem(uow, itemId, after?.id ?? null, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ id: row.locationId }));
    return { ...page, data: await levelViews(deps, uow, page.data) };
  });
}

export async function listLocationLevels(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    const locationId = parseId("locationId", rawId);
    fieldsOf(pageQuery, raw);
    return { locationId, ...pageOf(raw, idCursor) };
  };
  return query(deps, context, "seeStock", parse, async (uow, _actor, { locationId, limit, after }) => {
    if ((await deps.locations.find(uow, locationId)) === null) throw new NotFoundError();
    const rows = await deps.levels.listByLocation(uow, locationId, after?.id ?? null, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ id: row.itemId }));
    return { ...page, data: await levelViews(deps, uow, page.data) };
  });
}

export async function listPriceChanges(
  deps: InventoryDependencies,
  context: ExecutionContext,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    fieldsOf(pageQuery, raw);
    return pageOf(raw, timeCursor);
  };
  return query(deps, context, "seePriceChanges", parse, async (uow, _actor, { limit, after }) => {
    const rows = await deps.costs.recentChanges(uow, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.costId }));
    const person = await personRefs(
      deps.users,
      uow,
      page.data.flatMap((row) => [row.setBy, row.previous?.setBy ?? null]),
    );
    const costRow = (row: Omit<PriceChangeRecord, "itemName" | "previous">) => ({
      id: row.costId,
      unitCost: row.unitCost,
      currency: row.currency,
      setBy: person(row.setBy),
      setAt: row.setAt,
    });
    return {
      ...page,
      data: page.data.map((row) => ({
        ...costRow(row),
        itemId: row.itemId,
        itemName: row.itemName,
        previous: row.previous === null ? null : costRow(row.previous),
      })),
    };
  });
}

export const ATTENTION_LISTS = [
  "negative",
  "below-threshold",
  "archived-site-stores",
  "holder-inactive-vans",
  "inactive-locations",
] as const;
export type AttentionList = (typeof ATTENTION_LISTS)[number];

/**
 * A list that depends on another module's status: batches are read until one more row than asked
 * matches or the rows end, and the cursor is the last row returned (§4.10).
 */
async function matching(
  limit: number,
  after: PairPosition | null,
  read: (after: PairPosition | null, limit: number) => Promise<LocationRecord[]>,
  keep: (rows: readonly LocationRecord[]) => Promise<LocationRecord[]>,
  keyOf: (row: LocationRecord) => PairPosition,
): Promise<Page<LocationRecord>> {
  const found: LocationRecord[] = [];
  let position = after;
  while (found.length <= limit) {
    const batch = await read(position, MAX_LIMIT);
    found.push(...(await keep(batch)));
    if (batch.length < MAX_LIMIT) break;
    position = keyOf(batch[batch.length - 1]!);
  }
  const data = found.slice(0, limit);
  const hasMore = found.length > limit;
  return {
    data,
    pagination: {
      nextCursor: hasMore ? encodeCursor({ ...keyOf(data[data.length - 1]!) }) : null,
      hasMore,
      limit,
    },
  };
}

async function archivedStores(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  limit: number,
  after: PairPosition | null,
) {
  return matching(
    limit,
    after,
    (position, size) => deps.locations.listStoresWithStock(uow, position, size),
    async (rows) => {
      const archived = await archivedSites(deps, uow, rows.map((row) => row.siteId));
      return rows.filter((row) => archived.has(row.siteId!));
    },
    (row) => ({ first: row.siteId!, second: row.locationId }),
  );
}

async function unheldVans(deps: InventoryDependencies, uow: UnitOfWork, limit: number, after: PairPosition | null) {
  return matching(
    limit,
    after,
    (position, size) => deps.locations.listHeldVans(uow, position, size),
    async (rows) => {
      const holders = await userContexts(deps.users, uow, rows.map((row) => row.holderWorkerId!));
      return rows.filter((row) => !isLiveWorker(holders.get(row.holderWorkerId!)));
    },
    (row) => ({ first: row.holderWorkerId!, second: row.locationId }),
  );
}

export async function listAttention(
  deps: InventoryDependencies,
  context: ExecutionContext,
  list: AttentionList,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    fieldsOf(pageQuery, raw);
    return pageOf(raw, pairCursor);
  };
  return query(deps, context, "seeStock", parse, async (uow, _actor, { limit, after }) => {
    if (list === "archived-site-stores" || list === "holder-inactive-vans") {
      const page = await (list === "archived-site-stores" ? archivedStores : unheldVans)(deps, uow, limit, after);
      return { list: "locations" as const, pagination: page.pagination, data: await locationViews(deps, uow, page.data) };
    }
    let rows;
    if (list === "negative") rows = await deps.levels.listNegative(uow, after, limit + 1);
    else if (list === "inactive-locations") rows = await deps.levels.listAtInactive(uow, after, limit + 1);
    else {
      const archived = await archivedSites(deps, uow, await deps.locations.listSiteIds(uow));
      rows = await deps.levels.listBelowThreshold(uow, [...archived], after, limit + 1);
    }
    const page = buildPage(rows, limit, (row) => ({ first: row.locationId, second: row.itemId }));
    return { list: "levels" as const, pagination: page.pagination, data: await levelViews(deps, uow, page.data) };
  });
}

export async function listCatalogue(
  deps: InventoryDependencies,
  context: ExecutionContext,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    const sent = fieldsOf(catalogueQuery, raw).ids;
    let ids: string[] | null = null;
    if (sent !== undefined) {
      const listed = [sent].flat().flatMap((part) => part.split(","));
      if (listed.length > CATALOGUE_IDS) {
        throw new InvalidValueError("ids", "too_long", `Name at most ${CATALOGUE_IDS} items.`);
      }
      ids = listed.map((id) => parseId("ids", id));
    }
    return { ids, ...pageOf(raw, timeCursor) };
  };
  return query(deps, context, "useReportCatalogue", parse, async (uow, _actor, { ids, limit, after }) => {
    const rows = await deps.items.catalogue(uow, ids, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.itemId }));
    return {
      ...page,
      data: page.data.map((row) => ({
        itemId: row.itemId,
        name: row.name,
        sku: row.sku,
        category: row.category,
        unit: row.unit,
        active: row.status === "active",
      })),
    };
  });
}
