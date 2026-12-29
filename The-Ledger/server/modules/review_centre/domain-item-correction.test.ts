import { describe, expect, it } from "vitest";
import { asStored, assertCorrectionAllowed, planChanges, type ItemChange, type OriginalContent } from "./domain/item-correction";

// The fields, values and refusals of a correction on top (§4.16a) with no store.

const timesheet: OriginalContent = {
  fields: {
    startedAt: "2026-03-02T09:00:00.000Z",
    endedAt: "2026-03-02T17:00:00.000Z",
    breakMinutes: 0,
    workedSeconds: 3600,
    notes: null,
  },
  lines: {},
};
const expense: OriginalContent = {
  fields: {
    amount: "12.00",
    currency: "GBP",
    category: "travel",
    dateIncurred: "2026-03-02",
    description: "Train",
    billableToClient: false,
  },
  lines: {},
};
const report: OriginalContent = {
  fields: { workSummary: "Rewired" },
  lines: {
    observations: [{ type: "completed", description: "Seen" }],
    stockLines: [{ quantity: "2.000", notes: null }],
    equipmentLines: [{ durationMinutes: 15, notes: "Drill" }],
  },
};
const change = (field: string, value: unknown, lineNo: number | null = null) => ({ field, value, lineNo });
const NOW = new Date("2026-03-05T12:00:00Z");
const item = { type: "expense", status: "rejected", submitterId: "s", workOf: null } as const;

describe("assertCorrectionAllowed", () => {
  it.each(["s", "a"])("refuses %s their own, the sender or the author, before the status", (actor) => {
    expect(() => assertCorrectionAllowed({ ...item, status: "pending_review", workOf: "a" }, actor, [])).toThrow(
      "OWN_SUBMISSION",
    );
  });

  it.each(["pending_review", "withdrawn"] as const)("takes no %s item", (status) => {
    expect(() => assertCorrectionAllowed({ ...item, status }, "m", [])).toThrow("CORRECTION_NOT_ALLOWED");
  });

  it.each(["timesheet", "expense"] as const)("sends an approved %s to its record", (type) => {
    expect(() => assertCorrectionAllowed({ ...item, type, status: "approved" }, "m", [])).toThrow("CORRECT_THE_RECORD");
  });

  it.each(["stockLines.quantity", "stockLines.notes", "equipmentLines.durationMinutes", "equipmentLines.notes"])(
    "sends %s of an approved report to its record, and takes it on a rejected one",
    (field) => {
      const approved = { ...item, type: "report", status: "approved" } as const;
      expect(() => assertCorrectionAllowed(approved, "m", [change(field, 1, 1)])).toThrow("CORRECT_THE_RECORD");
      assertCorrectionAllowed({ ...approved, status: "rejected" }, "m", [change(field, 1, 1)]);
      assertCorrectionAllowed(approved, "m", [change("workSummary", "x"), change("observations.type", "x", 1)]);
    },
  );
});

