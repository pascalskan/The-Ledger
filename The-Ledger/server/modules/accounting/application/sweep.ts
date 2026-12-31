import type { Logger } from "pino";
import type { UnitOfWork, WorkerTask, WorkerTaskJob } from "../../../platform";
import {
  listExpenseChangesAfter,
  listExpensesApprovedAfter,
  readAccountingFacts,
} from "../../financial_normalization";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { judge, type ExpenseFacts, type SweepRow, type SweepSettings } from "../domain/sweep";
import type { Feed, Position, SweepRepository, SweepState } from "../domain/sweep-store";

// The task `accounting.sweep` (Phase 6 specification §4.4): the only filler of the rows. A record that
// may need a write gets one unit of its own; the rest of a page is found unchanged in one read.

export const SWEEP_TASK = "accounting.sweep";
const EVERY_MS = 60_000;
/** A recent pass saves its cursor once the run has taken this long. */
export const BUDGET_MS = 10_000;
/** The reads' most. */
export const SWEEP_PAGE = 500;

const NIL = "00000000-0000-0000-0000-000000000000";
const BEGINNING: Position = { approvedAt: "1970-01-01T00:00:00.000000Z", id: NIL };

export interface SweepDependencies {
  readonly rows: SweepRepository<UnitOfWork>;
  readonly logger: Pick<Logger, "warn">;
  /** Milliseconds that only go forward. */
  readonly elapsed: () => number;
}

interface Item {
  readonly recordId: string;
  readonly at: Position;
}

type Read = (uow: UnitOfWork, after: Position | null) => Promise<Item[]>;

const entries: Read = async (uow, after) =>
  (await listExpensesApprovedAfter(uow, after, SWEEP_PAGE)).map(({ recordId, approvedAt }) => ({
    recordId,
    at: { approvedAt, id: recordId },
  }));

const corrections: Read = async (uow, after) =>
  (await listExpenseChangesAfter(uow, after, SWEEP_PAGE)).map(({ recordId, correctionId, approvedAt }) => ({
    recordId,
    at: { approvedAt, id: correctionId },
  }));

/** PostgreSQL's lock_not_available, on the error or up to three levels of its cause. */
const lockTimedOut = (error: unknown, depth = 0): boolean =>
  typeof error === "object" &&
  error !== null &&
  ((error as { code?: unknown }).code === "55P03" ||
    (depth < 3 && lockTimedOut((error as { cause?: unknown }).cause, depth + 1)));

