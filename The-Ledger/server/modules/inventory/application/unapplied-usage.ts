import type { UnitOfWork } from "../../../platform";
import {
  isSameEquipmentRecord,
  isSameMutation,
  requireFew,
  type AppliedUsageRepository,
  type EquipmentRecord,
  type Mutation,
} from "../domain/applied-usage";
import { parseEquipmentRecord, parseMutation } from "./usage-payloads";

// F4a-5 (§4.6): which approved records never reached the count, or reached it differently. It runs in
// the caller's unit, for its company, writes nothing and returns ids only.

export interface UsageAsked {
  /** Each the payload of its event. */
  readonly mutations: readonly Mutation[];
  readonly equipmentRecords: readonly EquipmentRecord[];
}

export interface UnappliedUsage {
  readonly mutationIds: readonly string[];
  readonly equipmentRecordIds: readonly string[];
}

export async function unappliedUsage(
  applied: AppliedUsageRepository<UnitOfWork>,
  uow: UnitOfWork,
  asked: UsageAsked,
): Promise<UnappliedUsage> {
  requireFew(asked.mutations);
  requireFew(asked.equipmentRecords);
  const mutations = asked.mutations.map(parseMutation);
  const records = asked.equipmentRecords.map(parseEquipmentRecord);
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
  };
}
