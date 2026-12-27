import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fieldsOf, parseLossIds, sentList } from "./inputs";
import { cancelJobBody, jobDatesBody } from "./job-inputs";
import { approveCancellationBody } from "./request-inputs";

/** The fields a `400` names. */
function refused(work: () => unknown): Record<string, unknown> {
  try {
    work();
  } catch (error) {
    return (error as { details: Record<string, unknown> }).details;
  }
  throw new Error("was accepted");
}

const id = "11111111-1111-4111-8111-111111111111";
const times = <T>(count: number, item: T): T[] => Array.from({ length: count }, () => item);
const lists = [
  ["overrideConflicts", jobDatesBody, { scheduledDate: "2031-01-01", scheduledEndDate: null }, { workerId: id, jobId: id }],
  ["acknowledgedLosses", cancelJobBody, {}, id],
  ["acknowledgedLosses", approveCancellationBody, {}, id],
] as const;

describe("a list of what was shown", () => {
  it.each(lists)("%s holds 1,000 items and no more, counted before any is looked at", (field, body, rest, good) => {
    const parse = (items: unknown) => () => fieldsOf(body as z.ZodTypeAny, { ...rest, [field]: items });
    expect(parse(times(1000, good))).not.toThrow();
    expect(Object.keys(refused(parse(times(1001, good))))).toEqual([field]);
    const bad = refused(parse(times(300_000, 1)));
    expect(Object.keys(bad)).toEqual([field]);
    expect(JSON.stringify(bad).length).toBeLessThan(200);
  });

  it("is what the pipe checks item by item once it is short enough", () => {
    expect(Object.keys(refused(() => fieldsOf(z.strictObject({ list: sentList(z.string()) }), { list: [1] })))).toEqual([
      "list.0",
    ]);
  });

  it("names at most 50 fields", () => {
    expect(Object.keys(refused(() => fieldsOf(jobDatesBody, { overrideConflicts: times(1000, 1) })))).toHaveLength(50);
  });

  it("of loss ids is UUIDs, at most 1,000", () => {
    expect(parseLossIds(times(1000, id))).toHaveLength(1000);
    expect(() => parseLossIds(times(1001, id))).toThrow();
    expect(() => parseLossIds(["nope"])).toThrow();
  });
});
