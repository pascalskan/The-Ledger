import { definePort, type UnitOfWork } from "../../../platform";

// What the module needs of the stock catalogue and the asset register, which Phase 4a builds (§4.6).
// No method returns money. An unknown id, or another company's, is absent from an answer.

export interface ResolvedStock {
  readonly id: string;
  readonly unit: string;
  readonly active: boolean;
}

export interface ResolvedAsset {
  readonly id: string;
  readonly active: boolean;
}

export interface UsageQuery {
  readonly jobId: string;
  readonly workerId: string;
  /** The shift's start and end. */
  readonly from: Date;
  readonly to: Date;
  readonly stockItemIds: readonly string[];
  readonly assetIds: readonly string[];
}

export interface DescribedUsage {
  readonly stock: readonly {
    readonly id: string;
    readonly name: string;
    readonly unit: string;
    readonly status: "active" | "discontinued";
  }[];
  readonly assets: readonly {
    readonly id: string;
    readonly name: string;
    readonly status: "available" | "assigned" | "maintenance" | "retired";
    readonly assignment: "here" | "elsewhere" | "none";
  }[];
}

export interface StockLocationSuggestion {
  readonly stockItemId: string;
  readonly locationId: string;
  readonly name: string;
}

/** The places a reviewer named by hand, and who named them (D-45). */
export interface NamedLocations {
  readonly jobId: string;
  readonly actor: { readonly userId: string; readonly role: "ceo" | "pm" };
  readonly lines: readonly { readonly lineNo: number; readonly locationId: string }[];
}

/** Every line whose place the actor may not name. */
export interface NamedLocationRefusal {
  readonly code: "LOCATION_NOT_ALLOWED";
  readonly lineNos: readonly number[];
}

export interface UsageCatalogue {
  resolveStock(uow: UnitOfWork, ids: readonly string[]): Promise<readonly ResolvedStock[]>;
  resolveAssets(uow: UnitOfWork, ids: readonly string[]): Promise<readonly ResolvedAsset[]>;
  describeUsage(uow: UnitOfWork, query: UsageQuery): Promise<DescribedUsage>;
  suggestStockLocations(
    uow: UnitOfWork,
    query: { readonly jobId: string; readonly workerId: string; readonly stockItemIds: readonly string[] },
  ): Promise<readonly StockLocationSuggestion[]>;
  /** Null when every place may be named. An id that is not the company's is not listed. */
  judgeNamedLocations(uow: UnitOfWork, query: NamedLocations): Promise<NamedLocationRefusal | null>;
}

/** Phase 4a's Inventory implements it. Every role sends reports, so it is open to them all. */
export const usageCataloguePort = definePort<UsageCatalogue>("review_centre.usageCatalogue");
