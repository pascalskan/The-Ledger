import { describe, expect, it } from "vitest";
import type { ExecutionContext } from "../../platform";
import { createApproval, type ApprovalDependencies } from "./application/approval";
import { ApprovalRefused } from "./application/effects-answers";

// What an approval writes (§4.7, §7, §8), and which answers of the effects port are faults. The order
// of the checks and the races are in approval.db.test.ts.

const ID = "0b9d9d2e-6a0f-4f53-9a0a-000000000001";
const OTHER = "0b9d9d2e-6a0f-4f53-9a0a-000000000002";
const REASON = "Lunch was not taken off";
const at = new Date("2026-03-02T09:00:00Z");
const hour = new Date("2026-03-02T10:00:00Z");

interface Setup {
  readonly type?: "timesheet" | "report" | "expense";
  readonly header?: Record<string, unknown>;
  readonly actor?: { readonly userId: string; readonly role: "ceo" | "pm" };
  readonly overlaps?: readonly string[];
  /** Timesheets the approver typed or closed. */
  readonly entered?: readonly string[];
  readonly expense?: Record<string, unknown>;
  readonly answer?: (made: unknown) => unknown;
  /** The files of the submission. */
  readonly files?: readonly Record<string, unknown>[];
  /** A report of words only. */
  readonly noLines?: boolean;
  /** A report of two stock lines, for what is asked of the catalogue. */
  readonly twoStockLines?: boolean;
  /** The answer of the judge of named locations. */
  readonly refused?: { readonly code: "LOCATION_NOT_ALLOWED"; readonly lineNos: readonly number[] };
}

