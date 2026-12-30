import { buildPage, NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { isLiveWorker } from "../domain/access-policy";
import { isJobOver, parseAssetStatus, type TargetType } from "../domain/asset";
import type { AssignmentRecord } from "../domain/asset-repositories";
import { InvalidValueError } from "../domain/errors";
import { parseId } from "../domain/ids";
import { viewOfAsset } from "./asset-service";
import {
  assetViews,
  assignmentRows,
  maintenanceRows,
  purchaseRows,
  rateChangeRow,
  rateRows,
  usageRows,
} from "./asset-views";
import { query, type Actor, type InventoryDependencies } from "./context";
import {
  assetQuery,
  catalogueQuery,
  fieldsOf,
  idCursor,
  pageOf,
  pageQuery,
  pairCursor,
  timeCursor,
} from "./inputs";
import { inBlocks, personRefs, userContexts } from "./people";
import { matching } from "./stock-queries";
import { archivedSites } from "./views";

// Q4a-08 to 10, 12 and 13.

/** The most ids a report's catalogue is asked for at once (§6.2). */
const CATALOGUE_IDS = 50;

export async function getAsset(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("assetId", rawId);
  return query(deps, context, "seeAssets", parse, (uow, _actor, assetId) => viewOfAsset(deps, uow, assetId));
}

export async function listAssets(
  deps: InventoryDependencies,
  context: ExecutionContext,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    const sent = fieldsOf(assetQuery, raw);
    const status = sent.status === undefined ? undefined : parseAssetStatus(sent.status);
    const targets = (["job", "worker", "site"] as const).flatMap((type) => {
      const id = sent[`${type}Id`];
      return id === undefined ? [] : [{ type, id: parseId(`${type}Id`, id) }];
    });
    if (targets.length > 1) {
      throw new InvalidValueError(`${targets[1]!.type}Id`, "format", "Name one of a job, a person or a site.");
    }
    const [target] = targets;
    // The order, and so the cursor, depends on whether a target is named (§3.12).
    return target === undefined
      ? { status, target: null, ...pageOf(raw, timeCursor) }
      : { status, target, ...pageOf(raw, idCursor) };
  };
  return query(deps, context, "seeAssets", parse, async (uow, _actor, sent) => {
    const { status, target, limit } = sent;
    if (target === null) {
      const rows = await deps.assets.list(uow, { status }, sent.after as { at: string; id: string } | null, limit + 1);
      const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.assetId }));
      return { ...page, data: await assetViews(deps, uow, page.data) };
    }
    if (target.type === "job" && (await deps.operations.getJobContexts(uow, [target.id])).length === 0) {
      throw new NotFoundError();
    }
    const after = (sent.after as { id: string } | null)?.id ?? null;
    const rows = await deps.assets.listByTarget(uow, target, status, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ id: row.assetId }));
    return { ...page, data: await assetViews(deps, uow, page.data) };
  });
}

/** One list of one asset's history: the asset, or `404`, then the page. */
function history<Row extends { readonly position: string }, View>(
  read: (deps: InventoryDependencies, uow: UnitOfWork, assetId: string, after: { at: string; id: string } | null, limit: number) => Promise<Row[]>,
  idOf: (row: Row) => string,
  views: (deps: InventoryDependencies, uow: UnitOfWork, actor: Actor, rows: readonly Row[]) => Promise<View[]>,
) {
  return (deps: InventoryDependencies, context: ExecutionContext, rawId: unknown, raw: Record<string, unknown>) => {
    const parse = () => {
      const assetId = parseId("assetId", rawId);
      fieldsOf(pageQuery, raw);
      return { assetId, ...pageOf(raw, timeCursor) };
    };
    return query(deps, context, "seeAssets", parse, async (uow, actor, { assetId, limit, after }) => {
      if ((await deps.assets.find(uow, assetId)) === null) throw new NotFoundError();
      const rows = await read(deps, uow, assetId, after, limit + 1);
      const page = buildPage(rows, limit, (row) => ({ at: row.position, id: idOf(row) }));
      return { ...page, data: await views(deps, uow, actor, page.data) };
    });
  };
}

export const listAssignments = history(
  (deps, uow, assetId, after, limit) => deps.assignments.history(uow, assetId, after, limit),
  (row) => row.assignmentId,
  (deps, uow, _actor, rows) => assignmentRows(deps, uow, rows),
);

export const listMaintenance = history(
  (deps, uow, assetId, after, limit) => deps.maintenance.history(uow, assetId, after, limit),
  (row) => row.maintenanceId,
  (deps, uow, _actor, rows) => maintenanceRows(deps, uow, rows),
);

export const listUsage = history(
  (deps, uow, assetId, after, limit) => deps.usage.history(uow, assetId, after, limit),
  (row) => row.equipmentRecordId,
  usageRows,
);

