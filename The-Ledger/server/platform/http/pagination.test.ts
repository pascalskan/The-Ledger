import { z } from "zod";
import { describe, expect, it } from "vitest";
import { ValidationError } from "../errors/app-error";
import { buildPage, decodeCursor, encodeCursor, parsePageQuery } from "./pagination";

// PA-01, Phase 1 section 5.5; G1-64 to G1-67 at unit level (G1-68 runs through the probe route).

const schema = z.object({ createdAt: z.string(), id: z.string() }).strict();
const b64u = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value), "utf8").toString("base64url");

function details(run: () => unknown): Record<string, string[]> {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).status).toBe(400);
    expect((error as ValidationError).code).toBe("VALIDATION_ERROR");
    return (error as ValidationError).details as Record<string, string[]>;
  }
  throw new Error("expected a ValidationError");
}

describe("parsePageQuery (G1-64)", () => {
  it("defaults to 50 and no cursor", () => {
    expect(parsePageQuery({})).toEqual({ limit: 50 });
  });

  it.each([["1", 1], ["50", 50], ["200", 200], ["007", 7]])("accepts limit=%s", (text, value) => {
    expect(parsePageQuery({ limit: text }).limit).toBe(value);
  });

  it.each(["0", "201", "-1", "1.5", "abc", "50x", "", "1e2", " 5", "5 ", "+5", "0x10", "99999999999999999999"])(
    "rejects limit=%j on `limit`, never clamping",
    (text) => {
      expect(details(() => parsePageQuery({ limit: text }))).toEqual({ limit: ["The limit must be a whole number from 1 to 200."] });
    },
  );

  it("rejects a repeated limit (an array) and non-string values", () => {
    for (const value of [["1", "2"], 5, null, { a: "1" }, true]) {
      expect(details(() => parsePageQuery({ limit: value })), String(value)).toEqual({ limit: ["The limit must be a whole number from 1 to 200."] });
    }
  });

  it("reads the cursor: a string of at most 1 024 characters; an empty one is absent", () => {
    expect(parsePageQuery({ limit: "5", cursor: "abc" })).toEqual({ limit: 5, cursor: "abc" });
    expect(parsePageQuery({ cursor: "" })).toEqual({ limit: 50 });
    expect(parsePageQuery({ cursor: "a".repeat(1024) }).cursor).toHaveLength(1024);
    expect(details(() => parsePageQuery({ cursor: "a".repeat(1025) }))).toEqual({ cursor: ["The cursor is not valid."] });
    expect(details(() => parsePageQuery({ cursor: ["a", "b"] }))).toEqual({ cursor: ["The cursor is not valid."] });
  });

  it("reports both problems at once", () => {
    expect(Object.keys(details(() => parsePageQuery({ limit: "0", cursor: "a".repeat(2000) }))).sort()).toEqual(["cursor", "limit"]);
  });
});

