import type { UnitOfWork } from "../../../platform";
import {
  isSameCorrection,
  isSameEquipmentRecord,
  isSameMutation,
  requireFew,
  type AppliedUsageRepository,
  type EquipmentRecord,
  type Mutation,
  type StockChange,
} from "../domain/applied-usage";
import { parseCorrection, parseEquipmentRecord, parseMutation } from "./usage-payloads";

// F4a-5 (§4.6): which approved records never reached the count, or reached it differently. It runs in
// the caller's unit, for its company, writes nothing and returns ids only.

/** The payload of `VoidRecordCreated` and `AdjustmentRecordCreated`. It is parsed here as the event is. */
export interface CorrectionPayload {
  readonly correctionId: string;
  readonly recordId: string;
  readonly recordType: string;
  readonly jobId: string;
  readonly workerId: string | null;
  readonly submissionId: string;
  readonly stock: StockChange | null;
}

export interface UsageAsked {
  /** Each the payload of its event. */
  readonly mutations: readonly Mutation[];
  readonly equipmentRecords: readonly EquipmentRecord[];
  /**
   * Each the payload of its correction's event, those that changed no stock included (§4.16). One left
   * out is not checked.
   */
  readonly corrections?: readonly CorrectionPayload[];
}

export interface UnappliedUsage {
  readonly mutationIds: readonly string[];
  readonly equipmentRecordIds: readonly string[];
  readonly correctionIds: readonly string[];
}

export async function unappliedUsage(
  applied: AppliedUsageRepository<UnitOfWork>,
  uow: UnitOfWork,
  asked: UsageAsked,
): Promise<UnappliedUsage> {
  requireFew(asked.mutations);
  requireFew(asked.equipmentRecords);
  requireFew(asked.corrections ?? []);
  const mutations = asked.mutations.map(parseMutation);
  const records = asked.equipmentRecords.map(parseEquipmentRecord);
  const corrections = (asked.corrections ?? []).map(parseCorrection);
  const corrected = new Map(
    (await applied.corrections(uow, corrections.map((one) => one.correctionId))).map((row) => [row.correctionId, row]),
  );
  const movements = new Map(
    (await applied.mutations(uow, mutations.map((one) => one.mutationId))).map((row) => [row.mutationId, row]),
  );
  const used = new Map(
    (await applied.equipmentRecords(uow, records.map((one) => one.equipmentRecordId))).map((row) => [
      row.equipmentRecordId,
      row,
    ]),
  );
  return {
    mutationIds: mutations
      .filter((one) => {
        const found = movements.get(one.mutationId);
        return found === undefined || !isSameMutation(found, one);
      })
      .map((one) => one.mutationId),
    equipmentRecordIds: records
      .filter((one) => {
        const found = used.get(one.equipmentRecordId);
        return found === undefined || !isSameEquipmentRecord(found, one);
      })
      .map((one) => one.equipmentRecordId),
    // Where no stock changed there must be no movement; otherwise there must be this one.
    correctionIds: corrections
      .filter((one) => {
        const found = corrected.get(one.correctionId);
        if (one.stock === null) return found !== undefined;
        return found === undefined || !isSameCorrection(found, one);
      })
      .map((one) => one.correctionId),
  };
}