export const listRates = history(
  (deps, uow, assetId, after, limit) => deps.assetCosts.rateHistory(uow, assetId, after, limit),
  (row) => row.rateId,
  (deps, uow, _actor, rows) => rateRows(deps, uow, rows),
);

export const listPurchaseCosts = history(
  (deps, uow, assetId, after, limit) => deps.assetCosts.purchaseCostHistory(uow, assetId, after, limit),
  (row) => row.purchaseCostId,
  (deps, uow, _actor, rows) => purchaseRows(deps, uow, rows),
);

export async function listRateChanges(
  deps: InventoryDependencies,
  context: ExecutionContext,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    fieldsOf(pageQuery, raw);
    return pageOf(raw, timeCursor);
  };
  return query(deps, context, "seeRateChanges", parse, async (uow, _actor, { limit, after }) => {
    const rows = await deps.assetCosts.recentRateChanges(uow, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.rateId }));
    const person = await personRefs(
      deps.users,
      uow,
      page.data.flatMap((row) => [row.setBy, row.previous?.setBy ?? null]),
    );
    return {
      ...page,
      data: page.data.map((row) => ({
        ...rateChangeRow(row, person),
        assetId: row.assetId,
        assetName: row.assetName,
        previous: row.previous === null ? null : rateChangeRow(row.previous, person),
      })),
    };
  });
}

export const EQUIPMENT_LISTS = ["job-over", "holder-inactive", "site-archived"] as const;
export type EquipmentList = (typeof EQUIPMENT_LISTS)[number];

/** Each list reads the open assignments of one type and keeps those another module's status picks out. */
const LISTS: Readonly<
  Record<
    EquipmentList,
    {
      readonly type: TargetType;
      readonly keep: (
        deps: InventoryDependencies,
        uow: UnitOfWork,
        rows: readonly AssignmentRecord[],
      ) => Promise<AssignmentRecord[]>;
    }
  >
> = {
  "job-over": {
    type: "job",
    async keep(deps, uow, rows) {
      const jobs = await inBlocks(rows.map((row) => row.jobId!), (block) => deps.operations.getJobContexts(uow, block));
      const over = new Set(jobs.filter((job) => isJobOver(job.status)).map((job) => job.jobId as string));
      return rows.filter((row) => over.has(row.jobId!));
    },
  },
  "holder-inactive": {
    type: "worker",
    async keep(deps, uow, rows) {
      const holders = await userContexts(deps.users, uow, rows.map((row) => row.workerId!));
      return rows.filter((row) => !isLiveWorker(holders.get(row.workerId!)));
    },
  },
  "site-archived": {
    type: "site",
    async keep(deps, uow, rows) {
      const archived = await archivedSites(deps, uow, rows.map((row) => row.siteId));
      return rows.filter((row) => archived.has(row.siteId!));
    },
  },
};

export async function listEquipmentAttention(
  deps: InventoryDependencies,
  context: ExecutionContext,
  list: EquipmentList,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    fieldsOf(pageQuery, raw);
    return pageOf(raw, pairCursor);
  };
  return query(deps, context, "seeAssets", parse, async (uow, _actor, { limit, after }) => {
    const { type, keep } = LISTS[list];
    const page = await matching(
      limit,
      after,
      (position, size) => deps.assignments.listOpen(uow, type, position, size),
      (rows) => keep(deps, uow, rows),
      (row) => ({ first: (row.jobId ?? row.workerId ?? row.siteId)!, second: row.assetId }),
    );
    const assets = new Map(
      (await deps.assets.readByIds(uow, page.data.map((row) => row.assetId))).map((asset) => [asset.assetId, asset]),
    );
    const ordered = page.data.map((row) => assets.get(row.assetId)!);
    return { pagination: page.pagination, data: await assetViews(deps, uow, ordered) };
  });
}

export async function listEquipmentCatalogue(
  deps: InventoryDependencies,
  context: ExecutionContext,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    const sent = fieldsOf(catalogueQuery, raw).ids;
    let ids: string[] | null = null;
    if (sent !== undefined) {
      const listed = [sent].flat().flatMap((part) => part.split(","));
      if (listed.length > CATALOGUE_IDS) {
        throw new InvalidValueError("ids", "too_long", `Name at most ${CATALOGUE_IDS} items.`);
      }
      ids = listed.map((id) => parseId("ids", id));
    }
    return { ids, ...pageOf(raw, timeCursor) };
  };
  return query(deps, context, "useReportCatalogue", parse, async (uow, actor, { ids, limit, after }) => {
    const rows = await deps.assets.catalogue(uow, actor.userId, ids, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.assetId }));
    return {
      ...page,
      data: page.data.map((row) => ({
        assetId: row.assetId,
        name: row.name,
        type: row.type,
        serialNumber: row.serialNumber,
        mine: row.mine,
        active: row.status !== "maintenance" && row.status !== "retired",
      })),
    };
  });
}