describe("planChanges", () => {
  it("takes every field of each type, with what is stored as previous", () => {
    expect(
      planChanges(
        "timesheet",
        [
          change("startedAt", "2026-03-02T10:00:00+01:00"),
          change("endedAt", "2026-03-02T16:00:00Z"),
          change("breakMinutes", 5),
          change("workedSeconds", 3000),
          change("notes", "Late start"),
        ],
        { ...timesheet, fields: { ...timesheet.fields, startedAt: "2026-03-02T08:00:00.000Z" } },
        [],
        NOW,
      ).map((c) => [c.previous, c.value]),
    ).toEqual([
      ["2026-03-02T08:00:00.000Z", "2026-03-02T09:00:00.000Z"],
      ["2026-03-02T17:00:00.000Z", "2026-03-02T16:00:00.000Z"],
      [0, 5],
      [3600, 3000],
      [null, "Late start"],
    ]);
    const money = planChanges(
      "expense",
      [
        change("amount", "13"),
        change("currency", "EUR"),
        change("category", "materials"),
        change("dateIncurred", "2026-03-03"),
        change("description", " Bus "),
        change("billableToClient", true),
      ],
      expense,
      [],
      NOW,
    );
    expect(money.map((c) => c.value)).toEqual(["13.00", "EUR", "materials", "2026-03-03", "Bus", true]);
    const lines = planChanges(
      "report",
      [
        change("workSummary", "Refitted"),
        change("observations.type", "defect", 1),
        change("observations.description", "Loose", 1),
        change("stockLines.quantity", "3", 1),
        change("stockLines.notes", "Spare", 1),
        change("equipmentLines.durationMinutes", 20, 1),
        change("equipmentLines.notes", "  ", 1),
      ],
      report,
      [],
      NOW,
    );
    expect(lines.map((c) => [c.previous, c.value])).toEqual([
      ["Rewired", "Refitted"],
      ["completed", "defect"],
      ["Seen", "Loose"],
      ["2.000", "3.000"],
      [null, "Spare"],
      [15, 20],
      ["Drill", null],
    ]);
  });

  it("takes the last correction of the same field and line as previous, null included", () => {
    const earlier: ItemChange[] = [
      { field: "equipmentLines.notes", lineNo: 1, previous: "Drill", value: "Saw" },
      { field: "equipmentLines.notes", lineNo: 1, previous: "Saw", value: null },
      { field: "workSummary", lineNo: null, previous: "Rewired", value: "Refitted" },
    ];
    const [next] = planChanges("report", [change("equipmentLines.notes", "Drill", 1)], report, earlier, NOW);
    expect(next!.previous).toBeNull();
  });

  it("takes as previous what an earlier correction said of the same line, not of another", () => {
    const two = { ...report, lines: { stockLines: [{ quantity: "2.000", notes: null }, { quantity: "5.000", notes: null }] } };
    const earlier: ItemChange[] = [{ field: "stockLines.quantity", lineNo: 1, previous: "2.000", value: "3.000" }];
    const [next] = planChanges("report", [change("stockLines.quantity", "6", 2)], two, earlier, NOW);
    expect(next!.previous).toBe("5.000");
  });

  it("takes no time ahead of the clock", () => {
    const at = (field: string, value: string) => () => planChanges("timesheet", [change(field, value)], timesheet, [], NOW);
    expect(at("endedAt", "2026-03-05T12:00:00.000Z")).not.toThrow();
    for (const field of ["startedAt", "endedAt"]) {
      expect(at(field, "2026-03-05T12:00:00.001Z")).toThrow(expect.objectContaining({ field: "changes" }));
    }
  });

  it("takes a time without seconds, and a cost's date of tomorrow somewhere on earth, and no later one", () => {
    expect(planChanges("timesheet", [change("endedAt", "2026-03-02T19:00+01:00")], timesheet, [], NOW)[0]!.value).toBe(
      "2026-03-02T18:00:00.000Z",
    );
    const dated = (day: string) => planChanges("expense", [change("dateIncurred", day)], expense, [], NOW);
    expect(dated("2026-03-06")[0]!.value).toBe("2026-03-06");
    expect(() => dated("2026-03-07")).toThrow(expect.objectContaining({ field: "changes" }));
  });

  it.each<[string, "timesheet" | "expense" | "report", ReturnType<typeof change>[]]>([
    ["a field of another type", "expense", [change("workSummary", "x")]],
    ["a field nobody corrects", "expense", [change("jobId", "x")]],
    ["a line's item", "report", [change("stockLines.stockItemId", "x", 1)]],
    ["a name of the object itself", "report", [change("constructor", "x")]],
    ["a line kind of the object itself", "report", [change("toString.name", "x", 1)]],
    ["an unknown line", "report", [change("stockLines.quantity", "3", 9)]],
    ["line 0", "report", [change("stockLines.quantity", "3", 0)]],
    ["a line field with no line", "report", [change("stockLines.quantity", "3")]],
    ["a line on a field of the item", "report", [change("workSummary", "x", 1)]],
    ["a field twice", "expense", [change("amount", "13"), change("amount", "14")]],
    ["what it says already", "expense", [change("amount", "12")]],
    ["a number for money", "expense", [change("amount", 13)]],
    ["no amount", "expense", [change("amount", "0")]],
    ["a day that is none", "expense", [change("dateIncurred", "2026-02-30")]],
    ["30 February in a time", "timesheet", [change("startedAt", "2026-02-30T09:00:00Z")]],
    ["the hour 24", "timesheet", [change("startedAt", "2026-03-02T24:00:00Z")]],
    ["four fraction digits", "timesheet", [change("startedAt", "2026-03-02T08:00:00.0000Z")]],
    ["a time with no offset", "timesheet", [change("startedAt", "2026-03-02T09:00:00")]],
    ["a break below nothing", "timesheet", [change("breakMinutes", -1)]],
    ["part of a minute", "report", [change("equipmentLines.durationMinutes", 1.5, 1)]],
    ["no description", "expense", [change("description", null)]],
    ["text for a truth", "expense", [change("billableToClient", "true")]],
  ])("refuses %s", (_name, type, changes) => {
    const original = { timesheet, expense, report }[type];
    expect(() => planChanges(type, changes, original, [], NOW)).toThrow(
      expect.objectContaining({ name: "InvalidValueError", field: "changes" }),
    );
  });
});

describe("asStored", () => {
  it("answers the values as they are stored, or null for one that is none", () => {
    expect(asStored("expense", [change("amount", "013.0")])).toEqual([change("amount", "13.00")]);
    expect(asStored("expense", [change("amount", "a lot")])).toBeNull();
    expect(asStored("expense", [change("workSummary", "x")])).toBeNull();
  });
});
