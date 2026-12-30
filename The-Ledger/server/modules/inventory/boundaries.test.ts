import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Money is in the cost tables, which one repository reads; this names who may reach it (§4.11). A
// worker's answers come from queries of their own.

const root = path.dirname(fileURLToPath(import.meta.url));
const sources = readdirSync(root, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
  .map((file) => ({ file, text: readFileSync(path.join(root, file), "utf8") }));

const using = (pattern: RegExp) => sources.filter(({ text }) => pattern.test(text)).map(({ file }) => file).sort();

describe("who reaches the cost tables", () => {
  it("is one repository, given out by the dependencies alone", () => {
    expect(using(/\b(stockItemCosts|stockMovementCosts)\b/)).toEqual([
      "infrastructure/cost-repository.ts",
      "infrastructure/schema.ts",
    ]);
    expect(using(/from "[./]*(infrastructure)?\/?cost-repository"/)).toEqual(["dependencies.ts"]);
  });

  it("keeps equipment's money to the same repository, and the asks to one of their own", () => {
    expect(using(/\b(assetRates|assetPurchaseCosts)\b/)).toEqual([
      "infrastructure/cost-repository.ts",
      "infrastructure/schema.ts",
    ]);
    expect(using(/\bassetRequests\b.*from "\.\/schema"|assetRequests as requests/)).toEqual([
      "infrastructure/asset-request-repository.ts",
    ]);
  });

  it("lets only the equipment commands and management views reach equipment's money and asks (§4.11)", () => {
    expect(using(/\bdeps\.assetCosts\b/)).toEqual([
      "application/asset-queries.ts",
      "application/asset-request-service.ts",
      "application/asset-service.ts",
      "application/asset-views.ts",
      "application/usage-pricing.ts",
    ]);
    expect(using(/\bdeps\.assetRequests\b/)).toEqual([
      "application/asset-request-service.ts",
      "application/request-limit.ts",
    ]);
  });

  it("is used by the cost commands and the management views alone", () => {
    expect(using(/\bdeps\.costs\b/)).toEqual([
      "application/goods.ts",
      "application/item-service.ts",
      "application/movement-service.ts",
      "application/request-service.ts",
      "application/stock-queries.ts",
      "application/usage-pricing.ts",
      "application/views.ts",
    ]);
  });
});

describe("who may price usage (§4.6)", () => {
  const modules = path.join(root, "..");
  // A namespace import would reach it unnamed, so that is refused too.
  const names = /\bpriceUsage\b|\*\s*(as\s+\w+\s+)?from\s+["'][^"']*\/inventory(\/index)?["']/;
  const read = (file: string) => readFileSync(path.join(modules, file), "utf8");
  const walked = readdirSync(modules, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  const others = walked.filter((file) => !/^(inventory|financial_normalization)\//.test(file));

  it("is Financial Normalization and no other module", () => {
    // The scan finds nothing wrong only if it looks at something and can see what it looks for.
    expect(others.length).toBeGreaterThan(0);
    expect(walked).toContain("inventory/index.ts");
    expect(names.test(read("inventory/index.ts"))).toBe(true);
    expect(others.filter((file) => names.test(read(file)))).toEqual([]);
  });
});
