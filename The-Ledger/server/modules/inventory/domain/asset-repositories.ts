import type { AssetFields, AssetStatus, AssetType, CostModel, EndReason, Target, TargetType } from "./asset";
import type { AssetAsked, AssetRequestKind } from "./asset-request";
import type { Positioned, PairPosition, RowLock, TimePosition } from "./repositories";
import type { RequestStatus } from "./request";

// What the equipment use cases ask of storage, as `repositories.ts` does for stock. Only the asset cost
// repository reads a cost table, and only the asset request repository the asset requests.

export interface AssetRecord extends AssetFields, Positioned {
  readonly assetId: string;
  readonly status: AssetStatus;
  readonly createdBy: string;
}

export interface CatalogueAssetRecord extends Positioned {
  readonly assetId: string;
  readonly name: string;
  readonly type: AssetType;
  readonly serialNumber: string | null;
  readonly status: AssetStatus;
  /** The asker holds it by an open worker assignment. */
  readonly mine: boolean;
}

export interface TargetFilter {
  readonly type: TargetType;
  readonly id: string;
}

export interface AssetRepository<U> {
  /** False when the id is taken. */
  insert(uow: U, asset: AssetFields & { readonly assetId: string; readonly createdBy: string }): Promise<boolean>;
  lock(uow: U, assetId: string, strength: RowLock): Promise<boolean>;
  find(uow: U, assetId: string): Promise<AssetRecord | null>;
  readByIds(uow: U, assetIds: readonly string[]): Promise<AssetRecord[]>;
  update(uow: U, assetId: string, fields: AssetFields): Promise<void>;
  setStatus(uow: U, assetId: string, status: Exclude<AssetStatus, "retired">): Promise<void>;
  retire(uow: U, assetId: string, by: string): Promise<void>;
  list(uow: U, filter: { readonly status?: AssetStatus }, after: TimePosition | null, limit: number): Promise<AssetRecord[]>;
  /** Those with an open assignment to the target, by asset id. */
  listByTarget(
    uow: U,
    target: TargetFilter,
    status: AssetStatus | undefined,
    afterAssetId: string | null,
    limit: number,
  ): Promise<AssetRecord[]>;
  /** With ids, those whatever their status; without, those neither retired nor in maintenance. */
  catalogue(
    uow: U,
    userId: string,
    ids: readonly string[] | null,
    after: TimePosition | null,
    limit: number,
  ): Promise<CatalogueAssetRecord[]>;
}

export interface AssignmentRecord extends Target, Positioned {
  readonly assignmentId: string;
  readonly assetId: string;
  readonly assignedBy: string;
  readonly assignedAt: Date;
  readonly endedAt: Date | null;
  readonly endedBy: string | null;
  readonly endReason: EndReason | null;
}

export interface NewAssignment extends Target {
  readonly assignmentId: string;
  readonly assetId: string;
  readonly assignedBy: string;
}

export interface AssignmentRepository<U> {
  /** False when the id is taken, or the asset has an open assignment. */
  insert(uow: U, assignment: NewAssignment): Promise<boolean>;
  find(uow: U, assignmentId: string): Promise<AssignmentRecord | null>;
  readByIds(uow: U, assignmentIds: readonly string[]): Promise<AssignmentRecord[]>;
  /** The open assignment of each, by asset id. */
  openOf(uow: U, assetIds: readonly string[]): Promise<Map<string, AssignmentRecord>>;
  end(uow: U, assignmentId: string, by: string, reason: EndReason): Promise<void>;
  /** Those of the assets that are open now or were open at any moment of `[from, to]`. */
  listTouching(uow: U, assetIds: readonly string[], from: Date, to: Date): Promise<AssignmentRecord[]>;
  history(uow: U, assetId: string, after: TimePosition | null, limit: number): Promise<AssignmentRecord[]>;
  /** The ids of the open assignments to one job, by asset id. */
  listOpenOnJob(uow: U, jobId: string): Promise<string[]>;
  /** Open assignments of one type, by target id then asset id. */
  listOpen(uow: U, type: TargetType, after: PairPosition | null, limit: number): Promise<AssignmentRecord[]>;
}

export interface MaintenanceRecord extends Positioned {
  readonly maintenanceId: string;
  readonly assetId: string;
  readonly startedAt: Date;
  readonly startedBy: string;
  readonly endedAssignmentId: string | null;
  readonly notes: string | null;
  readonly completedAt: Date | null;
  readonly completedBy: string | null;
  readonly completionNotes: string | null;
}

