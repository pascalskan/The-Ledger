import { InvalidValueError } from "./errors";
import { cleanText, parseCode } from "./text-rule";

// One physical item of equipment (§3.5 to §3.7, §4.8). `in_use` is worked out when read (§4.9).

/** The seven codes of `docs/domain/ASSET_DOMAIN.md`, "Asset Types". */
export const ASSET_TYPES = [
  "cleaning_machine",
  "power_tool",
  "horticultural_machine",
  "safety_equipment",
  "security_equipment",
  "measurement_equipment",
  "other",
] as const;
export type AssetType = (typeof ASSET_TYPES)[number];
/** The stored ones. */
export const ASSET_STATUSES = ["available", "assigned", "maintenance", "retired"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
/** What a report may name as in use: not in maintenance and not retired. */
export const USABLE_ASSET_STATUSES: readonly AssetStatus[] = ["available", "assigned"];
export const isUsableAsset = (status: AssetStatus): boolean => USABLE_ASSET_STATUSES.includes(status);
export const COST_MODELS = ["per_hour", "per_use"] as const;
export type CostModel = (typeof COST_MODELS)[number];
export const TARGET_TYPES = ["job", "worker", "site"] as const;
export type TargetType = (typeof TARGET_TYPES)[number];
export type EndReason = "returned" | "moved" | "job_over" | "maintenance";

export const parseAssetType = (raw: unknown): AssetType => parseCode("type", raw, ASSET_TYPES);
export const parseAssetStatus = (raw: unknown): AssetStatus => parseCode("status", raw, ASSET_STATUSES);
export const parseCostModel = (raw: unknown): CostModel => parseCode("costModel", raw, COST_MODELS);
export const parseTargetType = (raw: unknown): TargetType => parseCode("targetType", raw, TARGET_TYPES);
export const assetName = (raw: unknown) => cleanText("name", raw, { max: 200 });
export const assetDescription = (raw: unknown) => cleanText("description", raw, { max: 500, multiline: true });
export const serialNumber = (raw: unknown) => cleanText("serialNumber", raw, { max: 100 });
export const maintenanceNotes = (raw: unknown) => cleanText("notes", raw, { max: 1000, multiline: true });

/** A real calendar day as `YYYY-MM-DD`; it stays text throughout. */
export function parsePurchaseDate(raw: unknown): string {
  const match = typeof raw === "string" ? /^(\d{4})-(\d\d)-(\d\d)$/.exec(raw) : null;
  if (match !== null) {
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const date = new Date(Date.UTC(2000, month - 1, day));
    date.setUTCFullYear(year);
    if (year >= 1 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) return match[0];
  }
  throw new InvalidValueError("purchaseDate", "format", "Enter a date as YYYY-MM-DD.");
}

export interface AssetFields {
  readonly name: string;
  readonly type: AssetType;
  readonly description: string | null;
  readonly serialNumber: string | null;
  readonly purchaseDate: string | null;
  /** Where it is kept when nothing else says. */
  readonly locationId: string | null;
}

export const sameAssetFields = (a: AssetFields, b: AssetFields): boolean =>
  a.name === b.name &&
  a.type === b.type &&
  a.description === b.description &&
  a.serialNumber === b.serialNumber &&
  a.purchaseDate === b.purchaseDate &&
  a.locationId === b.locationId;

/** `other` equipment must say what it is (C4a-13). */
export function requireAssetDescription(type: AssetType, description: string | null): void {
  if (type === "other" && description === null) {
    throw new InvalidValueError("description", "required", "Describe equipment of the type Other.");
  }
}

/** Both are final, so an assignment to such a job may be ended without its lock (§4.8). */
export const isJobOver = (status: string): boolean => status === "closed" || status === "cancelled";

/** The job statuses equipment may be assigned to (§4.8, "Target open"). */
export const isJobOpenForEquipment = (status: string): boolean =>
  status === "draft" || status === "scheduled" || status === "active";

export interface Target {
  readonly targetType: TargetType;
  readonly jobId: string | null;
  readonly workerId: string | null;
  readonly siteId: string | null;
}

export const sameTarget = (a: Target, b: Target): boolean =>
  a.targetType === b.targetType && a.jobId === b.jobId && a.workerId === b.workerId && a.siteId === b.siteId;
