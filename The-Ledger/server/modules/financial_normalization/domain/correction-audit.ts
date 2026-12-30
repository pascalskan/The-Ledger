import type { Values } from "./correction";
import type { RecordState } from "./correction";
import { stateColumns } from "./correction-state";
import type { RecordStatus } from "./values";

// What the audit entries of corrections hold (§8). A description's text is never among it: only
// whether it changed. Each is plain JSON.

type Entry = Record<string, string | number | boolean>;

/** The named values as they are now, against what was asked: one entry's two sides. */
export function askedValues(
  state: RecordState,
  amount: string,
  values: Values,
): { readonly previous: Entry; readonly asked: Entry } {
  const now: Record<string, unknown> = { ...state, amount };
  const previous: Entry = {};
  const asked: Entry = {};
  for (const [name, value] of Object.entries(values) as [string, string | number][]) {
    if (name === "description") {
      asked.descriptionChanged = now.description !== value;
      continue;
    }
    previous[name] = now[name] as string | number;
    asked[name] = value;
  }
  return { previous, asked };
}

/** A record's figures before or after a correction: what is not of its kind is left out. */
export function figuresOf(state: RecordState, amount: string, status: RecordStatus): Entry {
  const columns = stateColumns(state);
  const all = {
    amount,
    quantity: columns.quantity,
    unitValue: columns.unitValue,
    workedSeconds: columns.workedSeconds,
    category: columns.category,
    dateIncurred: columns.dateIncurred,
    status,
  };
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== null)) as Entry;
}

export const descriptionChanged = (before: RecordState, after: RecordState): boolean =>
  stateColumns(before).description !== stateColumns(after).description;
