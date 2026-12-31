import type { UnitOfWork } from "../../../platform";
import type { Provider } from "../domain/providers";
import { queuePatch, rowFacts } from "../domain/row-change";
import { decide, isUnsettled, type Decision, type Trigger } from "../domain/state-machine";
import type { AttemptFacts, Candidates, LockedRow, RowPatch, RowRepository } from "../domain/change-store";

// What a new default provider (§4.3, §4.5 g) and a later `sendFrom` do to the rows. The domain's `decide`
// judges every row; this says it to the database, in one unit, a page at a time so that a company with
// 100,000 rows is never held in memory at once. Rows that get the same change go in one statement.

export const PAGE = 1_000;

export interface RowsChanged {
  /** Rows that took another provider. */
  readonly moved: number;
  /** Rows made `not_needed`. */
  readonly notNeeded: number;
}

/** The one place a `Decision` of these two triggers becomes columns. */
function write(row: LockedRow, decision: Decision, defaultProvider: Provider | null): RowPatch {
  if (decision.kind !== "change") return {};
  const moves =
    decision.change.provider === "default" && defaultProvider !== null && defaultProvider !== row.provider;
  return { ...queuePatch(row, [decision.change]), ...(moves ? { provider: defaultProvider } : {}) };
}

export async function applyToRows(
  rows: RowRepository<UnitOfWork>,
  uow: UnitOfWork,
  of: Candidates,
  settings: { readonly defaultProvider: Provider | null; readonly sendFrom: string | null },
): Promise<RowsChanged> {
  const trigger: Trigger = { type: of.kind };
  let moved = 0;
  let notNeeded = 0;
  let after: string | null = null;
  for (;;) {
    const page = await rows.lockCandidates(uow, of, after, PAGE);
    if (page.length === 0) break;
    after = page[page.length - 1]!.syncId;

    const attempts = new Map<string, AttemptFacts[]>();
    for (const attempt of await rows.attemptsOf(uow, page.map((row) => row.syncId))) {
      const found = attempts.get(attempt.syncId);
      if (found === undefined) attempts.set(attempt.syncId, [attempt]);
      else found.push(attempt);
    }

    const patches = new Map<string, { patch: RowPatch; syncIds: string[] }>();
    for (const row of page) {
      const sends = attempts.get(row.syncId) ?? [];
      // While any send is unsettled the row stays as it is.
      const facts = rowFacts(
        row,
        { unsettled: sends.some(isUnsettled), neverAttempted: sends.length === 0 },
        settings.sendFrom,
      );
      const patch = write(row, decide(facts, trigger), settings.defaultProvider);
      if (patch.provider !== undefined) moved += 1;
      if (patch.status === "not_needed") notNeeded += 1;
      if (Object.keys(patch).length === 0) continue;
      const key = JSON.stringify(patch);
      const group = patches.get(key);
      if (group === undefined) patches.set(key, { patch, syncIds: [row.syncId] });
      else group.syncIds.push(row.syncId);
    }
    for (const { patch, syncIds } of patches.values()) await rows.patch(uow, syncIds, patch);
    if (page.length < PAGE) break;
  }
  return { moved, notNeeded };
}
