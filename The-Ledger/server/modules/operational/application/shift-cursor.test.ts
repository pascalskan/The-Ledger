import { describe, expect, it } from "vitest";
import type { ZodType, ZodTypeDef } from "zod";
import { decodeCursor, encodeCursor } from "../../../platform";
import { graceCursor, heldCursor, shiftCursor } from "./shift-cursor";

// A time that PostgreSQL would refuse is an invalid cursor, not a failed query.

const id = "3c59dc04-8e88-4024-a1b8-16a6a4c4f5b1";

const cursors: [string, string, string, ZodType<unknown, ZodTypeDef, unknown>][] = [
  ["shift", "startedAt", "shiftId", shiftCursor],
  ["grace", "itemsUntil", "jobId", graceCursor],
  ["held", "receivedAt", "shiftId", heldCursor],
];

describe.each(cursors)("the %s cursor", (_name, time, key, schema) => {
  const decode = (at: string) => decodeCursor(encodeCursor({ [time]: at, [key]: id }), schema);

  it.each([
    "2026-99-99T99:99:99.000000Z",
    "2026-02-30T12:00:00.000000Z",
    "2026-03-02T24:00:00.000000Z",
    "0000-01-01T00:00:00.000000Z",
  ])("refuses %s as 400", (at) => {
    expect(() => decode(at)).toThrow(expect.objectContaining({ status: 400 }));
  });

  it("keeps a real time to the microsecond", () => {
    expect(decode("2028-02-29T23:59:59.999999Z")).toEqual({ [time]: "2028-02-29T23:59:59.999999Z", [key]: id });
  });
});