function world(setup: Setup = {}) {
  const type = setup.type ?? "timesheet";
  const actor = setup.actor ?? { userId: "m", role: "pm" as const };
  let header: Record<string, unknown> = {
    submissionId: ID, type, jobId: "j", submitterId: "w", shiftId: "s", status: "pending_review", openedAt: at,
    requiresCeo: false, arrivedLate: false, workOf: null, rejectedSubmissionRef: null, offlineQueued: false,
    heldShiftId: null, isDirect: false, ...setup.header,
  };
  const written: unknown[] = [];
  const uow = {
    audit: {
      append: async ({ sourceObjectType: _t, sourceObjectId: _i, jobId: _j, externalReference: _e, ...entry }: Record<string, unknown>) =>
        void written.push(entry),
    },
    events: {
      record: async (event: { eventType: string; payload: unknown }) =>
        void written.push([event.eventType, event.payload]),
    },
  };
  const price = {
    rate: "18.00", rateCurrency: "GBP", rateSource: "worker", rateSetBy: "c", billableSeconds: 3600,
    grossValue: "18.00", billableAdjustmentReason: null as string | null,
  };
  const facts = {
    submissionId: ID, workerId: "w", startedAt: at, endedAt: hour, breakMinutes: 0, workedSeconds: 3600,
    pmClosed: false, pmClosedBy: null, recordedBy: "w", heldShiftId: null, startsBeforeAssignment: false,
    endsAfterRemoval: false, endsAfterCompletion: false,
  };
  const expense = {
    amount: "12.50", currency: "GBP", category: "travel", dateIncurred: "2026-03-02", description: "Bus",
    billableToClient: false, sourceIssueId: null, assignmentRemovedAt: null, directReason: null, ...setup.expense,
  };
  const answer = setup.answer ?? ((made: unknown) => made);
  const given: unknown[] = [];
  const judged: unknown[] = [];
  const take = (input: unknown, made: unknown) => (given.push(input), answer(made) as never);
  const record = (recordType: string) => ({ recordType, recordId: `0b9d9d2e-6a0f-4f53-9a0a-0000000000${recordType.length}` });
  let tokenSeen = "";
  const deps = {
    run: (_context: ExecutionContext, work: (unit: unknown) => Promise<unknown>) => work(uow),
    authority: { lockAndConfirm: async () => undefined },
    users: {
      listActiveUsers: async () => [{ userId: "c" }],
      getUserContexts: async () => [{ userId: "m", role: "pm", status: "active" }],
    },
    jobs: {
      lockJobForSubmission: async () => "active",
      getJobContexts: async () => [],
      getShiftRecord: async () => ({ startedAt: at, endedAt: hour }),
    },
    workerTime: {
      lockWorkerTime: async (_u: unknown, id: string) => void written.push(["locked", id]),
      findApprovedOverlaps: async () =>
        (setup.overlaps ?? []).map((submissionId) => ({ submissionId, jobId: "k", startedAt: at, endedAt: hour })),
      findEnteredByActor: async (_u: unknown, _actor: string, ids: string[]) =>
        ids.filter((id) => (setup.entered ?? []).includes(id)),
    },
    reviews: {
      findHeader: async () => header,
      lockHeader: async () => header,
      markApproved: async (_u: unknown, _id: string, by: string) => {
        header = { ...header, status: "approved" };
        written.push(["approved", by]);
        return hour;
      },
    },
    reviewFacts: {
      findTimesheet: async () => facts,
      findTimesheets: async () => new Map([[ID, facts]]),
      // By the shift of whatever header the test gives.
      findFirstHours: async (_u: unknown, [shiftId]: string[]) =>
        new Map([[shiftId, { submissionId: ID, workedSeconds: 3600, breakMinutes: 0 }]]),
      listIntersecting: async () => new Map(),
      listRelatedExpenses: async () => new Map(),
    },
    pricing: {
      findPrice: async () => ({ ...price }),
      adjustBillable: async (_u: unknown, _id: string, billable: number, reason: string) => {
        Object.assign(price, { billableSeconds: billable, billableAdjustmentReason: reason });
      },
    },
    expenses: {
      findExpense: async () => expense,
      setReceiptOverride: async (_u: unknown, _id: string, reason: string) => void written.push(["override", reason]),
    },
    files: { listForSubmission: async () => setup.files ?? [] },
    reports: {
      findReport: async () => ({
        workSummary: "x", observations: [],
        stockLines: setup.noLines
          ? []
          : Array(setup.twoStockLines ? 2 : 1).fill({ stockItemId: "i", quantity: "2.000", unit: "m", notes: null }),
        equipmentLines: setup.noLines ? [] : [{ assetId: "a", durationMinutes: 5, notes: null }],
      }),
    },
    usageCatalogue: {
      describeUsage: async () => (written.push("described"), { stock: [], assets: [] }),
      judgeNamedLocations: async (_u: unknown, asked: unknown) => {
        written.push("judged");
        judged.push(asked);
        return setup.refused ?? null;
      },
    },
    reads: {
      inScope: async () => ({ assignedPmId: "m" }),
      detailOf: async () => ({ status: header.status }),
    },
    effects: {
      timesheetApproved: async (_u: unknown, input: unknown) => take(input, [record("timesheet_entry")]),
      expenseApproved: async (_u: unknown, input: unknown) =>
        take(input, [record("expense_entry"), record("invoice_line_item")]),
      reportApproved: async (_u: unknown, input: unknown) =>
        take(input, {
          records: setup.noLines ? [] : [record("inventory_mutation"), record("equipment_usage_record")],
          applied: {
            stockLines: setup.noLines
              ? []
              : [{ lineNo: 1, locationId: OTHER, locationName: "Store", unitCost: "1.00", currency: "GBP" }],
            equipmentLines: setup.noLines
              ? []
              : [{ lineNo: 1, costModel: "per_hour", costRate: "2.00", currency: "GBP" }],
          },
        }),
    },
  } as unknown as ApprovalDependencies;

  const context = { actor: { kind: "user", ...actor }, causation: null } as unknown as ExecutionContext;
  /** Approves with the token the detail would give of these facts, unless the body names another. */
  async function approve(body: Record<string, unknown> = {}) {
    const approval = createApproval(deps);
    if (tokenSeen === "") {
      const { flagsAndToken, gatherExpense, gatherReport, gatherTimesheet } = await import("./application/submission-facts");
      const gather = type === "timesheet" ? gatherTimesheet : type === "report" ? gatherReport : gatherExpense;
      tokenSeen = flagsAndToken(header as never, actor.userId, await gather(deps, uow as never, header as never)).token;
    }
    return approval.approve(context, type, ID, { reviewToken: tokenSeen, ...body });
  }
  return { approve, written, given, judged, record };
}

