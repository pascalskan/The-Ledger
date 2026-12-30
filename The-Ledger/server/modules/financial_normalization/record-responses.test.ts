import { describe, expect, it } from "vitest";
import { correctionSchema, recordSchema, requestSchema } from "./api/record-responses";
import { sightOf } from "./application/context";

// §6.2: the output schemas are strict, one for each reader's sight and each kind of record.

const ceo = sightOf({ userId: "c", role: "ceo" });
const pm = sightOf({ userId: "p", role: "pm" });
const person = { userId: "u", displayName: "Ada", archived: false };

/** A manager's labour record, which the CEO's schema would find incomplete. */
const hours = {
  recordId: "r", jobId: "j", jobTitle: "Rewire", worker: person, isDirect: false, addedBy: null, submissionId: "s",
  lineNo: 0, currency: "GBP", status: "normalized", sequence: 0, pendingRequestId: null, approvedBy: person,
  approvedAt: new Date(0), charge: null, recordType: "timesheet_entry",
  detail: {
    shiftId: "h", startedAt: new Date(0), endedAt: new Date(0), workDate: "2026-01-01", breakMinutes: 0,
    workedSeconds: 1, billableSeconds: 1, pmClosed: false, classification: "employee",
  },
  current: { workedSeconds: 1, billableSeconds: 1 },
};

describe("what may be sent", () => {
  it("refuses a manager a key of pay, at any depth, and any key it does not list", () => {
    const schema = recordSchema(pm);
    expect(schema.safeParse(hours).success).toBe(true);
    for (const more of [
      { originalAmount: "1.00" },
      { payrollRecordId: null },
      { detail: { ...hours.detail, rate: "1.00" } },
      { current: { ...hours.current, rate: "1.00" } },
      { detail: { ...hours.detail, billableAdjustmentReason: null } },
      { unknown: 1 },
    ]) {
      expect([more, schema.safeParse({ ...hours, ...more }).success]).toEqual([more, false]);
    }
    expect(recordSchema(ceo).safeParse(hours).success).toBe(false);
  });

  it("holds the chain of hours to the same", () => {
    const correction = {
      correctionId: "c", requestId: "q", sequence: 1, kind: "adjustment", correctedQuantity: 1, correctedWorkedSeconds: 1,
      previousCategory: null, correctedCategory: null, previousDateIncurred: null, correctedDateIncurred: null,
      previousDescription: null, correctedDescription: null, reason: "why", approvedBy: person, approvedAt: new Date(0),
    };
    const request = {
      requestId: "q", recordId: "r", recordType: "timesheet_entry", jobId: "j", kind: "adjustment", reason: "why",
      values: {}, baseSequence: 0, requestedBy: person, requestedAt: new Date(0), status: "pending", decidedBy: null,
      decidedAt: null, decisionNote: null, valuesHidden: true,
    };
    const corrected = correctionSchema(pm, "timesheet_entry");
    const asked = requestSchema(pm, "timesheet_entry");
    expect([corrected.safeParse(correction).success, asked.safeParse(request).success]).toEqual([true, true]);
    expect(corrected.safeParse({ ...correction, delta: "1.00" }).success).toBe(false);
    expect(corrected.safeParse({ ...correction, correctedUnitValue: "1.00" }).success).toBe(false);
    expect(asked.safeParse({ ...request, values: { rate: "1.00" } }).success).toBe(false);
  });
});
