import type { UnitOfWork } from "../../../platform";
import { AUDIT_TYPES } from "../domain/catalogue";
import { entityOf, type JobRefs } from "./job-common";

/**
 * How many items of an acknowledged list one entry holds. An audit value holds at most 64 KB
 * (`platform/db/json-input.ts`), and a request may name 5,000 items (§4.9).
 */
export const ITEMS_PER_ENTRY = 500;

type AuditInput = Parameters<UnitOfWork["audit"]["append"]>[0];
/** Under which key each act names what was acknowledged. */
const LIST_KEY = {
  [AUDIT_TYPES.jobCancelled]: "acknowledgedLosses",
  [AUDIT_TYPES.jobClosed]: "acknowledged",
} as const;
type Values = { readonly [key: string]: NonNullable<AuditInput["newValue"]> };

/**
 * The history of an act on a job that records what was acknowledged, in the act's own unit. The
 * entry carries `newValue`, the first 500 items under the act's key and `acknowledgedTotal`; the rest
 * follow, in order, in `job_acknowledged_items` entries, each naming the job and its part (from 2).
 */
export async function appendAcknowledgedEntry(
  uow: UnitOfWork,
  job: JobRefs,
  entry: {
    readonly entryType: keyof typeof LIST_KEY;
    readonly previousValue: Values;
    readonly newValue: Values;
    readonly metadata?: AuditInput["metadata"];
  },
  items: readonly NonNullable<AuditInput["newValue"]>[],
): Promise<void> {
  const about = entityOf(job);
  await uow.audit.append({
    ...about,
    ...entry,
    newValue: { ...entry.newValue, [LIST_KEY[entry.entryType]]: items.slice(0, ITEMS_PER_ENTRY), acknowledgedTotal: items.length },
  });
  // One after another: the parts are written in the order they are numbered.
  for (let part = 2, from = ITEMS_PER_ENTRY; from < items.length; part += 1, from += ITEMS_PER_ENTRY) {
    await uow.audit.append({
      ...about,
      entryType: AUDIT_TYPES.jobAcknowledgedItems,
      newValue: { of: entry.entryType, part, items: items.slice(from, from + ITEMS_PER_ENTRY) },
    });
  }
}
