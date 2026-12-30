// The audit entry types and event types this module owns (§7, §8). The use cases name them from here,
// so a type cannot be written that was not registered. Nothing of part 4a.1 is about a job.

interface Registration {
  readonly type: string;
  readonly jobRequired: boolean;
}

const free = <Type extends string>(type: Type) => ({ type, jobRequired: false }) as const;

export const AUDIT_CATALOGUE = {
  stockItemCreated: free("stock_item_created"),
  stockItemUpdated: free("stock_item_updated"),
  stockItemCostChanged: free("stock_item_cost_changed"),
  stockItemDiscontinued: free("stock_item_discontinued"),
  stockLocationCreated: free("stock_location_created"),
  stockLocationUpdated: free("stock_location_updated"),
  stockReplenishmentRecorded: free("stock_replenishment_recorded"),
  stockTransferRecorded: free("stock_transfer_recorded"),
  stockWriteOffApproved: free("stock_writeoff_approved"),
  stockWriteOffRequested: free("stock_writeoff_requested"),
  stockWriteOffDeclined: free("stock_writeoff_declined"),
  stockWriteOffWithdrawn: free("stock_writeoff_withdrawn"),
  stockLowAlertTriggered: free("stock_low_alert_triggered"),
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  stockLevelUpdated: free("StockLevelUpdated"),
  stockReplenishmentRecorded: free("StockReplenishmentRecorded"),
  stockWriteOffApproved: free("StockWriteOffApproved"),
  stockLowAlertTriggered: free("StockLowAlertTriggered"),
} as const satisfies Record<string, Registration>;

type Names<Catalogue extends Record<string, Registration>> = {
  readonly [Key in keyof Catalogue]: Catalogue[Key]["type"];
};

const namesOf = <Catalogue extends Record<string, Registration>>(catalogue: Catalogue) =>
  Object.fromEntries(Object.entries(catalogue).map(([key, { type }]) => [key, type])) as Names<Catalogue>;

export const AUDIT_TYPES = namesOf(AUDIT_CATALOGUE);
export const EVENT_TYPES = namesOf(EVENT_CATALOGUE);