const status = (value: string) => ({ status: value });
const entryOf = (written: unknown[], type: string) =>
  written.find((made) => (made as { entryType?: string }).entryType === type) as { newValue: unknown };
const BASE = { submissionId: ID, jobId: "j", workerId: "w", approvedBy: "m", approvedAt: hour };
const file = (fileId: string, purpose: string, arrived: boolean) => ({
  fileId, purpose, uploadedAt: arrived ? at : null,
});

describe("approving hours", () => {
  it("writes the header, the entries of a lowered and confirmed approval, and one event", async () => {
    const w = world({ overlaps: [OTHER], entered: [OTHER], header: { rejectedSubmissionRef: OTHER } });
    await w.approve({ billableSeconds: 1800, billableAdjustmentReason: REASON, confirmedOverlaps: [OTHER] });

    const made = w.record("timesheet_entry");
    expect(w.written).toEqual([
      ["locked", "w"],
      ["approved", "m"],
      {
        entryType: "timesheet_approved",
        previousValue: status("pending_review"),
        newValue: {
          status: "approved", flags: ["resubmission"], arrivedFileIds: [], workedSeconds: 3600, billableSeconds: 1800,
          rate: "18.00", rateCurrency: "GBP", grossValue: "18.00", approverEnteredHours: false,
        },
        destinationObjectType: made.recordType,
        destinationObjectId: made.recordId,
        metadata: { records: [made] },
      },
      { entryType: "submission_approved", previousValue: status("pending_review"), newValue: status("approved") },
      {
        entryType: "timesheet_billable_hours_adjusted",
        previousValue: { billableSeconds: 3600 },
        newValue: { billableSeconds: 1800, reason: REASON },
      },
      {
        entryType: "timesheet_overlap_confirmed",
        previousValue: undefined,
        newValue: { confirmedOverlaps: [OTHER], confirmedOwnEntry: true },
      },
      ["TimesheetApproved", { submissionId: ID, jobId: "j", submitterId: "w", requiresCeo: false, approvedBy: "m" }],
    ]);
    expect(w.given).toMatchObject([{ workerId: "w", approvedAt: hour, billableSeconds: 1800, grossValue: "18.00" }]);
  });

  it("marks hours the approver typed, and writes nothing more on a repeat", async () => {
    const w = world({ entered: [ID] });
    await w.approve();
    expect(w.written[2]).toMatchObject({ newValue: { approverEnteredHours: true } });
    w.written.length = 0;
    await w.approve();
    expect(w.written).toEqual([["locked", "w"]]);
    expect(w.given).toHaveLength(1);
  });

  it("says so where the only CEO approves their own re-entry, whose work is the author's", async () => {
    const w = world({
      type: "expense",
      actor: { userId: "c", role: "ceo" },
      header: { submitterId: "c", workOf: "w", requiresCeo: true, shiftId: null },
    });
    await w.approve();
    expect(w.written[1]).toMatchObject({ entryType: "expense_approved", newValue: { onlyCeo: true, workOf: "w" } });
    expect(w.given).toMatchObject([{ workerId: "w" }]);
  });
});

describe("approving a cost", () => {
  it("records the missing receipt's reason and the billable mark, each in its own entry", async () => {
    const w = world({ type: "expense", expense: { amount: "25.01", billableToClient: true } });
    await w.approve({ receiptOverrideReason: REASON });
    expect(w.written[0]).toEqual(["override", REASON]);
    expect(w.written.slice(3, 5)).toEqual([
      { entryType: "expense_receipt_override", previousValue: undefined, newValue: { reason: REASON } },
      {
        entryType: "expense_billable_approved",
        previousValue: undefined,
        newValue: { amount: "25.01", currency: "GBP" },
      },
    ]);
  });
});

