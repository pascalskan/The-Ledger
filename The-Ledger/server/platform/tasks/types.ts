import type { CompanyId, ExecutionContext } from "../context/execution-context";
import type { RunInTransaction } from "../db/unit-of-work";

// Phase 6 spec §4.1: what a module registers as a periodic task, and what each run is given.

export interface WorkerTaskJob {
  /** The one active company this run is for. */
  readonly companyId: CompanyId;
  /** A system context for that company: component = the task's name, no causation. */
  readonly context: ExecutionContext;
  /**
   * A short unit of work with a 5 second lock timeout, one at a time (a second one while the first
   * is open is refused). `run` itself has no transaction around it, so a provider call goes between
   * two units. Refused once the run has ended. It stays usable after `stopSignal` is raised, so the
   * step in hand can record what happened.
   */
  readonly runInTransaction: RunInTransaction;
  /**
   * Raised when the worker is stopping. It means "start nothing new": the step in hand, a provider
   * call included, finishes. Never hand it to a call already being made.
   */
  readonly stopSignal: AbortSignal;
}

export interface WorkerTask {
  /** `<module>.<purpose>`, for example `accounting.send`; unique among tasks and subscribers. */
  readonly name: string;
  /** Milliseconds from the end of one pass over the companies to the start of the next. */
  readonly everyMs: number;
  run(job: WorkerTaskJob): Promise<void>;
}

/** A task as the platform registered it. */
export interface RegisteredWorkerTask {
  readonly module: string;
  readonly task: WorkerTask;
}
