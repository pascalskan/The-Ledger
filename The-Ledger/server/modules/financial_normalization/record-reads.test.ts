import { describe, expect, it } from "vitest";
import { createExecutionContext, toCompanyId } from "../../platform/testing/index";
import { createRecordReads } from "./application/record-reads";
import type { ReadDependencies } from "./application/context";
import type { Chain, StoredRecord } from "./domain/read-model";

// Q5-02 reads a record and its chain in two statements. An approval between them must not answer a
// record that says one thing with a chain that says another.

const [companyId, userId, recordId, jobId] = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`) as [
  string, string, string, string,
];

/** As read before the approval: normalized, with a request waiting. */
const stale: StoredRecord = {
  recordId, jobId, workerId: userId, submittedBy: userId, isDirect: false, submissionId: recordId, lineNo: 1,
  currency: "GBP", originalAmount: "3.75", currentAmount: "3.75", status: "normalized", sequence: 0,
  pendingRequestId: "waiting", approvedBy: userId, approvedAt: new Date(0), position: "p", charge: null,
  payrollRecordId: null,
  detail: {
    recordType: "inventory_mutation", stockItemId: "i", quantity: "2.500", unit: "litre", locationId: "l",
    unitCost: "1.5000",
  },
  current: {
    quantity: "2.500", unitValue: "1.5000", workedSeconds: null, category: null, dateIncurred: null, description: null,
  },
};

/** As read after it: the void the request asked for. */
const chain: Chain = {
  requests: [],
  corrections: [
    {
      correctionId: "c", requestId: "q", sequence: 1, kind: "void", previousAmount: "3.75", correctedAmount: "0.00",
      delta: "-3.75", correctedQuantity: "0.000", correctedUnitValue: "1.5000", correctedWorkedSeconds: null,
      correctedCategory: null, correctedDateIncurred: null, correctedDescription: null, reason: "why",
      approvedBy: userId, approvedAt: new Date(0),
    },
  ],
};

describe("a record read while it is corrected", () => {
  it("answers what its chain says", async () => {
    const deps = {
      run: (_context: unknown, work: (uow: unknown) => unknown) => work({}),
      records: { findRecord: async () => stale, readChain: async () => chain },
      users: { getDisplayNames: async () => [{ userId, displayName: "Ada" }], getUserContexts: async () => [] },
      jobs: { getJobContext: async () => ({ jobId, title: "Rewire", assignedPmId: userId }) },
      inventory: {
        readUsageNames: async () => ({ stockItems: new Map([["i", "Bleach"]]), locations: new Map([["l", "Depot"]]) }),
      },
    } as unknown as ReadDependencies;
    const context = createExecutionContext({
      companyId: toCompanyId(companyId),
      actor: { kind: "user", userId, role: "ceo" },
    });
    expect(await createRecordReads(deps).get(context, recordId)).toMatchObject({
      status: "voided",
      sequence: 1,
      pendingRequestId: null,
      currentAmount: "0.00",
      current: { quantity: "0.000" },
      corrections: [{ sequence: 1 }],
    });
  });
});