export interface MaintenanceRepository<U> {
  /** False when the id is taken, or the asset has an open record. */
  insert(
    uow: U,
    record: {
      readonly maintenanceId: string;
      readonly assetId: string;
      readonly startedBy: string;
      readonly endedAssignmentId: string | null;
      readonly notes: string | null;
    },
  ): Promise<boolean>;
  find(uow: U, maintenanceId: string): Promise<MaintenanceRecord | null>;
  openOf(uow: U, assetIds: readonly string[]): Promise<Map<string, MaintenanceRecord>>;
  complete(uow: U, maintenanceId: string, by: string, notes: string | null): Promise<void>;
  history(uow: U, assetId: string, after: TimePosition | null, limit: number): Promise<MaintenanceRecord[]>;
}

export interface UsageRecord extends Positioned {
  readonly equipmentRecordId: string;
  readonly jobId: string;
  readonly workerId: string;
  readonly submissionId: string;
  readonly durationMinutes: number;
  readonly recordedAt: Date;
}

export interface UsageRepository<U> {
  history(uow: U, assetId: string, after: TimePosition | null, limit: number): Promise<UsageRecord[]>;
}

export interface RateRecord extends Positioned {
  readonly rateId: string;
  readonly assetId: string;
  readonly costModel: CostModel;
  readonly costRate: string;
  readonly currency: string;
  readonly setBy: string;
  readonly setAt: Date;
}

export interface RateChangeRecord extends RateRecord {
  readonly assetName: string;
  readonly previous: RateRecord | null;
}

export interface PurchaseCostRecord extends Positioned {
  readonly purchaseCostId: string;
  readonly assetId: string;
  readonly purchaseCost: string;
  readonly currency: string;
  readonly setBy: string;
  readonly setAt: Date;
}

export interface AssetCostRepository<U> {
  insertRate(
    uow: U,
    rate: {
      readonly rateId: string;
      readonly assetId: string;
      readonly costModel: CostModel;
      readonly costRate: string;
      readonly setBy: string;
    },
  ): Promise<void>;
  /** The newest rate row of each, by asset id. */
  ratesInForce(uow: U, assetIds: readonly string[]): Promise<Map<string, RateRecord>>;
  rateHistory(uow: U, assetId: string, after: TimePosition | null, limit: number): Promise<RateRecord[]>;
  recentRateChanges(uow: U, after: TimePosition | null, limit: number): Promise<RateChangeRecord[]>;
  insertPurchaseCost(
    uow: U,
    cost: { readonly purchaseCostId: string; readonly assetId: string; readonly purchaseCost: string; readonly setBy: string },
  ): Promise<void>;
  purchaseCostsInForce(uow: U, assetIds: readonly string[]): Promise<Map<string, PurchaseCostRecord>>;
  purchaseCostHistory(uow: U, assetId: string, after: TimePosition | null, limit: number): Promise<PurchaseCostRecord[]>;
}

export interface AssetRequestRecord extends AssetAsked, Positioned {
  readonly requestId: string;
  readonly kind: AssetRequestKind;
  /** The id a new asset will get. Never shown: nothing exists under it before approval. */
  readonly newAssetId: string | null;
  readonly currency: string;
  readonly requestedAt: Date;
  readonly status: RequestStatus;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
}

export interface Approved {
  readonly assetId: string;
  readonly rateId: string | null;
  readonly purchaseCostId: string | null;
}

export interface AssetRequestRepository<U> {
  /** False when the id is taken, or one of theirs is already waiting for this asset and kind. */
  insert(
    uow: U,
    request: AssetAsked & { readonly requestId: string; readonly newAssetId: string | null },
  ): Promise<boolean>;
  lock(uow: U, requestId: string): Promise<boolean>;
  /** `requestedBy` null: anyone's. */
  find(uow: U, requestId: string, requestedBy: string | null): Promise<AssetRequestRecord | null>;
  list(
    uow: U,
    filter: { readonly status?: RequestStatus; readonly requestedBy: string | null },
    after: TimePosition | null,
    limit: number,
  ): Promise<AssetRequestRecord[]>;
  /** The one write of a decision: the status, who and why, and for an approval what it wrote. */
  decide(
    uow: U,
    requestId: string,
    decision: {
      readonly status: RequestStatus;
      readonly decidedBy: string;
      readonly note: string | null;
      readonly approved: Approved | null;
    },
  ): Promise<void>;
  hasPending(uow: U, requestedBy: string, assetId: string, kind: AssetRequestKind): Promise<boolean>;
  requestTimes(uow: U, requestedBy: string, since: Date, after: Date | null): Promise<Date[]>;
}
