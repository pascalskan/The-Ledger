import type { UnitOfWork } from "../../../platform";
import type { NameReads } from "../domain/name-repository";
import { idsAsked } from "./usage-catalogue";

// The names of what approved usage names (Phase 5 spec §4.12), as they are now, for Financial
// Normalization. By set, in the caller's unit and for its company; one statement for each kind asked,
// none for an empty one. What is unknown, or another company's, is left out.

export interface UsageNamesAsked {
  readonly stockItemIds: readonly string[];
  readonly assetIds: readonly string[];
  readonly locationIds: readonly string[];
}

/** Each a map from an id to its name. */
export interface UsageNames {
  readonly stockItems: ReadonlyMap<string, string>;
  readonly assets: ReadonlyMap<string, string>;
  readonly locations: ReadonlyMap<string, string>;
}

export async function usageNames(
  reads: NameReads<UnitOfWork>,
  uow: UnitOfWork,
  asked: UsageNamesAsked,
): Promise<UsageNames> {
  // `idsAsked` refuses more than 200 of a kind.
  const [itemIds, assetIds, locationIds] = [
    idsAsked(asked.stockItemIds),
    idsAsked(asked.assetIds),
    idsAsked(asked.locationIds),
  ];
  const byId = async (ids: readonly string[], read: NameReads<UnitOfWork>["assets"]) =>
    new Map((ids.length === 0 ? [] : await read(uow, ids)).map((row) => [row.id, row.name]));
  return {
    stockItems: await byId(itemIds, reads.stockItems),
    assets: await byId(assetIds, reads.assets),
    locations: await byId(locationIds, reads.locations),
  };
}
