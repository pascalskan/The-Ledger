import type { ItemFields, ItemStatus, StockCategory } from "./item";
import type { LocationStatus, LocationType } from "./location";
import type { MovementKind, PersonMovementKind } from "./movement";
import type { RequestStatus } from "./request";

// What the use cases ask of storage. `U` is the platform's unit of work, which this layer may not name.
// Every method answers for the company of the unit's context only. A `position` is a timestamp as text
// to the microsecond, for a cursor. No repository but the cost repository reads a cost table.

export type RowLock = "share" | "no_key_update";

export interface Positioned {
  readonly position: string;
}

export interface TimePosition {
  readonly at: string;
  readonly id: string;
}

export interface PairPosition {
  readonly first: string;
  readonly second: string;
}

export interface ItemRecord extends ItemFields, Positioned {
  readonly itemId: string;
  readonly unit: string;
  readonly status: ItemStatus;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export interface NewItem extends ItemFields {
  readonly itemId: string;
  readonly unit: string;
  readonly createdBy: string;
}

/** What a worker is given of an item: no level, threshold or money (§4.11). */
export interface CatalogueRecord extends Positioned {
  readonly itemId: string;
  readonly name: string;
  readonly sku: string | null;
  readonly category: StockCategory;
  readonly unit: string;
  readonly status: ItemStatus;
}

export interface ItemRepository<U> {
  /** False when the id is taken. */
  insert(uow: U, item: NewItem): Promise<boolean>;
  lock(uow: U, itemId: string, strength: RowLock): Promise<boolean>;
  find(uow: U, itemId: string): Promise<ItemRecord | null>;
  readByIds(uow: U, itemIds: readonly string[]): Promise<ItemRecord[]>;
  update(uow: U, itemId: string, fields: ItemFields): Promise<void>;
  discontinue(uow: U, itemId: string, by: string): Promise<void>;
  list(uow: U, filter: { readonly status?: ItemStatus }, after: TimePosition | null, limit: number): Promise<ItemRecord[]>;
  /** With ids, those whatever their status; without, the active ones. */
  catalogue(uow: U, ids: readonly string[] | null, after: TimePosition | null, limit: number): Promise<CatalogueRecord[]>;
}

export interface LocationRecord extends Positioned {
  readonly locationId: string;
  readonly type: LocationType;
  readonly name: string;
  readonly siteId: string | null;
  readonly holderWorkerId: string | null;
  readonly isDefault: boolean;
  readonly status: LocationStatus;
  readonly createdBy: string;
}

export interface NewLocation {
  readonly locationId: string;
  readonly type: LocationType;
  readonly name: string;
  readonly siteId: string | null;
  readonly holderWorkerId: string | null;
  readonly isDefault: boolean;
  readonly createdBy: string;
}

export interface LocationRepository<U> {
  /** False when the id, or a partial key (site store, van holder, default), is taken. */
  insert(uow: U, location: NewLocation): Promise<boolean>;
  lock(uow: U, locationId: string, strength: RowLock): Promise<boolean>;
  find(uow: U, locationId: string): Promise<LocationRecord | null>;
  readByIds(uow: U, locationIds: readonly string[]): Promise<LocationRecord[]>;
  update(uow: U, locationId: string, fields: { readonly name: string; readonly holderWorkerId: string | null }): Promise<void>;
  setStatus(uow: U, locationId: string, status: LocationStatus, holderWorkerId: string | null): Promise<void>;
  setDefault(uow: U, locationId: string, isDefault: boolean): Promise<void>;
  hasDefault(uow: U): Promise<boolean>;
  findDefault(uow: U): Promise<LocationRecord | null>;
  /** Every active depot and the named place, whatever it is by now: `NKU`, together, in ascending id. */
  lockDepots(uow: U, namedId: string): Promise<void>;
  hasOtherActiveStore(uow: U, siteId: string, locationId: string): Promise<boolean>;
  hasOtherActiveVan(uow: U, holderWorkerId: string, locationId: string): Promise<boolean>;
  list(
    uow: U,
    filter: { readonly type?: LocationType; readonly status?: LocationStatus },
    after: TimePosition | null,
    limit: number,
  ): Promise<LocationRecord[]>;
  listSiteIds(uow: U): Promise<string[]>;
  /** The active places a line may be drawn from unnamed: the site's store, the worker's van, the default depot. */
  listUsagePlaces(uow: U, siteId: string | null, workerId: string): Promise<LocationRecord[]>;
  /** Site stores holding a level that is not 0, by site and location. */
  listStoresWithStock(uow: U, after: PairPosition | null, limit: number): Promise<LocationRecord[]>;
  /** Active vans with a holder, by holder and location. */
  listHeldVans(uow: U, after: PairPosition | null, limit: number): Promise<LocationRecord[]>;
}

export interface LevelRecord {
  readonly itemId: string;
  readonly itemName: string;
  readonly unit: string;
  readonly itemActive: boolean;
  readonly threshold: number | null;
  readonly locationId: string;
  readonly locationName: string;
  readonly locationStatus: LocationStatus;
  readonly siteId: string | null;
  readonly quantity: string;
  readonly updatedAt: Date;
}

export interface LevelRepository<U> {
  /** `FOR NO KEY UPDATE`; a place that never held the item has no row and reads as null. */
  lock(uow: U, itemId: string, locationId: string): Promise<string | null>;
  read(uow: U, itemId: string, locationId: string): Promise<string | null>;
  /** What a location still holds: a level below 0 is named before one above it. Null where every level is 0. */
  stockHeld(uow: U, locationId: string): Promise<"negative" | "positive" | null>;
  /** Each item's levels at every place, summed; an item with no level is left out. */
  totalsOf(uow: U, itemIds: readonly string[]): Promise<Map<string, string>>;
  /** Which of the items each of the places holds above 0. */
  listStocked(
    uow: U,
    itemIds: readonly string[],
    locationIds: readonly string[],
  ): Promise<{ readonly itemId: string; readonly locationId: string }[]>;
  listByItem(uow: U, itemId: string, afterLocationId: string | null, limit: number): Promise<LevelRecord[]>;
  listByLocation(uow: U, locationId: string, afterItemId: string | null, limit: number): Promise<LevelRecord[]>;
  listNegative(uow: U, after: PairPosition | null, limit: number): Promise<LevelRecord[]>;
  listBelowThreshold(
    uow: U,
    archivedSiteIds: readonly string[],
    after: PairPosition | null,
    limit: number,
  ): Promise<LevelRecord[]>;
  listAtInactive(uow: U, after: PairPosition | null, limit: number): Promise<LevelRecord[]>;
}

export interface MovementRecord extends Positioned {
  readonly movementId: string;
  readonly kind: MovementKind;
  readonly itemId: string;
  readonly locationId: string;
  /** Signed. */
  readonly quantity: string;
  readonly transferId: string | null;
  readonly note: string | null;
  readonly recordedBy: string | null;
  readonly recordedAt: Date;
  readonly jobId: string | null;
  readonly workerId: string | null;
  readonly submissionId: string | null;
  readonly writeOffRequestId: string | null;
  readonly requestedBy: string | null;
}

/** A person's movement: usage is only the subscriber's. */
export interface NewMovement {
  readonly movementId: string;
  readonly kind: PersonMovementKind;
  readonly itemId: string;
  readonly locationId: string;
  readonly quantity: string;
  readonly transferId: string | null;
  readonly note: string | null;
  readonly recordedBy: string;
  readonly writeOffRequestId: string | null;
  readonly requestedBy: string | null;
}

export interface MovementFilter {
  readonly itemId?: string;
  readonly locationId?: string;
  readonly jobId?: string;
  readonly people?: boolean;
}

export interface MovementRepository<U> {
  /** One statement, in the order given; the number of rows written, taken ids skipped. */
  insert(uow: U, movements: readonly NewMovement[]): Promise<number>;
  find(uow: U, movementId: string): Promise<MovementRecord | null>;
  findTransfer(uow: U, transferId: string): Promise<MovementRecord[]>;
  list(uow: U, filter: MovementFilter, after: TimePosition | null, limit: number): Promise<MovementRecord[]>;
  /** The write-offs made by approving those requests, by request id. */
  movementsOfRequests(uow: U, requestIds: readonly string[]): Promise<Map<string, string>>;
  /** The newest write-offs of an item at a place from a time on. */
  recentWriteOffs(uow: U, itemId: string, locationId: string, from: Date, limit: number): Promise<MovementRecord[]>;
}

export interface CostRecord extends Positioned {
  readonly costId: string;
  readonly itemId: string;
  readonly unitCost: string;
  readonly currency: string;
  readonly setBy: string;
  readonly setAt: Date;
}

export interface PriceChangeRecord extends CostRecord {
  readonly itemName: string;
  readonly previous: CostRecord | null;
}

export interface MovementCost {
  readonly unitCost: string;
  readonly currency: string;
}

export interface CostRepository<U> {
  insertItemCost(
    uow: U,
    cost: { readonly costId: string; readonly itemId: string; readonly unitCost: string; readonly setBy: string },
  ): Promise<void>;
  /** The cost in force of each item: the newest row. */
  costsInForce(uow: U, itemIds: readonly string[]): Promise<Map<string, CostRecord>>;
  history(uow: U, itemId: string, after: TimePosition | null, limit: number): Promise<CostRecord[]>;
  recentChanges(uow: U, after: TimePosition | null, limit: number): Promise<PriceChangeRecord[]>;
  insertMovementCost(uow: U, movementId: string, unitCost: string): Promise<void>;
  movementCosts(uow: U, movementIds: readonly string[]): Promise<Map<string, MovementCost>>;
}

export interface WriteOffRequestRecord extends Positioned {
  readonly requestId: string;
  readonly itemId: string;
  readonly locationId: string;
  readonly quantity: string;
  readonly reason: string;
  readonly requestedBy: string;
  readonly requestedAt: Date;
  readonly status: RequestStatus;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
}

export interface WriteOffRequestRepository<U> {
  /** False when the id is taken, or one of theirs is already waiting for these goods. */
  insert(
    uow: U,
    request: {
      readonly requestId: string;
      readonly itemId: string;
      readonly locationId: string;
      readonly quantity: string;
      readonly reason: string;
      readonly requestedBy: string;
    },
  ): Promise<boolean>;
  lock(uow: U, requestId: string): Promise<boolean>;
  /** `requestedBy` null: anyone's. */
  find(uow: U, requestId: string, requestedBy: string | null): Promise<WriteOffRequestRecord | null>;
  list(
    uow: U,
    filter: { readonly status?: RequestStatus; readonly requestedBy: string | null },
    after: TimePosition | null,
    limit: number,
  ): Promise<WriteOffRequestRecord[]>;
  decide(
    uow: U,
    requestId: string,
    decision: { readonly status: RequestStatus; readonly decidedBy: string; readonly note: string | null },
  ): Promise<void>;
  hasPending(uow: U, requestedBy: string, itemId: string, locationId: string): Promise<boolean>;
  /** The other waiting requests for the same goods, newest first. */
  otherPending(
    uow: U,
    itemId: string,
    locationId: string,
    exceptRequestId: string,
    limit: number,
  ): Promise<WriteOffRequestRecord[]>;
  /** The database's clock, which stamps `requested_at`. */
  readClock(uow: U): Promise<Date>;
  /** When that account asked, from `since` on and after `after` (a limit lift). */
  requestTimes(uow: U, requestedBy: string, since: Date, after: Date | null): Promise<Date[]>;
}