describe("decodeCursor (G1-65)", () => {
  const MARK = "CURSOR-MARKER-77";
  const bad: [string, string][] = [
    ["random text", `not a cursor ${MARK}`],
    ["valid base64 of non-JSON", b64u(`this is not json ${MARK}`)],
    ["a JSON array", b64u([MARK])],
    ["JSON null", b64u("null")],
    ["a JSON string", b64u(`"${MARK}"`)],
    ["a nested object", b64u({ createdAt: { a: MARK }, id: "x" })],
    ["an array value", b64u({ createdAt: [MARK], id: "x" })],
    ["a __proto__ key", b64u('{"__proto__":{},"createdAt":"a","id":"b"}')],
    ["a constructor key", b64u({ constructor: "x", createdAt: "a", id: "b" })],
    ["a prototype key", b64u({ prototype: "x", createdAt: "a", id: "b" })],
    ["nine keys", b64u(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, MARK])))],
    ["an unknown key for the schema", b64u({ createdAt: "a", id: "b", companyId: MARK })],
    ["wrong value types", b64u({ createdAt: 5, id: MARK })],
    ["1 025 characters", "a".repeat(1025)],
    ["a very large body", "A".repeat(100_000)],
    ["an empty string", ""],
    ["invalid UTF-8", Buffer.from([0xff, 0xfe, 0xfd]).toString("base64url")],
    ["a length that cannot be base64", "abcde"],
    ["characters outside the alphabet", "ab!d"],
    ["non-canonical trailing bits", b64u({ createdAt: "a", id: "b" }).slice(0, -1) + "B"],
  ];

  it.each(bad)("%s is 400 on `cursor`, and the message never echoes it", (_label, cursor) => {
    let error: unknown;
    try {
      decodeCursor(cursor, schema);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).status).toBe(400);
    expect((error as ValidationError).details).toEqual({ cursor: ["The cursor is not valid."] });
    expect(JSON.stringify([(error as Error).message, (error as ValidationError).details])).not.toContain(MARK);
  });

  it("never throws anything but a ValidationError, for any input", () => {
    for (const input of ["\u0000", "e30", "e30=", "__", "====", "-", "a".repeat(1024), "%7B%7D", "e30\n", undefined as unknown as string, 5 as unknown as string]) {
      expect(() => decodeCursor(input, schema), String(input)).toThrow(ValidationError);
    }
  });

  it("a prototype-polluting key leaves Object.prototype untouched", () => {
    expect(() => decodeCursor(b64u('{"__proto__":{"polluted":true},"createdAt":"a","id":"b"}'), schema)).toThrow(ValidationError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("the length of a cursor", () => {
  const one = z.object({ k: z.string() }).strict();

  it("is at most 1 024 characters, which decodeCursor accepts", () => {
    const key = { k: "a".repeat(760) };
    const cursor = encodeCursor(key);
    expect(cursor).toHaveLength(1024);
    expect(decodeCursor(cursor, one)).toEqual(key);
  });

  it("one byte more of sort key is a programming error, not a cursor the next page refuses", () => {
    // 769 bytes of JSON would encode to 1 026 characters, the first length over the limit
    expect(() => encodeCursor({ k: "a".repeat(761) })).toThrow("at most 1 024 characters");
    expect(() => encodeCursor({ k: "\u00e9".repeat(400) })).toThrow("at most 1 024 characters");
  });
});

describe("encodeCursor and the round trip (G1-66)", () => {
  const keys: Record<string, string | number | boolean | null>[] = [
    { createdAt: "2026-12-12T10:00:00.000Z", id: "7b2c1a10-0000-4000-8000-000000000001" },
    { createdAt: "Ünïcödé ✓ 日本語 😀", id: "x" },
    { n: 1.5, big: 9007199254740991, neg: -3, zero: 0 },
    { yes: true, no: false, nothing: null },
    {},
  ];

  it.each(keys.map((key) => [JSON.stringify(key), key] as const))("round trips %s unchanged, in a URL-safe form", (_label, key) => {
    const cursor = encodeCursor(key);
    expect(cursor).not.toMatch(/[+/=]/);
    expect(decodeCursor(cursor, z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])))).toEqual(key);
  });

  it("accepts standard base64 with padding and base64url without", () => {
    const key = { createdAt: "a~b?c", id: "??>>" };
    const standard = Buffer.from(JSON.stringify(key)).toString("base64");
    expect(standard).toMatch(/[+/=]/);
    expect(decodeCursor(standard, schema)).toEqual(key);
    expect(decodeCursor(encodeCursor(key), schema)).toEqual(key);
    expect(decodeCursor(standard.replace(/=+$/, ""), schema)).toEqual(key);
  });

  it("refuses a key that breaks the shape (a programming error)", () => {
    expect(() => encodeCursor(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i])))).toThrow();
    expect(() => encodeCursor({ a: { b: 1 } } as never)).toThrow();
    expect(() => encodeCursor({ a: [1] } as never)).toThrow();
    expect(() => encodeCursor({ a: Number.NaN })).toThrow();
    expect(() => encodeCursor({ a: undefined } as never)).toThrow();
    expect(() => encodeCursor(JSON.parse('{"__proto__":1}') as never)).toThrow();
  });

  describe("buildPage", () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, createdAt: `t${i}` }));
    const keyOf = (row: { id: string; createdAt: string }) => ({ createdAt: row.createdAt, id: row.id });

    it("exactly `limit` rows: no more pages", () => {
      const page = buildPage(rows(3), 3, keyOf);
      expect(page).toEqual({ data: rows(3), pagination: { nextCursor: null, hasMore: false, limit: 3 } });
    });

    it("`limit + 1` rows: has more, and the cursor is the last returned row's key", () => {
      const page = buildPage(rows(4), 3, keyOf);
      expect(page.data).toEqual(rows(3));
      expect(page.pagination).toMatchObject({ hasMore: true, limit: 3 });
      expect(decodeCursor(page.pagination.nextCursor!, schema)).toEqual({ createdAt: "t2", id: "r2" });
    });

    it("zero rows, and fewer than the limit", () => {
      expect(buildPage([], 5, keyOf)).toEqual({ data: [], pagination: { nextCursor: null, hasMore: false, limit: 5 } });
      expect(buildPage(rows(2), 5, keyOf).pagination).toEqual({ nextCursor: null, hasMore: false, limit: 5 });
    });

    it("the response is exactly { data, pagination: { nextCursor, hasMore, limit } }", () => {
      const page = buildPage(rows(2), 1, keyOf);
      expect(Object.keys(page)).toEqual(["data", "pagination"]);
      expect(Object.keys(page.pagination)).toEqual(["nextCursor", "hasMore", "limit"]);
    });
  });
});

describe("stable paging (G1-67)", () => {
  type Row = { createdAt: string; id: string };
  const cmp = (a: Row, b: Row) => (a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt));
  const after = (rows: Row[], key: Row | undefined, limit: number) =>
    rows
      .filter((row) => key === undefined || cmp(row, key) > 0)
      .sort(cmp)
      .slice(0, limit + 1);

  it("rows inserted between page fetches, including equal created_at, are neither repeated nor skipped", () => {
    const table: Row[] = [];
    const t = (n: number) => `2026-12-12T10:00:0${n}Z`;
    for (let i = 0; i < 7; i++) table.push({ createdAt: t(i < 3 ? 0 : 1), id: `a${i}` }); // equal timestamps
    const seen: string[] = [];
    let key: Row | undefined;
    for (let pageNumber = 0; ; pageNumber++) {
      const page = buildPage(after(table, key, 3), 3, (row) => ({ createdAt: row.createdAt, id: row.id }));
      seen.push(...page.data.map((row) => row.id));
      if (pageNumber === 0) {
        // inserted behind the cursor (not seen, by design) and ahead of it, with a tie on the last key
        table.push({ createdAt: t(0), id: "a-behind" }, { createdAt: t(1), id: "z-ahead" }, { createdAt: t(2), id: "z-later" });
      }
      if (!page.pagination.hasMore) break;
      key = decodeCursor(page.pagination.nextCursor!, schema);
    }
    expect(new Set(seen).size).toBe(seen.length); // none repeated
    for (const id of ["a0", "a1", "a2", "a3", "a4", "a5", "a6", "z-ahead", "z-later"]) expect(seen, id).toContain(id); // none skipped
    expect(seen).not.toContain("a-behind"); // it sorts before the cursor: pages never go back
  });
});
