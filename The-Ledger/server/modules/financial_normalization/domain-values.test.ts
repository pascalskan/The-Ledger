import { describe, expect, it } from "vitest";
import { correctionReason } from "./domain/text-rule";
import {
  canVoid,
  latestExpenseDate,
  parseDate,
  parsePeriod,
  statusAfter,
  workDate,
  CLASSIFICATIONS,
  CORRECTION_KINDS,
  COST_MODELS,
  EXPENSE_CATEGORIES,
  INCLUSION_STATUSES,
  RATE_SOURCES,
  RECORD_STATUSES,
  RECORD_TYPES,
  REQUEST_STATUSES,
} from "./domain/values";

// Each list spelled out once, as its frozen document (docs/domain) or the plan writes it.
describe("the lists of codes", () => {
  it("are those of the documents", () => {
    // EXPENSE_DOMAIN, Category Taxonomy.
    expect(EXPENSE_CATEGORIES).toEqual([
      "travel",
      "accommodation",
      "materials",
      "tools_equipment",
      "subcontractor",
      "meals_subsistence",
      "communication",
      "other",
    ]);
    // ASSET_DOMAIN, Cost Model Types.
    expect(COST_MODELS).toEqual(["per_hour", "per_use"]);
    // WORKER_CLASSIFICATION_DOMAIN, on the worker profile.
    expect(CLASSIFICATIONS).toEqual(["employee", "contractor"]);
    // TIMESHEET_DOMAIN.
    expect(RATE_SOURCES).toEqual(["worker_profile", "job_assignment_override"]);
    // EXPENSE_DOMAIN, the billable expense's line.
    expect(INCLUSION_STATUSES).toEqual(["pending_inclusion"]);
    // FINANCIAL_RECORD_CORRECTION_DOMAIN: two types, and the statuses before any sync (C5-03).
    expect(CORRECTION_KINDS).toEqual(["void", "adjustment"]);
    expect(RECORD_STATUSES).toEqual(["normalized", "voided", "adjusted"]);
    // Phase 5 plan §3.4 (the domain calls a waiting request pending approval).
    expect(REQUEST_STATUSES).toEqual(["pending", "approved", "rejected"]);
    // DOMAIN_MODEL_SUMMARY: TimesheetEntry, ExpenseEntry, InventoryMutation, EquipmentUsageRecord,
    // InvoiceLineItem, written as plan §3.2 does.
    expect(RECORD_TYPES).toEqual([
      "timesheet_entry",
      "expense_entry",
      "inventory_mutation",
      "equipment_usage_record",
      "invoice_line_item",
    ]);
  });
});

describe("record lifecycle (§4.1)", () => {
  it("says what the latest correction did", () => {
    expect([statusAfter("void"), statusAfter("adjustment")]).toEqual(["voided", "adjusted"]);
    expect([canVoid("normalized"), canVoid("adjusted"), canVoid("voided")]).toEqual([true, true, false]);
  });
});

describe("dates", () => {
  it("takes the UK date of an instant, summer time included", () => {
    expect(workDate(new Date("2026-06-30T23:30:00Z"))).toBe("2026-07-01");
    expect(workDate(new Date("2026-01-31T23:30:00Z"))).toBe("2026-01-31");
  });

  it("refuses a date that does not exist", () => {
    expect(parseDate("periodStart", "2028-02-29")).toBe("2028-02-29");
    for (const bad of ["2026-02-29", "2026-13-01", "2026-1-01", 20260101]) {
      expect(() => parseDate("periodStart", bad), String(bad)).toThrow();
    }
  });

  it("lets a cost be dated today at UTC+14", () => {
    expect(latestExpenseDate(new Date("2026-03-01T10:00:00Z"))).toBe("2026-03-02");
  });

  it("takes a period that ends today or earlier and not before it starts", () => {
    const now = new Date("2026-03-31T23:30:00Z"); // 1 April in the UK
    expect(parsePeriod("2026-03-01", "2026-04-01", now)).toEqual({ start: "2026-03-01", end: "2026-04-01" });
    expect(() => parsePeriod("2026-03-01", "2026-04-02", now)).toThrow("future");
    expect(() => parsePeriod("2026-03-02", "2026-03-01", now)).toThrow("before");
  });
});

describe("reasons", () => {
  it("needs 10 to 1,000 characters and allows a line feed", () => {
    expect(correctionReason("  wrong job\nentered ")).toBe("wrong job\nentered");
    for (const bad of ["too short", "a".repeat(1001), "tab\there ok then", undefined]) {
      expect(() => correctionReason(bad)).toThrow();
    }
  });
});
