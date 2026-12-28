import { describe, expect, it } from "vitest";
import { exceededLimits, type CountedFile, type CountedItem } from "./domain/limits";

// §4.15's table, with no database: intake.db.test.ts has the counting of stored rows.

const NOW = new Date("2026-03-10T12:00:00Z");
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);
const DAY = 86_400;
const MAX = 10_485_760;
const items = (n: number, jobId: string, age: number): CountedItem[] =>
  Array.from({ length: n }, () => ({ at: ago(age), jobId }));
const files = (n: number, bytes: number, age: number): CountedFile[] =>
  Array.from({ length: n }, () => ({ at: ago(age), bytes }));
const adding = { jobId: "j", files: 0, bytes: 0 };
const codes = (i: CountedItem[], f: CountedFile[], a = adding) => exceededLimits(i, f, a, NOW).map((e) => e.code);

describe("the submission limits", () => {
  it.each([
    ["items_day", 100, 60, "other"],
    ["items_week", 200, 3 * DAY, "other"],
    ["job_items_day", 80, 60, "j"],
    ["job_items_week", 150, 3 * DAY, "j"],
  ] as const)("takes the item that reaches %s and refuses the next", (code, figure, age, job) => {
    // Spread over jobs so that no job figure is met first.
    const spread = (n: number) => (job === "j" ? items(n, "j", age) : items(n, "other", age));
    expect(codes(spread(figure - 1), [])).toEqual([]);
    expect(codes(spread(figure), [])).toEqual([code]);
  });

  it("names every limit the request exceeds", () => {
    expect(codes(items(100, "j", 60), [])).toEqual(["items_day", "job_items_day"]);
  });

  it.each([
    ["files_day", 300, 60],
    ["files_week", 600, 3 * DAY],
  ] as const)("counts declared files for %s, and none for a request without", (code, figure, age) => {
    const one = { ...adding, files: 1, bytes: 1 };
    expect(codes([], files(figure - 1, 1, age), one)).toEqual([]);
    expect(codes([], files(figure, 1, age), one)).toEqual([code]);
    expect(codes([], files(figure + 1, 1, age))).toEqual([]);
  });

  it.each([
    ["bytes_day", 204, 60],
    ["bytes_week", 409, 3 * DAY],
  ] as const)("counts declared bytes for %s", (code, stored, age) => {
    const figure = code === "bytes_day" ? 2 * 1024 ** 3 : 4 * 1024 ** 3;
    const room = figure - stored * MAX;
    const declared = files(stored, MAX, age);
    expect(codes([], declared, { ...adding, files: 1, bytes: room })).toEqual([]);
    expect(codes([], declared, { ...adding, files: 1, bytes: room + 1 })).toEqual([code]);
  });

  it("forgets a row once it has left the window, to the second", () => {
    expect(codes(items(80, "j", DAY), [])).toEqual([]);
    expect(codes(items(80, "j", DAY - 1), [])).toEqual(["job_items_day"]);
  });

  it("waits until enough rows have left, at least a minute, and as long as the longest window needs", () => {
    const [one] = exceededLimits([...items(2, "j", DAY - 7_200), ...items(78, "j", 60)], [], adding, NOW);
    expect(one).toMatchObject({ code: "job_items_day", stored: 80, retryAfterSeconds: 7_200 });
    expect(exceededLimits(items(80, "j", DAY - 8), [], adding, NOW)[0]!.retryAfterSeconds).toBe(60);
    // Two over: the oldest one leaving is not enough.
    const two = exceededLimits([...items(1, "j", DAY - 100), ...items(80, "j", DAY - 500)], [], adding, NOW);
    expect(two[0]!.retryAfterSeconds).toBe(500);
    // Bytes leave by their size, not by their number.
    const big = [...files(1, 1, DAY - 100), ...files(203, MAX, DAY - 900), ...files(1, MAX, DAY - 700)];
    const wait = exceededLimits([], big, { ...adding, files: 1, bytes: MAX }, NOW);
    expect(wait.map((e) => [e.code, e.retryAfterSeconds])).toEqual([["bytes_day", 700]]);
  });
});
