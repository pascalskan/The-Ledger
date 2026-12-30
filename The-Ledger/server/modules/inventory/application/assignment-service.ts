import { NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { isLiveWorker, mayAssignTo, mayEndAssignment, type TargetFacts } from "../domain/access-policy";
import {
  isJobOpenForEquipment,
  isJobOver,
  maintenanceNotes,
  parseTargetType,
  sameTarget,
  type AssetStatus,
  type EndReason,
  type Target,
} from "../domain/asset";
import type { AssignmentRecord } from "../domain/asset-repositories";
import { InvalidValueError, RefusedError } from "../domain/errors";
import { parseId } from "../domain/ids";
import { lockedAsset, viewOfAsset } from "./asset-service";
import { inUse } from "./asset-views";
import { command, type Actor, type InventoryDependencies } from "./context";
import { assignmentBody, completionBody, fieldsOf, maintenanceBody, optional } from "./inputs";
import { audit, publishAsset } from "./records";

// UC4a-17 to 20: who has the equipment, and its repair.

/**
 * What the scope rule needs of a target, as it is now. A job's manager and state and a site's manager
 * are read after the target's lock where the path takes one (§4.13).
 */
async function factsOf(deps: InventoryDependencies, uow: UnitOfWork, target: Target): Promise<TargetFacts> {
  if (target.jobId !== null) {
    const [job] = await deps.operations.getJobContexts(uow, [target.jobId]);
    return {
      type: "job",
      pmId: (job?.assignedPmId as string | undefined) ?? null,
      over: job !== undefined && isJobOver(job.status),
    };
  }
  if (target.siteId !== null) {
    const [site] = await deps.operations.getSiteContexts(uow, [target.siteId]);
    return { type: "site", pmId: (site?.assignedPmId as string | null | undefined) ?? null };
  }
  return { type: "worker" };
}

/** Whether the asset reads `in_use` by this assignment: asked before a command ends it (§6.3). */
async function busy(deps: InventoryDependencies, uow: UnitOfWork, open: AssignmentRecord | undefined) {
  return open !== undefined && (await inUse(deps, uow, [open]))(open);
}

const targetValues = (target: Target) => ({
  targetType: target.targetType,
  ...(target.jobId !== null && { jobId: target.jobId }),
  ...(target.workerId !== null && { workerId: target.workerId }),
  ...(target.siteId !== null && { siteId: target.siteId }),
});

async function endOne(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  row: AssignmentRecord,
  reason: EndReason,
): Promise<void> {
  const { assignmentId, assetId, jobId } = row;
  await deps.assignments.end(uow, assignmentId, actor.userId, reason);
  await audit(uow, {
    type: "assetAssignmentEnded",
    source: "asset",
    id: assetId,
    newValue: { assignmentId, ...targetValues(row), endReason: reason },
    jobId,
  });
  await publishAsset(uow, "assetAssignmentEnded", assetId, { assetId, assignmentId, ...targetValues(row), reason }, jobId);
}

async function changeStatus(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  assetId: string,
  from: AssetStatus,
  to: Exclude<AssetStatus, "retired">,
  /** The job of the assignment that causes it, so that the job's trail shows it (§8). */
  jobId?: string | null,
): Promise<void> {
  // A move or a replacement stays `assigned`: nothing changed.
  if (from === to) return;
  await deps.assets.setStatus(uow, assetId, to);
  await audit(uow, {
    type: "assetStatusChanged",
    source: "asset",
    id: assetId,
    previousValue: { status: from },
    newValue: { status: to },
    jobId,
  });
}

const ASSIGNED_TYPE = {
  job: "assetAssignedToJob",
  worker: "assetAssignedToWorker",
  site: "assetAssignedToSite",
} as const;

function parseTarget(sent: { targetType?: unknown; jobId?: unknown; workerId?: unknown; siteId?: unknown }): Target {
  const targetType = parseTargetType(sent.targetType);
  const named = (type: string, field: "jobId" | "workerId" | "siteId") => {
    const raw = sent[field];
    if (targetType === type) return parseId(field, raw);
    if (raw !== undefined && raw !== null) {
      throw new InvalidValueError(field, "format", "Name only the target of this type.");
    }
    return null;
  };
  return { targetType, jobId: named("job", "jobId"), workerId: named("worker", "workerId"), siteId: named("site", "siteId") };
}

export async function assignAsset(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  const parse = () => {
    const assetId = parseId("assetId", rawId);
    const sent = fieldsOf(assignmentBody, input);
    const assignmentId = parseId("assignmentId", sent.assignmentId);
    const target = parseTarget(sent);
    const replaces = optional(sent.replaces, (raw) => parseId("replaces", raw));
    return { assetId, assignmentId, target, replaces };
  };
  return command(deps, context, "assignAssets", parse, async (uow, actor, sent) => {
    const { assetId, assignmentId, target, replaces } = sent;
    const answer = async (created: boolean, shiftWasOpen = false) => ({
      asset: await viewOfAsset(deps, uow, assetId, shiftWasOpen),
      created,
    });
    // A row's target never changes, so it is read before the locks.
    const replaced = replaces === null ? null : await deps.assignments.find(uow, replaces);

    // §4.13: sites ascending, then jobs ascending, then the asset.
    const sites = new Map<string, boolean>();
    for (const siteId of [...new Set([target.siteId, replaced?.siteId])].filter((id): id is string => !!id).sort()) {
      const site = await deps.operations.lockSiteForUse(uow, siteId);
      if (site !== null) sites.set(siteId, site.status === "archived");
    }
    const jobs = new Map<string, string>();
    for (const jobId of [...new Set([target.jobId, replaced?.jobId])].filter((id): id is string => !!id).sort()) {
      const status = await deps.operations.lockJobForSubmission(uow, jobId);
      if (status !== null) jobs.set(jobId, status);
    }
    const holder = target.workerId === null ? null : await deps.users.getUserContext(uow, target.workerId);
    const known =
      (target.jobId === null || jobs.has(target.jobId)) &&
      (target.siteId === null || sites.has(target.siteId)) &&
      (target.workerId === null || holder !== null);
    if (!known) throw new RefusedError("TARGET_NOT_FOUND");
    const asset = await lockedAsset(deps, uow, assetId);

    const found = await deps.assignments.find(uow, assignmentId);
    if (found !== null) {
      if (found.assignedBy !== actor.userId || found.assetId !== assetId || !sameTarget(found, target)) {
        throw new RefusedError("ID_IN_USE");
      }
      return answer(false);
    }
    if (!mayAssignTo(actor, await factsOf(deps, uow, target))) throw new RefusedError("FORBIDDEN");
    if (replaces !== null) {
      if (replaced === null || replaced.assetId !== assetId) throw new NotFoundError();
      if (!mayEndAssignment(actor, await factsOf(deps, uow, replaced))) {
        throw new RefusedError("NOT_YOUR_ASSIGNMENT");
      }
    }
    if (asset.status === "retired") throw new RefusedError("ASSET_RETIRED");
    if (asset.status === "maintenance") throw new RefusedError("ASSET_IN_MAINTENANCE");
    if (target.jobId !== null && !isJobOpenForEquipment(jobs.get(target.jobId)!)) {
      throw new RefusedError("JOB_NOT_OPEN");
    }
    // Read again now that the asset is locked: the person may have been archived while this waited (§4.13).
    if (target.workerId !== null && !isLiveWorker(await deps.users.getUserContext(uow, target.workerId))) {
      throw new RefusedError("HOLDER_NOT_ALLOWED");
    }
    if (target.siteId !== null && sites.get(target.siteId)) throw new RefusedError("SITE_ARCHIVED");

    const current = (await deps.assignments.openOf(uow, [assetId])).get(assetId);
    let reason: EndReason = "moved";
    if (replaces !== null) {
      if (current?.assignmentId !== replaces) throw new RefusedError("ASSIGNMENT_CHANGED");
      // Already where it is wanted: nothing to write.
      if (sameTarget(current, target)) return answer(false);
    } else if (current !== undefined) {
      if (sameTarget(current, target)) return answer(false);
      const facts = await factsOf(deps, uow, current);
      // A closed or cancelled job is not active (invariant 20), and both states are final.
      if (facts.type !== "job" || !facts.over) {
        throw new RefusedError("ASSET_ALREADY_ASSIGNED", {
          targetType: current.targetType,
          ...(facts.type === "job" && { jobId: current.jobId, managerId: facts.pmId }),
        });
      }
      if (!mayEndAssignment(actor, facts)) throw new RefusedError("NOT_YOUR_ASSIGNMENT");
      reason = "job_over";
    }

    const shiftWasOpen = await busy(deps, uow, current);
    if (current !== undefined) await endOne(deps, uow, actor, current, reason);
    // Something has been written by now: a taken id rolls the whole unit back.
    if (!(await deps.assignments.insert(uow, { assignmentId, assetId, ...target, assignedBy: actor.userId }))) {
      throw new RefusedError("ID_IN_USE");
    }
    await changeStatus(deps, uow, assetId, asset.status, "assigned", target.jobId ?? current?.jobId);
    await audit(uow, {
      type: ASSIGNED_TYPE[target.targetType],
      source: "asset",
      id: assetId,
      newValue: { assignmentId, ...targetValues(target) },
      jobId: target.jobId,
    });
    await publishAsset(uow, "assetAssigned", assetId, { assetId, assignmentId, ...targetValues(target) }, target.jobId);
    return answer(true, shiftWasOpen);
  });
}

export async function endAssignment(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  rawAssignmentId: unknown,
) {
  const parse = () => ({
    assetId: parseId("assetId", rawId),
    assignmentId: parseId("assignmentId", rawAssignmentId),
  });
  return command(deps, context, "assignAssets", parse, async (uow, actor, { assetId, assignmentId }) => {
    const peeked = await deps.assignments.find(uow, assignmentId);
    if (peeked === null || peeked.assetId !== assetId) throw new NotFoundError();
    if (peeked.siteId !== null) await deps.operations.lockSiteForUse(uow, peeked.siteId);
    if (peeked.jobId !== null) await deps.operations.lockJobForSubmission(uow, peeked.jobId);
    const asset = await lockedAsset(deps, uow, assetId);
    const row = (await deps.assignments.find(uow, assignmentId))!;
    if (!mayEndAssignment(actor, await factsOf(deps, uow, row))) throw new RefusedError("NOT_YOUR_ASSIGNMENT");
    if (row.endedAt !== null) return viewOfAsset(deps, uow, assetId);
    const shiftWasOpen = await busy(deps, uow, row);
    await endOne(deps, uow, actor, row, "returned");
    await changeStatus(deps, uow, assetId, asset.status, "available", row.jobId);
    return viewOfAsset(deps, uow, assetId, shiftWasOpen);
  });
}

export async function startMaintenance(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  const parse = () => {
    const assetId = parseId("assetId", rawId);
    const sent = fieldsOf(maintenanceBody, input);
    const maintenanceId = parseId("maintenanceId", sent.maintenanceId);
    const notes = optional(sent.notes, maintenanceNotes);
    return { assetId, maintenanceId, notes };
  };
  return command(deps, context, "maintainAssets", parse, async (uow, actor, { assetId, maintenanceId, notes }) => {
    const asset = await lockedAsset(deps, uow, assetId);
    const found = await deps.maintenance.find(uow, maintenanceId);
    if (found !== null) {
      if (found.startedBy !== actor.userId || found.assetId !== assetId) throw new RefusedError("ID_IN_USE");
      return { asset: await viewOfAsset(deps, uow, assetId), created: false };
    }
    if (asset.status === "retired") throw new RefusedError("ASSET_RETIRED");
    if (asset.status === "maintenance") throw new RefusedError("ALREADY_IN_MAINTENANCE");
    // Any assignment ends, whoever's it is (OQ4a-24, D-45).
    const current = (await deps.assignments.openOf(uow, [assetId])).get(assetId);
    const shiftWasOpen = await busy(deps, uow, current);
    if (current !== undefined) await endOne(deps, uow, actor, current, "maintenance");
    const endedAssignmentId = current?.assignmentId ?? null;
    const record = { maintenanceId, assetId, startedBy: actor.userId, endedAssignmentId, notes };
    if (!(await deps.maintenance.insert(uow, record))) throw new RefusedError("ID_IN_USE");
    await changeStatus(deps, uow, assetId, asset.status, "maintenance", current?.jobId);
    await audit(uow, {
      type: "assetMaintenanceStarted",
      source: "asset",
      id: assetId,
      newValue: { maintenanceId },
    });
    await publishAsset(uow, "assetMaintenanceStarted", assetId, { assetId, maintenanceId });
    return { asset: await viewOfAsset(deps, uow, assetId, shiftWasOpen), created: true };
  });
}

export async function completeMaintenance(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  rawMaintenanceId: unknown,
  input: unknown,
) {
  const parse = () => {
    const assetId = parseId("assetId", rawId);
    const maintenanceId = parseId("maintenanceId", rawMaintenanceId);
    const sent = fieldsOf(completionBody, input ?? {});
    const notes = optional(sent.notes, maintenanceNotes);
    return { assetId, maintenanceId, notes };
  };
  return command(deps, context, "maintainAssets", parse, async (uow, actor, { assetId, maintenanceId, notes }) => {
    const asset = await lockedAsset(deps, uow, assetId);
    const record = await deps.maintenance.find(uow, maintenanceId);
    if (record === null || record.assetId !== assetId) throw new NotFoundError();
    if (record.endedAssignmentId !== null) {
      // So that start, complete and assign cannot take equipment from another PM (§4.3).
      const ended = (await deps.assignments.find(uow, record.endedAssignmentId))!;
      if (!mayEndAssignment(actor, await factsOf(deps, uow, ended))) throw new RefusedError("NOT_YOUR_ASSIGNMENT");
    }
    if (record.completedAt !== null) return viewOfAsset(deps, uow, assetId);
    await deps.maintenance.complete(uow, maintenanceId, actor.userId, notes);
    await changeStatus(deps, uow, assetId, asset.status, "available");
    await audit(uow, {
      type: "assetMaintenanceCompleted",
      source: "asset",
      id: assetId,
      newValue: { maintenanceId },
    });
    await publishAsset(uow, "assetMaintenanceCompleted", assetId, { assetId, maintenanceId });
    return viewOfAsset(deps, uow, assetId);
  });
}
