import type { UnitOfWork } from "../../../platform";
import type { Provider } from "../domain/providers";
import { decide, isUnsettled, type Decision, type RowFacts, type Trigger } from "../domain/state-machine";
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

function factsOf(row: LockedRow, attempts: readonly AttemptFacts[], sendFrom: string | null): RowFacts {
  const current = attempts.find((attempt) => attempt.attemptId === row.attemptId);
  return {
    status: row.status,
    failureCode: row.failureCode,
    needsCheck: row.needsCheck,
    unsettled: current !== undefined && isUnsettled(current),
    excluded: row.excluded,
    attemptCount: row.attemptCount,
    held: { state: row.heldState, amount: row.heldAmount, entryDate: row.heldEntryDate, category: row.heldCategory },
    current: {
      voided: row.currentVoided,
      amount: row.currentAmount,
      entryDate: row.currentEntryDate,
      category: row.currentCategory,
    },
    neverAttempted: attempts.length === 0,
    approvedOn: row.approvedOn,
    sendFrom,
  };
}

/** The one place a `Decision` of these two triggers becomes columns. */
function write(
  row: LockedRow,
  decision: Decision,
  defaultProvider: Provider | null,
  /** Any send of the row, whichever it names: while one is unsettled the row stays with its provider. */
  anyUnsettled: boolean,
): { readonly patch: RowPatch; readonly provider: Provider | null } {
  if (decision.kind !== "change") return { patch: {}, provider: null };
  const { change } = decision;
  const patch: RowPatch = {
    ...(change.status === row.status ? {} : { status: change.status }),
    ...(change.attemptCount === row.attemptCount ? {} : { attemptCount: change.attemptCount }),
    ...(change.failureCode === row.failureCode ? {} : { failureCode: change.failureCode }),
    ...(change.request === "cleared" && row.sendRequestId !== null ? { clearRequest: true as const } : {}),
    ...(change.queuedAt === "now" ? { queuedNow: true as const } : {}),
    ...(change.nextAttempt === "cleared" && row.nextAttempt ? { clearNextAttempt: true as const } : {}),
  };
  const moves =
    change.provider === "default" && !anyUnsettled && defaultProvider !== null && defaultProvider !== row.provider;
  return { patch, provider: moves ? defaultProvider : null };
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
    const moving: string[] = [];
    for (const row of page) {
      const sends = attempts.get(row.syncId) ?? [];
      const facts = factsOf(row, sends, settings.sendFrom);
      const { patch, provider } = write(row, decide(facts, trigger), settings.defaultProvider, sends.some(isUnsettled));
      if (provider !== null) moving.push(row.syncId);
      if (patch.status === "not_needed") notNeeded += 1;
      if (Object.keys(patch).length === 0) continue;
      const key = JSON.stringify(patch);
      const group = patches.get(key);
      if (group === undefined) patches.set(key, { patch, syncIds: [row.syncId] });
      else group.syncIds.push(row.syncId);
    }
    for (const { patch, syncIds } of patches.values()) await rows.patch(uow, syncIds, patch);
    if (moving.length > 0) await rows.moveTo(uow, moving, settings.defaultProvider!);
    moved += moving.length;
    if (page.length < PAGE) break;
  }
  return { moved, notNeeded };
}
