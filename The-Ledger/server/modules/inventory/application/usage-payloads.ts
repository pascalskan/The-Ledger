import { z } from "zod";
import { parseChange, parseQuantity } from "../domain/decimal";
import { parseId } from "../domain/ids";
import type { Correction, EquipmentRecord, Mutation } from "../domain/applied-usage";

// The strict payloads of §4.7 and §4.16: every field, and no other, so no cost. What does not parse throws, and
// its event dead-letters.

const sent = z.unknown();
const mutation = z.strictObject({
  mutationId: sent,
  jobId: sent,
  workerId: sent,
  submissionId: sent,
  stockItemId: sent,
  locationId: sent,
  quantity: sent,
});
const equipment = z.strictObject({
  equipmentRecordId: sent,
  jobId: sent,
  workerId: sent,
  submissionId: sent,
  assetId: sent,
  durationMinutes: z.number().int().positive().safe(),
});

const correction = z.strictObject({
  correctionId: sent,
  recordId: sent,
  recordType: z.string().min(1),
  jobId: sent,
  workerId: sent,
  submissionId: sent,
  stock: z.strictObject({ stockItemId: sent, locationId: sent, quantity: sent }).nullable(),
});

const id = (raw: unknown) => parseId("ids", raw);

/** A direct cost has no worker and no stock: stock with no worker does not parse (§4.16). */
export function parseCorrection(payload: unknown): Correction {
  const read = correction.parse(payload);
  id(read.recordId);
  const common = { correctionId: id(read.correctionId), jobId: id(read.jobId), submissionId: id(read.submissionId) };
  const workerId = read.workerId === null ? null : id(read.workerId);
  if (read.stock === null) return { ...common, workerId, stock: null };
  const stock = {
    stockItemId: id(read.stock.stockItemId),
    locationId: id(read.stock.locationId),
    quantity: parseChange("quantity", read.stock.quantity),
  };
  return { ...common, workerId: id(workerId), stock };
}

export function parseMutation(payload: unknown): Mutation {
  const read = mutation.parse(payload);
  return {
    mutationId: id(read.mutationId),
    jobId: id(read.jobId),
    workerId: id(read.workerId),
    submissionId: id(read.submissionId),
    stockItemId: id(read.stockItemId),
    locationId: id(read.locationId),
    quantity: parseQuantity("quantity", read.quantity),
  };
}

export function parseEquipmentRecord(payload: unknown): EquipmentRecord {
  const read = equipment.parse(payload);
  return {
    equipmentRecordId: id(read.equipmentRecordId),
    jobId: id(read.jobId),
    workerId: id(read.workerId),
    submissionId: id(read.submissionId),
    assetId: id(read.assetId),
    durationMinutes: read.durationMinutes,
  };
}
