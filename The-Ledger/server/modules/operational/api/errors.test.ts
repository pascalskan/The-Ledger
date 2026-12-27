import { describe, expect, it } from "vitest";
import { AppError, ValidationError } from "../../../platform";
import { InvalidValueError, RefusedError, SiteArchivedError, type FieldName } from "../application/refusals";
import { toHttpError } from "./errors";

describe("the refusals of §6.4", () => {
  it.each([
    ["ID_IN_USE", 409],
    ["PROFILE_EXISTS", 409],
    ["OWN_PAY", 403],
    ["NOT_ELIGIBLE", 422],
    ["INVALID_TRANSITION", 422],
  ] as const)("answers %s with %i", (code, status) => {
    expect(toHttpError(new RefusedError(code))).toMatchObject({ code, status });
  });

  it("answers an archived site with SITE_ARCHIVED", () => {
    expect(toHttpError(new SiteArchivedError())).toMatchObject({ code: "SITE_ARCHIVED", status: 422 });
  });

  it("refuses a bad id of a shown clash as the request's fault", () => {
    expect(toHttpError(new InvalidValueError("overrideConflicts", "format", "x"))).toBeInstanceOf(ValidationError);
  });

  it("names the field of a request value, and leaves a fault of ours and another's error alone", () => {
    const mapped = toHttpError(new InvalidValueError("address.city", "required", "Enter a value."));
    expect(mapped).toBeInstanceOf(ValidationError);
    for (const error of [
      new InvalidValueError("workerIds" as FieldName, "too_long", "x"),
      new AppError("OVERLAP_NOT_CONFIRMED", 409, "x"),
      new Error("x"),
    ]) {
      expect(toHttpError(error)).toBe(error);
    }
  });
});
