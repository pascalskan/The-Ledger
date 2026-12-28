import type { UnitOfWork } from "../../../platform";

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

export interface UsageCatalogue {
  resolveStock(uow: UnitOfWork, ids: readonly string[]): Promise<readonly ResolvedStock[]>;
  resolveAssets(uow: UnitOfWork, ids: readonly string[]): Promise<readonly ResolvedAsset[]>;
  describeUsage(uow: UnitOfWork, query: UsageQuery): Promise<DescribedUsage>;
  suggestStockLocations(
    uow: UnitOfWork,
    query: { readonly jobId: string; readonly workerId: string; readonly stockItemIds: readonly string[] },
  ): Promise<readonly StockLocationSuggestion[]>;
}

/** Without a catalogue no id is known, so every line is refused; a report without lines is accepted. */
export const noUsageCatalogue: UsageCatalogue = Object.freeze({
  resolveStock: async () => [],
  resolveAssets: async () => [],
  describeUsage: async () => ({ stock: [], assets: [] }),
  suggestStockLocations: async () => [],
});