describe("what the port is given and the entry says", () => {
  it("is the whole of the hours", async () => {
    const w = world();
    await w.approve();
    expect(w.given).toEqual([
      {
        ...BASE, shiftId: "s", startedAt: at, endedAt: hour, breakMinutes: 0, workedSeconds: 3600,
        billableSeconds: 3600, rate: "18.00", rateCurrency: "GBP", rateSource: "worker", grossValue: "18.00",
        billableAdjustmentReason: null, pmClosed: false,
      },
    ]);
  });

  it("is the whole of a cost", async () => {
    const w = world({
      type: "expense",
      header: { arrivedLate: true },
      expense: { billableToClient: true, sourceIssueId: OTHER, amount: "40.00" },
      files: [file(OTHER, "receipt", true)],
    });
    await w.approve();
    expect(w.given).toEqual([
      {
        ...BASE, amount: "40.00", currency: "GBP", category: "travel", dateIncurred: "2026-03-02",
        description: "Bus", billableToClient: true, sourceIssueId: OTHER, receiptFileId: OTHER,
        receiptOverrideReason: null, arrivedLate: true, submittedBy: "w", isDirect: false, directReason: null,
      },
    ]);
    expect(entryOf(w.written, "expense_approved").newValue).toEqual({
      status: "approved", flags: ["arrived_late"], arrivedFileIds: [OTHER], amount: "40.00", currency: "GBP",
      billableToClient: true,
    });
  });

  it("names no worker of a direct cost, and marks it on the entry and the event", async () => {
    const w = world({
      type: "expense",
      actor: { userId: "c", role: "ceo" },
      header: { isDirect: true, submitterId: "c" },
      expense: { directReason: "Paid at the counter" },
      files: [file(OTHER, "receipt", true)],
    });
    await w.approve();
    expect(w.given).toMatchObject([
      { workerId: null, submittedBy: "c", isDirect: true, directReason: "Paid at the counter", approvedBy: "c" },
    ]);
    expect(entryOf(w.written, "expense_approved").newValue).toMatchObject({ isDirect: true });
    expect(w.written.at(-1)).toMatchObject(["ExpenseApproved", { isDirect: true }]);
  });

  it("is the whole of a report", async () => {
    const w = world({ type: "report", files: [file(OTHER, "report_photo", true), file(ID, "report_photo", false)] });
    await w.approve();
    expect(w.given).toEqual([
      {
        ...BASE, shiftId: "s",
        stockLines: [{ lineNo: 1, stockItemId: "i", quantity: "2.000", unit: "m", locationId: null }],
        equipmentLines: [{ lineNo: 1, assetId: "a", durationMinutes: 5 }],
      },
    ]);
    expect(entryOf(w.written, "report_approved").newValue).toEqual({
      status: "approved", flags: ["files_missing"], arrivedFileIds: [OTHER], stockLocations: [],
    });
  });
});

describe("a report", () => {
  it("is described once, and without lines points at no record", async () => {
    const other = { recordType: "note", recordId: OTHER };
    const w = world({ type: "report", noLines: true, answer: (made) => ({ ...(made as object), records: [other] }) });
    await w.approve();
    // Once for the token the test asks for first, and once by the approval.
    expect(w.written.filter((entry) => entry === "described")).toHaveLength(2);
    const entry = w.written.find((made) => (made as { entryType?: string }).entryType === "report_approved");
    expect(entry).toMatchObject({ metadata: { records: [other] } });
    expect(entry).not.toHaveProperty("destinationObjectId");
  });
});

describe("places named by hand (D-45)", () => {
  const stockLocations = [{ lineNo: 2, locationId: ID }];

  it("are judged by the line named and the approver, and a refusal stops before the port and any write", async () => {
    const refused = { code: "LOCATION_NOT_ALLOWED", lineNos: [2] } as const;
    const w = world({ type: "report", twoStockLines: true, refused });
    await expect(w.approve({ stockLocations })).rejects.toMatchObject({
      code: "LOCATION_NOT_ALLOWED",
      details: { lineNos: [2] },
    });
    expect(w.judged).toEqual([{ jobId: "j", actor: { userId: "m", role: "pm" }, lines: stockLocations }]);
    expect(w.given).toEqual([]);
    expect(w.written.at(-1)).toBe("judged");
  });

  it("are not asked about where none is named, so never the automatic choice", async () => {
    const w = world({ type: "report" });
    await w.approve();
    expect(w.given).toHaveLength(1);
    expect(w.judged).toEqual([]);
  });
});

