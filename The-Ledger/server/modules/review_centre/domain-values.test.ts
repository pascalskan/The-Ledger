import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORIES,
  ISSUE_STATUSES,
  ISSUE_TYPES,
  OBSERVATION_TYPES,
  parseExpenseCategory,
  parseIssueType,
  parseObservationType,
  parseSeverity,
  parseSubmissionType,
  SEVERITIES,
  SUBMISSION_FLAGS,
  SUBMISSION_STATUSES,
  SUBMISSION_TYPES,
} from "./domain/codes";
import { InvalidValueError } from "./domain/errors";
import { expenseAmount, Money } from "./domain/money";
import { CloseReason, RejectionReason } from "./domain/reason";
import { WorkedTime } from "./domain/worked-time";

const rule = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof InvalidValueError) return `${error.field}:${error.rule}`;
    throw error;
  }
  return "accepted";
};

describe("code lists", () => {
  it("holds the codes of the specification", () => {
    expect(SUBMISSION_TYPES).toEqual(["timesheet", "report", "expense"]);
    expect(SUBMISSION_STATUSES).toEqual(["pending_review", "approved", "rejected", "withdrawn"]);
    expect(ISSUE_STATUSES).toEqual(["open", "acknowledged", "in_progress", "resolved", "closed"]);
    expect(SEVERITIES).toEqual(["informational", "operational", "safety", "critical"]);
    expect([EXPENSE_CATEGORIES.length, ISSUE_TYPES.length, OBSERVATION_TYPES.length]).toEqual([8, 9, 6]);
    expect(new Set(SUBMISSION_FLAGS).size).toBe(23);
  });

  it.each([
    ["submissionType", parseSubmissionType, "expense"],
    ["severity", parseSeverity, "critical"],
    ["issueType", parseIssueType, "access"],
    ["category", parseExpenseCategory, "travel"],
    ["observationType", parseObservationType, "defect"],
  ] as const)("matches a %s exactly", (field, parse, code) => {
    expect(parse(code)).toBe(code);
    for (const raw of [code.toUpperCase(), ` ${code}`, "", 1, null, undefined]) {
      expect(rule(() => parse(raw))).toBe(`${field}:format`);
    }
  });
});

describe("Money", () => {
  it.each([
    ["500", "500.00", 50_000n],
    ["500.5", "500.50", 50_050n],
    ["007.01", "7.01", 701n],
    ["0", "0.00", 0n],
    ["999999999999999999.99", "999999999999999999.99", 99_999_999_999_999_999_999n],
  ])("reads %s as whole pence", (raw, amount, minor) => {
    const money = new Money(raw, "GBP");
    expect([money.amount, money.minor, money.currency]).toEqual([amount, minor, "GBP"]);
  });

  it.each(["", "1.234", "-1", "1e3", "1,000", " 1", "1.", ".5", "1234567890123456789"])(
    "refuses the amount %j",
    (raw) => {
      expect(rule(() => new Money(raw, "GBP"))).toBe("amount:format");
    },
  );

  it("refuses a number and a currency that is not three capitals", () => {
    expect(rule(() => new Money(12.5, "GBP"))).toBe("amount:type");
    for (const currency of ["gbp", "GB", "GBPP", "", null]) {
      expect(rule(() => new Money("1.00", currency))).toBe("currency:format");
    }
  });

  it("holds an expense to more than nothing and to its column", () => {
    expect(expenseAmount("0.01", "GBP").minor).toBe(1n);
    expect(expenseAmount("9999999999.99", "EUR").amount).toBe("9999999999.99");
    expect(rule(() => expenseAmount("0.00", "GBP"))).toBe("amount:out_of_range");
    expect(rule(() => expenseAmount("10000000000.00", "GBP"))).toBe("amount:out_of_range");
  });
});

describe("WorkedTime", () => {
  it("is whole seconds, one at least, with no maximum", () => {
    expect(new WorkedTime(1).seconds).toBe(1);
    expect(new WorkedTime(3_000_000).seconds).toBe(3_000_000);
    expect(rule(() => new WorkedTime(0))).toBe("workedSeconds:out_of_range");
    for (const raw of [1.5, Number.NaN, 2 ** 53, "60"]) {
      expect(rule(() => new WorkedTime(raw))).toBe("workedSeconds:type");
    }
  });
});

describe.each([
  ["RejectionReason", RejectionReason],
  ["CloseReason", CloseReason],
])("%s", (_name, Reason) => {
  it("is 10 to 1,000 code points after trimming", () => {
    expect(new Reason("  Wrong date  ").value).toBe("Wrong date");
    expect(new Reason("x".repeat(1000)).value).toHaveLength(1000);
    expect(new Reason("\u{1F600}".repeat(1000)).value).toHaveLength(2000);
    expect(rule(() => new Reason("123456789"))).toBe("reason:too_short");
    // Ten units, five code points.
    expect(rule(() => new Reason("\u{1F600}".repeat(5)))).toBe("reason:too_short");
    expect(rule(() => new Reason("   123456789   "))).toBe("reason:too_short");
    expect(rule(() => new Reason("x".repeat(1001)))).toBe("reason:too_long");
    expect(rule(() => new Reason("x".repeat(5000)))).toBe("reason:too_long");
    expect(rule(() => new Reason("     "))).toBe("reason:required");
    expect(rule(() => new Reason(undefined))).toBe("reason:type");
  });

  it("allows line feeds and no other control character", () => {
    expect(new Reason("first line\nsecond").value).toBe("first line\nsecond");
    expect(rule(() => new Reason("first line\r\nsecond"))).toBe("reason:forbidden_characters");
    expect(rule(() => new Reason("a null\u0000 inside"))).toBe("reason:forbidden_characters");
    expect(rule(() => new Reason("half a pair \ud800 here"))).toBe("reason:forbidden_characters");
  });
});
