import { describe, expect, it } from "vitest";
import type { ExecutionContext, UnitOfWork } from "../../../platform";
import type { StoredItemCorrection } from "../domain/repositories";
import { createItemCorrections, type ItemCorrectionDependencies } from "./item-correction";

// UC4-17's order and what it writes, with no database.

const PM = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const context = { companyId: "c", actor: { kind: "user", userId: PM, role: "pm" }, causation: null } as unknown as ExecutionContext;
const body = {
  correctionId: ID,
  afterCorrectionNo: 0,
  reason: "The ticket says otherwise",
  changes: [
    { field: "amount", value: "13" },
    { field: "description", value: "Bus, not train" },
  ],
};

const REPORT = {
  workSummary: "Rewired",
  observations: [],
  stockLines: [{ quantity: "2.000", notes: "Box" }, { quantity: "5.000", notes: null }],
  equipmentLines: [{ durationMinutes: 15, notes: "Drill" }],
};

function world({ manager = PM, status = "rejected", taken = false, type = "expense", sender = "w" } = {}) {
  const audit: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const stored: StoredItemCorrection[] = [];
  const header = {
    submissionId: "s", type, jobId: "j", submitterId: sender, workOf: null, status,
  };
  const uow = {
    audit: { append: async (entry: Record<string, unknown>) => void audit.push(entry) },
    events: { record: async (event: Record<string, unknown>) => void events.push(event) },
  } as unknown as UnitOfWork;
  const deps = {
    run: (_context: unknown, work: (unit: UnitOfWork) => Promise<unknown>) => work(uow),
    authority: { lockAndConfirm: async () => {} },
    jobs: { lockJobForSubmission: async () => "closed", getJobContext: async () => ({ assignedPmId: manager }) },
    users: {
      getDisplayNames: async () => [{ userId: PM, displayName: "Pat" }],
      getUserContexts: async () => [{ userId: PM, status: "active" }],
    },
    intake: { now: async () => new Date("2026-03-05T12:00:00Z") },
    reviews: {
      findHeader: async (_unit: unknown, id: string) => ({ ...header, submissionId: id }),
      lockHeader: async (_unit: unknown, id: string) => ({ ...header, submissionId: id }),
    },
    reports: { findReport: async () => REPORT },
    expenses: {
      findExpense: async () => ({
        amount: "12.00", currency: "GBP", category: "travel", dateIncurred: "2026-03-02", description: "Train",
        billableToClient: false,
      }),
    },
    corrections: {
      find: async (_unit: unknown, id: string) => stored.find((c) => c.correctionId === id) ?? null,
      listOf: async () => [...stored],
      insert: async (_unit: unknown, c: Omit<StoredItemCorrection, "correctedAt">) => {
        if (!taken) stored.push({ ...c, correctedAt: new Date(0) });
        return !taken;
      },
    },
  } as unknown as ItemCorrectionDependencies;
  return { commands: createItemCorrections(deps), audit, events, stored };
}