describe("a reason", () => {
  const long = "x".repeat(1001);

  it("is judged after the overlaps, and names the field it was sent in", async () => {
    const hours = { billableSeconds: 1800, billableAdjustmentReason: long };
    await expect(world({ overlaps: [OTHER] }).approve(hours)).rejects.toMatchObject({ code: "OVERLAP_NOT_CONFIRMED" });
    await expect(world().approve(hours)).rejects.toMatchObject({ field: "billableAdjustmentReason" });
    const cost = world({ type: "expense", expense: { amount: "25.01" } });
    await expect(cost.approve({ receiptOverrideReason: long })).rejects.toMatchObject({
      field: "receiptOverrideReason",
    });
  });
});

describe("a stale review token", () => {
  it.each(["timesheet", "report", "expense"] as const)("stops the approval of a %s before the port", async (type) => {
    const w = world({ type });
    await expect(w.approve({ reviewToken: "x" })).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
    expect(w.given).toEqual([]);
  });
});

describe("the port's answer", () => {
  it("is a fault for a cost billed to the client without its invoice line", async () => {
    const w = world({
      type: "expense",
      expense: { billableToClient: true },
      answer: () => [{ recordType: "expense_entry", recordId: OTHER }],
    });
    await expect(w.approve()).rejects.toThrow("invoice_line_item");
  });

  const applied = (change: Record<string, unknown>) => (made: unknown) => {
    const answer = made as { records: unknown[]; applied: Record<string, unknown> };
    return { ...answer, applied: { ...answer.applied, ...change } };
  };
  const line = { lineNo: 1, locationId: OTHER, locationName: "Store", unitCost: "1.00", currency: "GBP" };

  it.each([
    ["no records", "timesheet", () => []],
    ["no expense entry", "expense", () => [{ recordType: "invoice_line_item", recordId: OTHER }]],
    ["no record of a line", "report", (made: unknown) => ({ ...(made as object), records: [] })],
    ["a line left out", "report", applied({ stockLines: [] })],
    ["a line twice", "report", applied({ stockLines: [line, line] })],
    ["a line that is not there", "report", applied({ stockLines: [{ ...line, lineNo: 2 }] })],
    ["an amount as a number", "report", applied({ stockLines: [{ ...line, unitCost: 1 }] })],
    ["one record for two lines", "report", (made: unknown) => {
      const { records, applied } = made as { records: { recordId: string }[]; applied: unknown };
      return { records: records.map((one) => ({ ...one, recordId: OTHER })), applied };
    }],
    ["more records than lines", "report", (made: unknown) => {
      const { records, applied } = made as { records: object[]; applied: unknown };
      return { records: [...records, { recordType: "inventory_mutation", recordId: ID }], applied };
    }],
  ] as const)("is a plain fault with %s", async (_name, type, answer) => {
    const failed = await world({ type, answer }).approve().catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(Error);
    expect((failed as Error).constructor).toBe(Error);
  });

  it("is a fault where the chosen place was not used", async () => {
    const chosen = { stockLocations: [{ lineNo: 1, locationId: ID }] };
    await expect(world({ type: "report" }).approve(chosen)).rejects.toThrow("the chosen location");
  });

  it("passes on its own refusal and a fault, and hides any other refusal", async () => {
    const thrown = (error: Error) => () => {
      throw error;
    };
    const refusal = new ApprovalRefused("LOCATION_NOT_AVAILABLE", [1]);
    await expect(world({ answer: thrown(refusal) }).approve()).rejects.toBe(refusal);
    const fault = new Error("down");
    await expect(world({ answer: thrown(fault) }).approve()).rejects.toBe(fault);
    const { RefusedError } = await import("./domain/errors");
    await expect(world({ answer: thrown(new RefusedError("NOT_FOUND")) }).approve()).rejects.toThrow(
      "failed with RefusedError",
    );
  });
});
