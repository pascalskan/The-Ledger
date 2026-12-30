import { describe, expect, it } from "vitest";
import { AppError, ValidationError } from "../../../platform";
import { InvalidValueError, RefusedError, type RefusalCode } from "../application/refusals";
import { asPort, toHttpError, toRouteError } from "./errors";

// Phase 4 spec §6.4: the status of every code.

const STATUSES: Readonly<Record<RefusalCode, number>> = {
  SUBMISSION_LIMIT_REACHED: 429,
  FORBIDDEN: 403,
  OWN_SUBMISSION: 403,
  CEO_REQUIRED: 403,
  NOT_FOUND: 404,
  SHIFT_NOT_FOUND: 404,
  ISSUE_NOT_FOUND: 404,
  SUBMISSION_KEY_REUSED: 409,
  FILE_ID_IN_USE: 409,
  OVERLAP_NOT_CONFIRMED: 409,
  TIMESHEET_EXISTS: 409,
  REPORT_EXISTS: 409,
  CORRECTION_EXISTS: 409,
  ALREADY_DECIDED: 409,
  REVIEW_STARTED: 409,
  UNFINISHED_ITEMS: 409,
  CORRECT_THE_RECORD: 409,
  CONTENT_CHANGED: 409,
  OPEN_REQUIRED: 409,
  ISSUE_UNACKNOWLEDGED: 422,
  GRACE_PERIOD_ENDED: 422,
  HOURS_ABOVE_LIMIT: 422,
  JOB_NOT_OPEN: 422,
  JOB_NOT_ACTIVE: 422,
  SHIFT_NOT_ENDED: 422,
  CORRECTION_REQUIRED: 422,
  CORRECTION_NOT_ALLOWED: 422,
  USAGE_NOT_AVAILABLE: 422,
  RECEIPT_REASON_REQUIRED: 422,
  REASON_REQUIRED: 422,
  BILLABLE_OUT_OF_RANGE: 422,
  LOCATION_NOT_AVAILABLE: 422, LOCATION_NOT_ALLOWED: 422,
  INVALID_TRANSITION: 422,
  SHIFT_IN_PROGRESS: 422,
  UPLOAD_CLOSED: 422,
  UPLOAD_MISSING: 422,
  UPLOAD_MISMATCH: 422,
  APPROVAL_UNAVAILABLE: 503,
  FILES_UNAVAILABLE: 503,
};

describe("the domain's refusals as errors", () => {
  it.each(Object.entries(STATUSES) as [RefusalCode, number][])("answers %s with %d", (code, status) => {
    expect(toHttpError(new RefusedError(code, { a: 1 }))).toMatchObject({ code, status, details: { a: 1 } });
    expect(toHttpError(new RefusedError(code))).toBeInstanceOf(AppError);
  });

  it("answers a refused value as a 400 at a route, and as a fault at a port", async () => {
    const value = new InvalidValueError("amount", "format", "Amount is not a valid amount.");
    expect(toRouteError(value)).toBeInstanceOf(ValidationError);
    expect(toRouteError(value)).toMatchObject({ details: { amount: ["Amount is not a valid amount."] } });
    await expect(asPort(async () => Promise.reject(value))()).rejects.toBe(value);
    const fault = new Error("fault");
    expect(toRouteError(fault)).toBe(fault);
  });
});