describe("a correction on top", () => {
  it("stores the next number, audits no words but the reason, and records the event", async () => {
    const { commands, audit, events, stored } = world();
    const answer = await commands.correct(context, "s", body);
    expect([answer.created, answer.correction.correctionNo, stored[0]!.changes[0]]).toEqual([
      true, 1, { field: "amount", lineNo: null, previous: "12.00", value: "13.00" },
    ]);
    expect(audit).toMatchObject([{ entryType: "submission_corrected_on_top", newValue: { correctionNo: 1, reason: body.reason } }]);
    const written = JSON.stringify(audit);
    expect(["12.00", "13.00", "description"].every((value) => written.includes(value))).toBe(true);
    expect([written.includes("Train"), written.includes("Bus, not train")]).toEqual([false, false]);
    expect(events).toEqual([
      expect.objectContaining({ eventType: "SubmissionCorrected", payload: { submissionId: "s", jobId: "j", correctionId: ID } }),
    ]);
  });

  it("answers a repeat with the stored one, however the amount is written, and writes nothing", async () => {
    const { commands, audit, stored } = world();
    await commands.correct(context, "s", body);
    const repeat = { ...body, afterCorrectionNo: 7, changes: [{ field: "amount", value: "13.00" }, body.changes[1]!] };
    expect((await commands.correct(context, "s", repeat)).created).toBe(false);
    expect([audit.length, stored.length]).toEqual([1, 1]);
  });

  it.each([
    ["another reason", { reason: "Another reason altogether" }],
    ["another value", { changes: [{ field: "amount", value: "14" }, { field: "description", value: "Bus, not train" }] }],
    ["another field", { changes: [{ field: "currency", value: "EUR" }, { field: "description", value: "Bus, not train" }] }],
    ["fewer changes", { changes: [{ field: "amount", value: "13" }] }],
    ["a value that is none", { changes: [{ field: "amount", value: "x" }, { field: "description", value: "Bus, not train" }] }],
  ])("refuses the id with %s", async (_name, change) => {
    const { commands } = world();
    await commands.correct(context, "s", body);
    await expect(commands.correct(context, "s", { ...body, ...change })).rejects.toMatchObject({
      code: "SUBMISSION_KEY_REUSED",
    });
  });

  it("takes the id from nobody else, and only with its changes in their order", async () => {
    const { commands } = world();
    await commands.correct(context, "s", body);
    const ceo = { ...context, actor: { kind: "user", userId: "33333333-3333-4333-8333-333333333333", role: "ceo" } };
    await expect(commands.correct(ceo as unknown as ExecutionContext, "s", body)).rejects.toMatchObject({
      code: "SUBMISSION_KEY_REUSED",
    });
    await expect(commands.correct(context, "s", { ...body, changes: [...body.changes].reverse() })).rejects.toMatchObject({
      code: "SUBMISSION_KEY_REUSED",
    });
  });

  it("takes as previous what the stored line of stock or equipment says", async () => {
    const { commands } = world({ type: "report" });
    const { correction } = await commands.correct(context, "s", {
      ...body,
      changes: [
        { field: "stockLines.quantity", lineNo: 2, value: "6" },
        { field: "stockLines.notes", lineNo: 1, value: "Bag" },
        { field: "equipmentLines.durationMinutes", lineNo: 1, value: 20 },
        { field: "equipmentLines.notes", lineNo: 1, value: null },
      ],
    });
    expect(correction.changes.map((c) => c.previous)).toEqual(["5.000", "Box", 15, "Drill"]);
  });

  it("takes the same body and id for no other item and no other line", async () => {
    const { commands } = world({ type: "report" });
    const onLine = (lineNo: number) => ({ ...body, changes: [{ field: "stockLines.quantity", lineNo, value: "6" }] });
    await commands.correct(context, "s", onLine(1));
    for (const [item, lineNo] of [["another", 1], ["s", 2]] as const) {
      await expect(commands.correct(context, item, onLine(lineNo))).rejects.toMatchObject({
        code: "SUBMISSION_KEY_REUSED",
      });
    }
  });

  it("refuses a pending or an own item before it looks at the number", async () => {
    const wrongNumber = { ...body, afterCorrectionNo: 3 };
    await expect(world({ status: "pending_review" }).commands.correct(context, "s", wrongNumber)).rejects.toMatchObject({
      code: "CORRECTION_NOT_ALLOWED",
    });
    await expect(world({ sender: PM }).commands.correct(context, "s", wrongNumber)).rejects.toMatchObject({
      code: "OWN_SUBMISSION",
    });
  });

  it("answers a number that is not the last before it reads the fields, and takes no 101st", async () => {
    const unknown = { ...body, changes: [{ field: "nope", value: "x" }] };
    await expect(world().commands.correct(context, "s", { ...unknown, afterCorrectionNo: 1 })).rejects.toMatchObject({
      code: "CONTENT_CHANGED",
    });
    const filled = (count: number) => {
      const made = world();
      for (let n = 1; n <= count; n += 1) {
        made.stored.push({
          correctionId: `c${n}`, submissionId: "s", correctionNo: n, correctedBy: PM, reason: body.reason,
          changes: [], correctedAt: new Date(0),
        });
      }
      return made.commands;
    };
    await expect(filled(100).correct(context, "s", { ...unknown, afterCorrectionNo: 100 })).rejects.toMatchObject({
      code: "CORRECTION_NOT_ALLOWED",
    });
    const hundredth = await filled(99).correct(context, "s", { ...body, afterCorrectionNo: 99 });
    expect([hundredth.created, hundredth.correction.correctionNo]).toEqual([true, 100]);
  });

  it("refuses out of its scope before anything, a number that is not the last, and an id another item took", async () => {
    await expect(world({ manager: "other", status: "pending_review" }).commands.correct(context, "s", body)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(world().commands.correct(context, "s", { ...body, afterCorrectionNo: 1 })).rejects.toMatchObject({
      code: "CONTENT_CHANGED",
    });
    const raced = world({ taken: true });
    await expect(raced.commands.correct(context, "s", body)).rejects.toMatchObject({ code: "SUBMISSION_KEY_REUSED" });
    expect([raced.audit, raced.events]).toEqual([[], []]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["no changes", { changes: [] }],
    ["51 changes", { changes: Array.from({ length: 51 }, () => ({ field: "amount", value: "13" })) }],
    ["a change with no value", { changes: [{ field: "amount" }] }],
    ["a key that is not allowed", { status: "approved" }],
  ])("refuses a body with %s before any row is read", async (_name, change) => {
    const { commands } = world();
    expect(() => commands.correct(context, "s", { ...body, ...change })).toThrow(expect.objectContaining({ code: "VALIDATION_ERROR" }));
  });
});
