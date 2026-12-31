import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Logger } from "pino";
import { runWithLogContext } from "../context/request-context";
import {
  createExecutionContext,
  expireContext,
  toCompanyId,
  type CompanyId,
  type ExecutionContext,
} from "../context/execution-context";
import type { DbPool } from "../db/client";
import type { RunInTransaction, UnitOfWork, UnitOfWorkRunner } from "../db/unit-of-work";
import { ContextExpiredError, NestedUnitOfWorkError } from "../errors/platform-errors";
import type { RegisteredWorkerTask } from "./types";

// Phase 6 spec §4.1: the one serial loop beside the outbox loop. A task runs when its interval has
// passed, one active company after another, never twice at once in a process. It holds a
// connection only while it reads the next company and while a task's unit is open, one at a time.
// Two processes are kept apart by the tasks' own row leases, never by anything remembered here.
//
// A run cannot be cancelled. One that never settles holds back the other tasks until the process is
// restarted; the outbox loop is separate and goes on.

/** Every unit a task opens waits no longer than this for a lock. */
export const TASK_LOCK_TIMEOUT_MS = 5000;

/**
 * How long `stop()` waits for the step in hand. It covers the longest step a task has: a 30 second
 * provider call, then the unit that records its answer (a connection wait and a 5 second lock
 * timeout), with room to spare.
 */
export const TASK_STOP_TIMEOUT_MS = 60_000;

/** One company at a time, read just before its run, so one suspended meanwhile gets none. */
const NEXT_COMPANY_SQL = `
SELECT company_id FROM tenant.companies
 WHERE status = 'active' AND ($1::uuid IS NULL OR company_id > $1::uuid)
 ORDER BY company_id
 LIMIT 1`;

export interface TaskLoopDeps {
  /** The registry's checked list. */
  readonly tasks: readonly RegisteredWorkerTask[];
  /** The `ledger_worker` pool. */
  readonly pool: DbPool;
  readonly runner: UnitOfWorkRunner;
  readonly logger: Logger;
  /** Default TASK_STOP_TIMEOUT_MS. */
  readonly stopTimeoutMs?: number;
}

/** The companies one pass gave a run, and those whose run threw. */
export interface TaskPass {
  readonly ran: readonly CompanyId[];
  readonly failed: readonly CompanyId[];
}

export interface TaskLoop {
  /**
   * One pass of the named task over the active companies, whatever its interval: no timer. It waits
   * for a pass already in progress. A run that throws is logged and listed in `failed`.
   */
  runOnce(name: string): Promise<TaskPass>;
  /** Begins the loop; every task is due at once. Does nothing without tasks. */
  start(): void;
  /**
   * Raises the stop signal and waits for the run in hand, at most the stop timeout. `finished` is
   * false if it was given up on: it may still hold a connection.
   */
  stop(): Promise<{ finished: boolean }>;
}