/** One company's run. */
function runFor(deps: SweepDependencies, job: WorkerTaskJob) {
  const { rows } = deps;
  const started = deps.elapsed();
  const failures: unknown[] = [];
  /** A record's unit timed out on a lock: a switch over many rows holds the providers' for seconds. */
  let busy = false;
  /** Of the state as this run last read or wrote it. A reset since then ends the run. */
  let token = "";
  const unit = <T>(work: (uow: UnitOfWork) => Promise<T>) => job.runInTransaction(job.context, work);
  const spent = () => deps.elapsed() - started >= BUDGET_MS;
  /** Nothing new is started. */
  const over = () => busy || job.stopSignal.aborted;

  /** The records of a page that `judge` would write, asked without a lock. */
  async function inNeed(uow: UnitOfWork, items: readonly Item[], settings: SweepSettings): Promise<Set<string>> {
    const ids = [...new Set(items.map((item) => item.recordId))];
    const facts = await readAccountingFacts(uow, ids);
    const stored = new Map((await rows.rowsOf(uow, ids)).map((row) => [row.recordId, row]));
    const wanted = facts.filter((fact) => judge(stored.get(fact.recordId) ?? null, fact, settings) !== null);
    return new Set(wanted.map((fact) => fact.recordId));
  }

  /** One record, one unit: the providers' lock, the row's, then what Financial says now. */
  const write = (recordId: string) =>
    unit(async (uow) => {
      await rows.lockProvidersShared(uow);
      const settings = await rows.settings(uow);
      const row = await rows.lockRow(uow, recordId);
      const [facts] = await readAccountingFacts(uow, [recordId]);
      if (facts === undefined) return;
      await apply(deps, uow, row, facts, settings);
    });

  /**
   * One page: a unit for each record that needs one. Says the last item dealt with, and whether the
   * whole page was: a stop or, if `bounded`, the budget leaves the rest.
   */
  async function page(
    read: Read,
    after: Position,
    bounded: boolean,
  ): Promise<{ last: Position | null; length: number; whole: boolean }> {
    const { items, wanted } = await unit(async (uow) => {
      const found = await read(uow, after);
      return { items: found, wanted: await inNeed(uow, found, await rows.settings(uow)) };
    });
    let last: Position | null = null;
    for (const item of items) {
      if (wanted.has(item.recordId)) {
        if (over() || (bounded && spent())) return { last, length: items.length, whole: false };
        wanted.delete(item.recordId);
        try {
          await write(item.recordId);
        } catch (error) {
          if (lockTimedOut(error)) {
            // This record and the rest are left for the next run, which starts here.
            busy = true;
            return { last, length: items.length, whole: false };
          }
          // The others are not held back; the run fails at its end, and the full pass comes back to it.
          deps.logger.warn({ err: error, recordId: item.recordId }, "The sweep could not write a record");
          failures.push(error);
        }
      }
      last = item.at;
    }
    return { last, length: items.length, whole: true };
  }

  /** False once the state was reset under the run, or it ends on a lock. */
  async function recent(feed: Feed, read: Read, state: SweepState): Promise<boolean> {
    let cursor = state.recent[feed];
    // A resumed run that finds nothing more has still reached where it left off.
    let reached: string | null = cursor.approvedAt;
    while (!over() && !spent()) {
      const done = await page(read, cursor, true);
      cursor = done.last ?? cursor;
      reached = done.last?.approvedAt ?? reached;
      const ended = done.whole && done.length < SWEEP_PAGE;
      const saved = await unit((uow) => rows.saveRecent(uow, feed, token, ended ? null : cursor, reached));
      if (saved === null) return false;
      token = saved;
      if (ended || !done.whole) break;
    }
    return !busy;
  }

  /** The next page of all entries, whatever the budget: it finds what was committed late. */
  async function full(state: SweepState): Promise<void> {
    if (over()) return;
    const after = state.full ?? BEGINNING;
    const done = await page(entries, after, false);
    const ended = done.whole && done.length < SWEEP_PAGE;
    await unit((uow) => rows.saveFull(uow, token, ended ? null : (done.last ?? after)));
  }

  async function passes(): Promise<void> {
    const begun = await unit(async (uow) => {
      // A change of the start date resets the state, which may not exist yet: it is read after the change.
      await rows.lockProvidersShared(uow);
      const settings = await rows.settings(uow);
      // With no start date nothing was ever enabled: there is no row and none to make.
      if (settings.sendFrom === null) return null;
      return { settings, state: await rows.state(uow, settings.sendFrom) };
    });
    if (begun === null) return;
    const { settings, state } = begun;
    token = state.token;
    if (!(await recent("corrections", corrections, state))) return;
    // Without a default no row can be made: the watermark stays, so that enabling one finds them at once.
    if (settings.defaultProvider !== null && !(await recent("records", entries, state))) return;
    await full(state);
  }

  return async (): Promise<void> => {
    try {
      await passes();
    } catch (error) {
      // The state's row can be held too, by the change that resets it: the next run carries on.
      if (!lockTimedOut(error)) throw error;
    }
    if (failures.length > 0) throw new AggregateError(failures, "The sweep could not write every record");
  };
}

/** What `judge` says, written, with its audit entries (§8). */
async function apply(
  deps: SweepDependencies,
  uow: UnitOfWork,
  row: SweepRow | null,
  facts: ExpenseFacts,
  settings: SweepSettings,
): Promise<void> {
  const judged = judge(row, facts, settings);
  if (judged === null) return;
  const about = {
    sourceObjectType: "expense_entry",
    sourceObjectId: facts.recordId,
    jobId: facts.jobId,
    externalReference: facts.jobId,
  };
  if (judged.kind === "insert") {
    if ((await deps.rows.insert(uow, judged.row)) === null) return;
    await uow.audit.append({
      ...about,
      entryType: AUDIT_CATALOGUE.queued.type,
      newValue: { status: "pending", provider: judged.row.provider },
    });
    return;
  }
  if (row === null) return;
  const { patch, moveTo } = judged;
  await deps.rows.update(uow, row.syncId, patch);
  if (moveTo !== null) await deps.rows.moveTo(uow, row.syncId, moveTo);

  const closed = patch.correctionRequiredFor === null;
  if (patch.status !== undefined || moveTo !== null || closed) {
    await uow.audit.append({
      ...about,
      entryType: AUDIT_CATALOGUE.queueChanged.type,
      previousValue: { status: row.status, provider: row.provider },
      newValue: { status: patch.status ?? row.status, provider: moveTo ?? row.provider },
      metadata: { why: "sweep", ...(closed ? { correctionClosed: row.correctionRequiredFor } : {}) },
    });
  }
  if (typeof patch.correctionRequiredFor === "string") {
    await uow.audit.append({
      ...about,
      entryType: AUDIT_CATALOGUE.correctionRequired.type,
      destinationObjectType: "correction_record",
      destinationObjectId: patch.correctionRequiredFor,
      previousValue: { amount: row.heldAmount, entryDate: row.heldEntryDate, category: row.heldCategory },
      newValue: {
        amount: facts.voided ? "0.00" : facts.amount,
        entryDate: facts.entryDate,
        category: facts.category,
        voided: facts.voided,
      },
    });
  }
}

export function createSweepTask(deps: SweepDependencies): WorkerTask {
  return Object.freeze({
    name: SWEEP_TASK,
    everyMs: EVERY_MS,
    run: (job: WorkerTaskJob) => runFor(deps, job)(),
  });
}
