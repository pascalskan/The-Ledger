import { ForbiddenError, type UnitOfWork } from "../../../platform";
import { may } from "../domain/access-policy";
import type { AssetCostRepository, AssetRepository } from "../domain/asset-repositories";
import type { CostModel } from "../domain/asset";
import { RefusedError } from "../domain/errors";
import { isUuid } from "../domain/ids";
import type { CostRepository, ItemRepository } from "../domain/repositories";
import { idsAsked } from "./usage-catalogue";
import { readPlaces, type PlaceReads } from "./usage-places";

// F4a-4, `priceUsage`, for Financial Normalization alone (§4.6). It reads money, so it takes no part
// in the catalogue port. It takes no actor, never asks D-45, and writes and locks nothing.

export interface PricingReads extends PlaceReads {
  readonly items: ItemRepository<UnitOfWork>;
  readonly costs: CostRepository<UnitOfWork>;
  readonly assets: AssetRepository<UnitOfWork>;
  readonly assetCosts: AssetCostRepository<UnitOfWork>;
}

export interface UsageToPrice {
  readonly jobId: string;
  /** The person whose work the report is. */
  readonly workerId: string;
  readonly stock: readonly {
    readonly lineNo: number;
    readonly stockItemId: string;
    /** The reviewer's override. */
    readonly locationId?: string | null;
  }[];
  readonly assets: readonly { readonly lineNo: number; readonly assetId: string }[];
}

export interface PricedUsage {
  readonly stock: readonly {
    readonly lineNo: number;
    readonly locationId: string;
    readonly locationName: string;
    readonly unit: string;
    /** Decimal text, the cost in force now. */
    readonly unitCost: string;
    readonly currency: string;
  }[];
  readonly assets: readonly {
    readonly lineNo: number;
    readonly costModel: CostModel;
    readonly costRate: string;
    readonly currency: string;
  }[];
}

/** A line of a report names what its keys hold, so a miss here is a fault of the caller. */
function known<T>(found: T | undefined, what: string): T {
  if (found === undefined) throw new Error(`priceUsage: no ${what} for a line`);
  return found;
}

export async function priceUsageLines(deps: PricingReads, uow: UnitOfWork, query: UsageToPrice): Promise<PricedUsage> {
  const { actor, causation } = uow.context;
  if (actor.kind !== "user" || causation !== null || !may(actor.role, "priceUsage")) throw new ForbiddenError();

  const itemIds = idsAsked(query.stock.map((line) => line.stockItemId));
  const assetIds = idsAsked(query.assets.map((line) => line.assetId));
  const stock = [];
  if (query.stock.length > 0) {
    const named = query.stock.flatMap((line) => (line.locationId == null ? [] : [line.locationId]));
    const places = await readPlaces(
      deps,
      uow,
      { jobId: query.jobId, workerId: query.workerId, itemIds },
      idsAsked(named),
    );
    // Every override is judged before any is refused, and before a cost is read.
    const chosen = query.stock.map((line) => {
      const override = line.locationId ?? null;
      const place =
        override === null
          ? places.drawnFrom(line.stockItemId.toLowerCase())
          : isUuid(override)
            ? places.usable(override.toLowerCase())
            : null;
      return { line, override, place };
    });
    const refused = chosen.filter(({ override, place }) => override !== null && place === null);
    if (refused.length > 0) {
      throw new RefusedError("LOCATION_NOT_AVAILABLE", { lineNos: refused.map(({ line }) => line.lineNo) });
    }
    const items = new Map((await deps.items.readByIds(uow, itemIds)).map((item) => [item.itemId, item]));
    const costs = await deps.costs.costsInForce(uow, itemIds);
    for (const { line, place } of chosen) {
      const at = known(place ?? undefined, "default depot");
      const id = line.stockItemId.toLowerCase();
      const cost = known(costs.get(id), "unit cost");
      stock.push({
        lineNo: line.lineNo,
        locationId: at.locationId,
        locationName: at.name,
        unit: known(items.get(id), "stock item").unit,
        unitCost: cost.unitCost,
        currency: cost.currency,
      });
    }
  }
  const rates = await deps.assetCosts.ratesInForce(uow, assetIds);
  const assets = query.assets.map((line) => {
    const rate = known(rates.get(line.assetId.toLowerCase()), "rate");
    return { lineNo: line.lineNo, costModel: rate.costModel, costRate: rate.costRate, currency: rate.currency };
  });
  return { stock, assets };
}
