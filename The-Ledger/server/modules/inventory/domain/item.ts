import { InvalidValueError } from "./errors";
import { cleanText, parseCode } from "./text-rule";

// A catalogue entry (§3.2, STOCK_DOMAIN). Its unit cost is apart, in a history of its own.

export const STOCK_CATEGORIES = [
  "cleaning_chemicals",
  "cleaning_consumables",
  "safety_consumables",
  "maintenance_supplies",
  "security_consumables",
  "horticultural_supplies",
  "building_materials",
  "other",
] as const;
export type StockCategory = (typeof STOCK_CATEGORIES)[number];
export const ITEM_STATUSES = ["active", "discontinued"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const parseCategory = (raw: unknown): StockCategory => parseCode("category", raw, STOCK_CATEGORIES);
export const itemName = (raw: unknown) => cleanText("name", raw, { max: 200 });
export const itemSku = (raw: unknown) => cleanText("sku", raw, { max: 64 });
export const itemDescription = (raw: unknown) => cleanText("description", raw, { max: 500, multiline: true });
export const itemUnit = (raw: unknown) => cleanText("unit", raw, { max: 20 });

/** A whole number, at least 1, that the column holds. Null means no low stock alert. */
export function parseThreshold(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 2_147_483_647) {
    throw new InvalidValueError("reorderThreshold", "out_of_range", "Enter a whole number of 1 or more.");
  }
  return raw;
}

/** `other` items must say what they are (C4a-13). */
export function requireDescription(category: StockCategory, description: string | null): void {
  if (category === "other" && description === null) {
    throw new InvalidValueError("description", "required", "Describe an item of the category Other.");
  }
}

export interface ItemFields {
  readonly name: string;
  readonly sku: string | null;
  readonly category: StockCategory;
  readonly description: string | null;
  readonly reorderThreshold: number | null;
}

export const sameItemFields = (a: ItemFields, b: ItemFields): boolean =>
  a.name === b.name &&
  a.sku === b.sku &&
  a.category === b.category &&
  a.description === b.description &&
  a.reorderThreshold === b.reorderThreshold;
