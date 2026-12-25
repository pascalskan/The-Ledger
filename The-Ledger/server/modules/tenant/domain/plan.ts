import { InvalidValueError } from "./errors";

// A plan's feature flags and limits, checked when a plan is read (Phase 1 spec §3.2, §4.1).

const SNAKE_CASE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;

function readMap<T>(
  field: string,
  raw: unknown,
  isEntry: (value: unknown) => value is T,
): Readonly<Record<string, T>> {
  const fail = () => new InvalidValueError(field, "format", "The plan settings are not valid.");
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw fail();
  const entries: [string, T][] = [];
  for (const [name, value] of Object.entries(raw)) {
    if (!SNAKE_CASE.test(name) || !isEntry(value)) throw fail();
    entries.push([name, value]);
  }
  return Object.freeze(Object.fromEntries(entries));
}

const isFlag = (value: unknown): value is boolean => typeof value === "boolean";
const isLimit = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

export class PlanFlags {
  readonly values: Readonly<Record<string, boolean>>;
  constructor(raw: unknown) {
    this.values = readMap("featureFlags", raw, isFlag);
    Object.freeze(this);
  }
}

export class PlanLimits {
  readonly values: Readonly<Record<string, number>>;
  constructor(raw: unknown) {
    this.values = readMap("limits", raw, isLimit);
    Object.freeze(this);
  }
}
