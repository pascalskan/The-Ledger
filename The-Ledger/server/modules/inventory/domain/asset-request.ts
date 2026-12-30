import type { AssetType, CostModel } from "./asset";
import { RefusedError } from "./errors";

// What a manager asks the CEO for about equipment (§3.14, §4.17). The states and the decision rule
// are `request.ts`'s.

export const ASSET_REQUEST_KINDS = ["new_asset", "rate", "purchase_cost"] as const;
export type AssetRequestKind = (typeof ASSET_REQUEST_KINDS)[number];

export interface AssetAsked {
  readonly requestedBy: string;
  readonly kind: AssetRequestKind;
  /** The asset a rate or purchase cost is about; null for a new one. */
  readonly assetId: string | null;
  readonly name: string | null;
  readonly type: AssetType | null;
  readonly description: string | null;
  readonly serialNumber: string | null;
  readonly purchaseDate: string | null;
  readonly locationId: string | null;
  readonly costModel: CostModel | null;
  readonly costRate: string | null;
  readonly purchaseCost: string | null;
  readonly againstRateId: string | null;
  readonly againstPurchaseCostId: string | null;
}

const ASKED = [
  "requestedBy",
  "kind",
  "name",
  "type",
  "description",
  "serialNumber",
  "purchaseDate",
  "locationId",
  "costModel",
  "costRate",
  "purchaseCost",
  "againstRateId",
  "againstPurchaseCostId",
] as const satisfies readonly (keyof AssetAsked)[];

/**
 * A repeated ask: the same person and the same asked values (§4.14). A new asset's row holds no asset
 * until it is approved, so the asset is compared for the other two kinds only.
 */
export function requireSameAssetAsk(found: AssetAsked, sent: AssetAsked): void {
  const same =
    ASKED.every((field) => found[field] === sent[field]) &&
    (sent.kind === "new_asset" || found.assetId === sent.assetId);
  if (!same) throw new RefusedError("ID_IN_USE");
}
