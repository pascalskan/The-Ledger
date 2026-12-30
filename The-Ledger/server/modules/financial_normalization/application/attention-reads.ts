import { z } from "zod";
import { buildPage, decodeCursor, parsePageQuery, type ExecutionContext, type Page } from "../../../platform";
import { countChange } from "../domain/correction-events";
import type { CorrectionCandidate, RecordPosition, UsageCandidate } from "../domain/read-model";
import type { RecordType } from "../domain/values";
import { actorFor, parsed, recordPosition, type ReadDependencies } from "./context";

// Q5-09 (§4.8): approved stock and equipment records, and corrections, that never reached the count, or
// reached it differently. Inventory answers that; the worker cannot read `financial`, so it is asked
// here. `limit` is the number of records examined, so a page may be short or empty (§6.5).

export interface UnappliedUsageView {
  readonly recordId: string;
  readonly recordType: RecordType;
  readonly jobId: string;
  readonly approvedAt: Date;
}

const query = z.strictObject({ limit: z.string().optional(), cursor: z.string().optional() });

/** Each record as its event said it (§7). */
function payloads(candidates: readonly UsageCandidate[]) {
  const mutations = [];
  const equipmentRecords = [];
  for (const { recordId, jobId, workerId, submissionId, usage } of candidates) {
    const common = { jobId, workerId, submissionId };
    if (usage.recordType === "inventory_mutation") {
      const { stockItemId, locationId, quantity } = usage;
      mutations.push({ mutationId: recordId, ...common, stockItemId, locationId, quantity });
    } else {
      const { assetId, durationMinutes } = usage;
      equipmentRecords.push({ equipmentRecordId: recordId, ...common, assetId, durationMinutes });
    }
  }
  return { mutations, equipmentRecords };
}

export interface UnappliedCorrectionView extends UnappliedUsageView {
  readonly correctionId: string;
}

/** Each correction as its event said it (§7). */
const correctionPayload = ({ approvedAt: _at, position: _position, stock, ...record }: CorrectionCandidate) => ({
  ...record,
  stock: stock === null ? null : countChange(stock.previousQuantity, stock.correctedQuantity, stock),
});

export function createAttentionReads(deps: ReadDependencies) {
  return Object.freeze({
    async unappliedUsage(
      context: ExecutionContext,
      input: Readonly<Record<string, unknown>>,
    ): Promise<Page<UnappliedUsageView>> {
      actorFor(context, "checkUnappliedUsage");
      parsed(query, input, "query");
      const { limit, cursor } = parsePageQuery(input);
      const after: RecordPosition | null = cursor === undefined ? null : decodeCursor(cursor, recordPosition);
      return deps.run(context, async (uow) => {
        const rows = await deps.records.listUsageCandidates(uow, { after, limit: limit + 1 });
        const examined = buildPage(rows, limit, (row) => ({ approvedAt: row.position, recordId: row.recordId }));
        if (examined.data.length === 0) return { ...examined, data: [] };
        const found = await deps.inventory.findUnappliedUsage(uow, payloads(examined.data));
        const unapplied = new Set([...found.mutationIds, ...found.equipmentRecordIds]);
        const data = examined.data
          .filter((row) => unapplied.has(row.recordId))
          .map(({ recordId, usage, jobId, approvedAt }) => ({
            recordId,
            recordType: usage.recordType,
            jobId,
            approvedAt,
          }));
        return { ...examined, data };
      });
    },

    /** Those with no stock change too: Inventory reports one that moved a count all the same. */
    async unappliedCorrections(
      context: ExecutionContext,
      input: Readonly<Record<string, unknown>>,
    ): Promise<Page<UnappliedCorrectionView>> {
      actorFor(context, "checkUnappliedUsage");
      parsed(query, input, "query");
      const { limit, cursor } = parsePageQuery(input);
      const after: RecordPosition | null = cursor === undefined ? null : decodeCursor(cursor, recordPosition);
      return deps.run(context, async (uow) => {
        const rows = await deps.records.listCorrectionCandidates(uow, { after, limit: limit + 1 });
        const examined = buildPage(rows, limit, (row) => ({ approvedAt: row.position, recordId: row.correctionId }));
        if (examined.data.length === 0) return { ...examined, data: [] };
        const found = await deps.inventory.findUnappliedUsage(uow, {
          mutations: [],
          equipmentRecords: [],
          corrections: examined.data.map(correctionPayload),
        });
        const unapplied = new Set(found.correctionIds);
        const data = examined.data
          .filter((row) => unapplied.has(row.correctionId))
          .map(({ recordId, recordType, jobId, approvedAt, correctionId }) => ({
            recordId,
            recordType,
            jobId,
            approvedAt,
            correctionId,
          }));
        return { ...examined, data };
      });
    },
  });
}

export type AttentionReads = ReturnType<typeof createAttentionReads>;
