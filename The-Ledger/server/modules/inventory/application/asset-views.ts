import type { UnitOfWork } from "../../../platform";
import { seesJobContent } from "../domain/access-policy";
import { isJobOver } from "../domain/asset";
import type {
  AssetRecord,
  AssetRequestRecord,
  AssignmentRecord,
  MaintenanceRecord,
  PurchaseCostRecord,
  RateRecord,
  UsageRecord,
} from "../domain/asset-repositories";
import type { Actor, InventoryDependencies } from "./context";
import { inBlocks, personRefs, type PersonRef } from "./people";

// The equipment responses of §6.3, each page built with one question of each kind.

type Person = (userId: string | null) => PersonRef | null;

async function jobsOf(deps: InventoryDependencies, uow: UnitOfWork, jobIds: readonly (string | null)[]) {
  const ids = jobIds.filter((id): id is string => id !== null);
  const jobs = await inBlocks(ids, (block) => deps.operations.getJobContexts(uow, block));
  return new Map(jobs.map((job) => [job.jobId as string, job]));
}
type Jobs = Awaited<ReturnType<typeof jobsOf>>;

/** `in_use` (§4.9): a shift on the job, or of the holder, is in progress. A site never shows it. */
export async function inUse(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  open: readonly AssignmentRecord[],
): Promise<(assignment: AssignmentRecord) => boolean> {
  const jobIds = [...new Set(open.flatMap((row) => (row.jobId === null ? [] : [row.jobId])))];
  const workerIds = [...new Set(open.flatMap((row) => (row.workerId === null ? [] : [row.workerId])))];
  const shifts =
    jobIds.length === 0 && workerIds.length === 0
      ? []
      : await deps.operations.listOpenShifts(uow, { jobIds, workerIds });
  const busyJobs = new Set(shifts.map((shift) => shift.jobId as string));
  const busyWorkers = new Set(shifts.map((shift) => shift.workerId as string));
  return (assignment) =>
    (assignment.jobId !== null && busyJobs.has(assignment.jobId)) ||
    (assignment.workerId !== null && busyWorkers.has(assignment.workerId));
}

function assignmentView(row: AssignmentRecord, jobs: Jobs, person: Person) {
  const job = row.jobId === null ? undefined : jobs.get(row.jobId);
  return {
    assignmentId: row.assignmentId,
    targetType: row.targetType,
    jobId: row.jobId,
    jobTitle: job?.title ?? null,
    managerId: (job?.assignedPmId as string | undefined) ?? null,
    workerId: row.workerId,
    worker: person(row.workerId),
    siteId: row.siteId,
    assignedBy: person(row.assignedBy),
    assignedAt: row.assignedAt,
    jobOver: job !== undefined && isJobOver(job.status),
  };
}

export const rateRow = (rate: RateRecord, person: Person) => ({
  id: rate.rateId,
  costModel: rate.costModel,
  costRate: rate.costRate,
  currency: rate.currency,
  setBy: person(rate.setBy),
  setAt: rate.setAt,
});

const purchaseRow = (cost: PurchaseCostRecord, person: Person) => ({
  id: cost.purchaseCostId,
  purchaseCost: cost.purchaseCost,
  currency: cost.currency,
  setBy: person(cost.setBy),
  setAt: cost.setAt,
});

const maintenanceRow = (
  record: MaintenanceRecord,
  ended: ReadonlyMap<string, AssignmentRecord>,
  jobs: Jobs,
  person: Person,
) => {
  const assignment = record.endedAssignmentId === null ? undefined : ended.get(record.endedAssignmentId);
  return {
    maintenanceId: record.maintenanceId,
    startedAt: record.startedAt,
    startedBy: person(record.startedBy),
    notes: record.notes,
    endedAssignment: assignment === undefined ? null : assignmentView(assignment, jobs, person),
    completedAt: record.completedAt,
    completedBy: person(record.completedBy),
    completionNotes: record.completionNotes,
  };
};

async function endedBy(deps: InventoryDependencies, uow: UnitOfWork, records: readonly MaintenanceRecord[]) {
  const ids = records.flatMap((record) => (record.endedAssignmentId === null ? [] : [record.endedAssignmentId]));
  const rows = await deps.assignments.readByIds(uow, ids);
  return new Map(rows.map((row) => [row.assignmentId, row]));
}

/**
 * `shiftWasOpen`: a command also answers `shiftOpen` when the asset would have read `in_use` before
 * it (§6.3).
 */
