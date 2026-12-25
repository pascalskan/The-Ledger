import { describe, expect, it } from "vitest";
import { AppError, ForbiddenError, NotFoundError, ValidationError } from "../../platform";
import { configurationPatchSchema, parseConfigurationPatch } from "./api/configuration-schema";
import { toHttpError } from "./api/router";
import {
  InvalidValueError,
  NotAuthorisedError,
  TenantNotActiveError,
  TenantNotFoundError,
} from "./application/configuration-service";
import { Address, ContactEmail, ContactPhone, LegalName, WebsiteUrl } from "./domain/values";

// The API layer's schema and error mapping (Phase 1 spec §6.2, §6.3), without a server.

const VALUE_OBJECTS = {
  legalName: LegalName,
  address: Address,
  contactEmail: ContactEmail,
  contactPhone: ContactPhone,
  website: WebsiteUrl,
};
const astral = "\u{1F600}";
const INPUTS = [
  "", " ", "x", " x ", "a\tb", "a\nb", "\ta\n", "a\u0000", "a\u007f", "a\u2028b", "\ud800", "07x", "+44 (0) 1.2/3-4",
  "a@b", "a@b.c", "a@b.co", " a@b.co ", "x y@z.co", "a@@b.co", `a@b.${astral}`, "http://", "http://x", "https://a b",
  "ftp://x", "javascript:alert(1)", "HTTP://x",
  ...[40, 41, 200, 201, 254, 255, 300, 301, 500, 501].flatMap((n) => ["a".repeat(n), "1".repeat(n), astral.repeat(n)]),
  `https://${"a".repeat(292)}`, `https://${"a".repeat(293)}`, `${"a".repeat(249)}@b.co`, `${"a".repeat(250)}@b.co`,
];

describe("the schema and the value objects", () => {
  it.each(Object.entries(VALUE_OBJECTS))("give the same result for %s", (field, ValueObject) => {
    for (const input of INPUTS) {
      let refusal: string | undefined;
      try {
        new ValueObject(input);
      } catch (error) {
        refusal = (error as InvalidValueError).message;
      }
      const parsed = configurationPatchSchema.safeParse({ [field]: input });
      expect(parsed.success, JSON.stringify(input)).toBe(refusal === undefined);
      if (parsed.success) expect(parsed.data).toStrictEqual({ [field]: input });
      else expect(parsed.error.issues.map((issue) => issue.message), JSON.stringify(input)).toEqual([refusal]);
    }
  });
});

// What is not text is refused by both, in the same words.
describe("the schema and the value objects, for what is not text", () => {
  const NOT_TEXT = [7, true, [], ["x"], {}, { legalName: "x" }];
  const cases = Object.keys(VALUE_OBJECTS).flatMap((field) =>
    // Null clears a field, except the name, which cannot be empty.
    (field === "legalName" ? [...NOT_TEXT, null] : NOT_TEXT).map((value) => [field, value] as const),
  );
  it.each(cases)("%s: %j", (field, value) => {
    const ValueObject = VALUE_OBJECTS[field as keyof typeof VALUE_OBJECTS];
    let refusal: string | undefined;
    try {
      new ValueObject(value as unknown as string);
    } catch (error) {
      refusal = (error as InvalidValueError).message;
    }
    expect(refusal).toBeDefined();
    expect(() => parseConfigurationPatch({ [field]: value })).toThrow(
      expect.objectContaining({ details: { [field]: [refusal] } }),
    );
  });
});

describe("a body with nothing to change", () => {
  it.each([undefined, null, {}, [], [{ legalName: "x" }], "x", 1, true])("is refused under body: %j", (body) => {
    expect(() => parseConfigurationPatch(body)).toThrow(
      expect.objectContaining({ details: { body: ["Send at least one field to change, as JSON."] } }),
    );
  });
});

describe("the error mapping", () => {
  it.each([
    [new NotAuthorisedError(), ForbiddenError, { status: 403, code: "FORBIDDEN" }],
    [new TenantNotActiveError("suspended"), AppError, { status: 403, code: "TENANT_SUSPENDED", safeMessage: "This account is suspended." }],
    [new TenantNotActiveError("terminated"), AppError, { status: 403, code: "TENANT_TERMINATED", safeMessage: "This account has been closed." }],
    [new TenantNotFoundError(), NotFoundError, { status: 404, code: "NOT_FOUND" }],
    [new InvalidValueError("address", "too_long", "This text is too long."), ValidationError, { status: 400, details: { address: ["This text is too long."] } }],
    [new InvalidValueError("configuration", "required", "Enter a value."), ValidationError, { status: 400, details: { body: ["Send at least one field to change, as JSON."] } }],
  ])("maps %o", (error, type, expected) => {
    const mapped = toHttpError(error);
    expect(mapped).toBeInstanceOf(type);
    expect(mapped).toMatchObject(expected);
  });

  it("leaves every other error to the platform", () => {
    const busy = Object.assign(new Error("lock"), { code: "55P03" });
    expect(toHttpError(busy)).toBe(busy);
  });
});
