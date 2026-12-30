import { describe, expect, it } from "vitest";
import { isSameEquipmentRecord, isSameMutation, type EquipmentRecord, type Mutation } from "./domain/applied-usage";

// What makes a second event of one id the same event (§4.7): every field, one at a time.

const mutation: Mutation = {
  mutationId: "m", jobId: "j", workerId: "w", submissionId: "s", stockItemId: "i", locationId: "l", quantity: "2.500",
};
const record: EquipmentRecord = {
  equipmentRecordId: "e", jobId: "j", workerId: "w", submissionId: "s", assetId: "a", durationMinutes: 45,
};

describe("a mutation applied already", () => {
  // As stored: the quantity negated.
  const applied = { ...mutation, quantity: "-2.500" };

  it("is the one sent", () => {
    expect(isSameMutation(applied, mutation)).toBe(true);
  });

  it.each<Partial<Mutation>>([
    { jobId: "x" },
    { workerId: "x" },
    { submissionId: "x" },
    { stockItemId: "x" },
    { locationId: "x" },
    { quantity: "2.501" },
  ])("is another with %o", (change) => {
    expect(isSameMutation(applied, { ...mutation, ...change })).toBe(false);
  });
});

describe("an equipment record applied already", () => {
  it("is the one sent", () => {
    expect(isSameEquipmentRecord(record, { ...record })).toBe(true);
  });

  it.each<Partial<EquipmentRecord>>([
    { jobId: "x" },
    { workerId: "x" },
    { submissionId: "x" },
    { assetId: "x" },
    { durationMinutes: 46 },
  ])("is another with %o", (change) => {
    expect(isSameEquipmentRecord(record, { ...record, ...change })).toBe(false);
  });
});