export async function assetViews(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  assets: readonly AssetRecord[],
  shiftWasOpen = false,
) {
  const ids = assets.map((asset) => asset.assetId);
  const rates = await deps.assetCosts.ratesInForce(uow, ids);
  const purchases = await deps.assetCosts.purchaseCostsInForce(uow, ids);
  const open = await deps.assignments.openOf(uow, ids);
  const records = await deps.maintenance.openOf(uow, ids);
  const ended = await endedBy(deps, uow, [...records.values()]);
  const assignments = [...open.values(), ...ended.values()];
  const jobs = await jobsOf(deps, uow, assignments.map((row) => row.jobId));
  const busy = await inUse(deps, uow, [...open.values()]);
  const places = new Map(
    (
      await deps.locations.readByIds(
        uow,
        assets.flatMap((asset) => (asset.locationId === null ? [] : [asset.locationId])),
      )
    ).map((place) => [place.locationId, place]),
  );
  const person = await personRefs(deps.users, uow, [
    ...[...rates.values()].map((rate) => rate.setBy),
    ...[...purchases.values()].map((cost) => cost.setBy),
    ...assignments.flatMap((row) => [row.assignedBy, row.workerId]),
    ...[...records.values()].flatMap((record) => [record.startedBy, record.completedBy]),
  ]);
  return assets.map((asset) => {
    // An asset gets its first rate in the unit that creates it: the database says so at commit.
    const rate = rates.get(asset.assetId)!;
    const purchase = purchases.get(asset.assetId);
    const assignment = open.get(asset.assetId);
    const record = records.get(asset.assetId);
    const used = assignment !== undefined && busy(assignment);
    return {
      assetId: asset.assetId,
      name: asset.name,
      type: asset.type,
      description: asset.description,
      serialNumber: asset.serialNumber,
      purchaseDate: asset.purchaseDate,
      locationId: asset.locationId,
      locationName: asset.locationId === null ? null : places.get(asset.locationId)!.name,
      locationInactive: asset.locationId !== null && places.get(asset.locationId)?.status === "inactive",
      status: asset.status === "assigned" && used ? ("in_use" as const) : asset.status,
      rate: rateRow(rate, person),
      purchaseCost: purchase === undefined ? null : purchaseRow(purchase, person),
      assignment: assignment === undefined ? null : assignmentView(assignment, jobs, person),
      openMaintenance: record === undefined ? null : maintenanceRow(record, ended, jobs, person),
      shiftOpen: used || shiftWasOpen,
    };
  });
}

export async function assignmentRows(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  rows: readonly AssignmentRecord[],
) {
  const jobs = await jobsOf(deps, uow, rows.map((row) => row.jobId));
  const person = await personRefs(
    deps.users,
    uow,
    rows.flatMap((row) => [row.assignedBy, row.workerId, row.endedBy]),
  );
  return rows.map((row) => ({
    ...assignmentView(row, jobs, person),
    endedAt: row.endedAt,
    endedBy: person(row.endedBy),
    endReason: row.endReason,
  }));
}

export async function maintenanceRows(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  records: readonly MaintenanceRecord[],
) {
  const ended = await endedBy(deps, uow, records);
  const jobs = await jobsOf(deps, uow, [...ended.values()].map((row) => row.jobId));
  const person = await personRefs(deps.users, uow, [
    ...[...ended.values()].flatMap((row) => [row.assignedBy, row.workerId]),
    ...records.flatMap((record) => [record.startedBy, record.completedBy]),
  ]);
  return records.map((record) => maintenanceRow(record, ended, jobs, person));
}

export async function usageRows(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  rows: readonly UsageRecord[],
) {
  const jobs = await jobsOf(deps, uow, rows.map((row) => row.jobId));
  // A job's content is its own manager's and the CEO's (D-46).
  const sees = (jobId: string) =>
    seesJobContent(actor, (jobs.get(jobId)?.assignedPmId as string | undefined) ?? null);
  const person = await personRefs(deps.users, uow, rows.map((row) => (sees(row.jobId) ? row.workerId : null)));
  return rows.map((row) => {
    const shown = sees(row.jobId);
    return {
      equipmentRecordId: row.equipmentRecordId,
      recordedAt: row.recordedAt,
      durationMinutes: row.durationMinutes,
      jobId: shown ? row.jobId : null,
      jobTitle: shown ? jobs.get(row.jobId)!.title : null,
      worker: person(shown ? row.workerId : null),
      submissionId: shown ? row.submissionId : null,
    };
  });
}

export async function rateRows(deps: InventoryDependencies, uow: UnitOfWork, rows: readonly RateRecord[]) {
  const person = await personRefs(deps.users, uow, rows.map((row) => row.setBy));
  return rows.map((row) => rateRow(row, person));
}

export async function purchaseRows(deps: InventoryDependencies, uow: UnitOfWork, rows: readonly PurchaseCostRecord[]) {
  const person = await personRefs(deps.users, uow, rows.map((row) => row.setBy));
  return rows.map((row) => purchaseRow(row, person));
}

export async function assetRequestViews(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  requests: readonly AssetRequestRecord[],
) {
  // A rate or purchase-cost request is shown with the asset's name.
  const named = new Map(
    (
      await deps.assets.readByIds(
        uow,
        requests.flatMap((request) => (request.kind === "new_asset" || request.assetId === null ? [] : [request.assetId])),
      )
    ).map((asset) => [asset.assetId, asset.name]),
  );
  const places = new Map(
    (
      await deps.locations.readByIds(
        uow,
        requests.flatMap((request) => (request.locationId === null ? [] : [request.locationId])),
      )
    ).map((place) => [place.locationId, place.name]),
  );
  const person = await personRefs(
    deps.users,
    uow,
    requests.flatMap((request) => [request.requestedBy, request.decidedBy]),
  );
  return requests.map((request) => ({
    requestId: request.requestId,
    kind: request.kind,
    assetId: request.assetId,
    name: request.name ?? named.get(request.assetId ?? "") ?? null,
    type: request.type,
    description: request.description,
    serialNumber: request.serialNumber,
    purchaseDate: request.purchaseDate,
    locationId: request.locationId,
    locationName: request.locationId === null ? null : places.get(request.locationId)!,
    costModel: request.costModel,
    costRate: request.costRate,
    purchaseCost: request.purchaseCost,
    currency: request.currency,
    againstRateId: request.againstRateId,
    againstPurchaseCostId: request.againstPurchaseCostId,
    requestedBy: person(request.requestedBy),
    requestedAt: request.requestedAt,
    status: request.status,
    decidedBy: person(request.decidedBy),
    decidedAt: request.decidedAt,
    decisionNote: request.decisionNote,
  }));
}
