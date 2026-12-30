import { z } from "zod";
import { parseQuantity } from "../domain/decimal";
import { parseId } from "../domain/ids";
import type { EquipmentRecord, Mutation } from "../domain/applied-usage";

// The strict payloads of §4.7: every field, and no other, so no cost. What does not parse throws, and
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

const id = (raw: unknown) => parseId("ids", raw);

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