export function createTaskLoop(deps: TaskLoopDeps): TaskLoop {
  const { tasks, pool, runner, logger } = deps;
  const stopTimeoutMs = deps.stopTimeoutMs ?? TASK_STOP_TIMEOUT_MS;
  let stopping = new AbortController();
  let loop: Promise<void> | undefined;
  /** The end of the queue of passes: what keeps them one at a time. */
  let tail: Promise<unknown> = Promise.resolve();
  /** The context of the run in hand, for a stop that gives up on it. */
  let inHand: ExecutionContext | undefined;

  async function runCompany(
    { module, task }: RegisteredWorkerTask,
    companyId: CompanyId,
    stopSignal: AbortSignal,
  ): Promise<boolean> {
    const runId = randomUUID();
    const context = createExecutionContext({ companyId, actor: { kind: "system", component: task.name }, runId });
    let ended = false;
    let open: Promise<unknown> | undefined;
    const openUnit = async <T>(
      given: ExecutionContext,
      work: (uow: UnitOfWork) => Promise<T>,
    ): Promise<T> => {
      if (ended) throw new ContextExpiredError();
      if (open !== undefined) throw new NestedUnitOfWorkError();
      const unit = runner.run(module, given, work, { lockTimeoutMs: TASK_LOCK_TIMEOUT_MS });
      open = unit;
      try {
        return await unit;
      } finally {
        open = undefined;
      }
    };
    const runInTransaction: RunInTransaction = <T>(given: ExecutionContext, work: (uow: UnitOfWork) => Promise<T>) => {
      const unit = openUnit(given, work);
      // A task that does not await a unit must not take the process down when it fails or is
      // refused (an unhandled rejection ends it, the outbox with it). Who awaits still gets the error;
      // the line here is for one nobody awaits.
      unit.catch((error: unknown) => {
        logger.warn({ err: error, task: task.name, companyId, runId }, "A worker task's unit failed or was refused");
      });
      return unit;
    };
    inHand = context;
    return runWithLogContext({ runId, companyId }, async () => {
      try {
        await task.run(Object.freeze({ companyId, context, runInTransaction, stopSignal }));
        if (open === undefined) return true;
        logger.error({ task: task.name, companyId, runId }, "Worker task returned with a unit still open");
        return false;
      } catch (error) {
        logger.error({ err: error, task: task.name, companyId, runId }, "Worker task failed; it will run again");
        return false;
      } finally {
        ended = true;
        // A unit the task left open finishes, on a context still live, before the next company
        // begins. Only a stop that gives up expires the context under it.
        await open?.then(
          () => undefined,
          () => undefined,
        );
        expireContext(context);
        inHand = undefined;
      }
    });
  }

  async function pass(entry: RegisteredWorkerTask, stopSignal: AbortSignal): Promise<TaskPass> {
    const ran: CompanyId[] = [];
    const failed: CompanyId[] = [];
    let after: CompanyId | null = null;
    while (!stopSignal.aborted) {
      const result: { rows: { company_id: string }[] } = await pool.withClient((client) =>
        client.query<{ company_id: string }>(NEXT_COMPANY_SQL, [after]),
      );
      const next = result.rows[0];
      // Asked again: a stop raised during the read starts nothing.
      if (next === undefined || stopSignal.aborted) break;
      after = toCompanyId(next.company_id);
      ran.push(after);
      if (!(await runCompany(entry, after, stopSignal))) failed.push(after);
    }
    return { ran, failed };
  }

  function enqueue(entry: RegisteredWorkerTask, stopSignal: AbortSignal): Promise<TaskPass> {
    const next = tail.then(() => pass(entry, stopSignal));
    tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function run(stopSignal: AbortSignal): Promise<void> {
    const due = tasks.map((entry) => ({ entry, at: performance.now() }));
    while (!stopSignal.aborted) {
      for (const item of due) {
        if (stopSignal.aborted) return;
        if (performance.now() < item.at) continue;
        try {
          await enqueue(item.entry, stopSignal);
        } catch (error) {
          logger.error({ err: error, task: item.entry.task.name }, "Worker task pass failed; it will run again");
        } finally {
          item.at = performance.now() + item.entry.task.everyMs;
        }
      }
      const wait = Math.max(0, Math.ceil(Math.min(...due.map((item) => item.at)) - performance.now()));
      // Rejects only when the stop signal ends the wait.
      await sleep(wait, undefined, { signal: stopSignal }).catch(() => undefined);
    }
  }

  return {
    async runOnce(name) {
      const entry = tasks.find((candidate) => candidate.task.name === name);
      if (entry === undefined) throw new Error(`No worker task is named "${name}"`);
      return enqueue(entry, stopping.signal);
    },
    start() {
      if (loop !== undefined || tasks.length === 0) return;
      loop = run(stopping.signal);
    },
    async stop() {
      const controller = stopping;
      controller.abort();
      const bound = new AbortController();
      const finished = await Promise.race([
        Promise.all([loop, tail]).then(() => true),
        sleep(stopTimeoutMs, false, { signal: bound.signal }).catch(() => true),
      ]);
      bound.abort();
      if (!finished) {
        // The run is left behind: it can open no further unit.
        if (inHand !== undefined) expireContext(inHand);
        logger.error({ stopTimeoutMs }, "A worker task did not finish in time; stopping without it");
      }
      loop = undefined;
      // The signal is fresh for a later start() or runOnce(). After a give-up they still wait
      // behind the hung pass.
      if (stopping === controller) stopping = new AbortController();
      return { finished };
    },
  };
}
