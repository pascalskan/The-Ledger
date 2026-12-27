import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { Logger } from "pino";

// PA2-12, Phase 0 §4.11.3(g): the password threads. Nothing here logs or throws anything that came
// from a job: a password goes to a thread in the message and nowhere else.

export const PASSWORD_JOB_LIMIT_MS = 10_000;
/** While replacing a thread keeps failing, at most one attempt in this long. */
const RETRY_MS = 1000;

/** Beside this module, both as source and in the bundle (`dist/password-worker.cjs`). */
function workerFile(): string {
  const directory = typeof __dirname === "string" ? __dirname : path.dirname(fileURLToPath(import.meta.url));
  return path.join(directory, "password-worker.cjs");
}

/** One hash (no `hash`) or one comparison. */
export interface PasswordJob {
  readonly password: string;
  readonly hash?: string;
}

export interface PasswordRun {
  /** The thread's answer; rejects, with no detail, for every failure. */
  readonly answer: Promise<unknown>;
  /** Resolves once no thread is working on the job, which may be after `answer` has settled. */
  readonly ended: Promise<void>;
}

export interface PasswordThreads {
  /** Every thread hashes once, all at once. Rejects if none can. */
  start(): Promise<{ hashMs: number; decoy: string }>;
  run(job: PasswordJob): PasswordRun;
  /** False while no thread is running or being replaced. */
  working(): boolean;
  /** For tests: the API has no shutdown hook, and idle threads end with the process. */
  close(): Promise<void>;
}

export interface PasswordThreadOptions {
  readonly size: number;
  readonly logger: Logger;
  /** Tests only. */
  readonly file?: string;
  readonly jobLimitMs?: number;
}

interface Pending {
  readonly id: number;
  readonly job: PasswordJob;
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
  /** No thread holds the job any longer. */
  readonly end: () => void;
  timer?: NodeJS.Timeout;
  /** Called when a thread takes the job. */
  readonly taken?: (worker: Worker) => void;
}

interface Slot {
  worker: Worker | undefined;
  current: Pending | undefined;
  /** Runs while the thread has a job: at its end the thread has worked on it for the whole limit. */
  limit: NodeJS.Timeout | undefined;
  failing: boolean;
  lastAttempt: number;
  retry: NodeJS.Timeout | undefined;
}

const failed = () => new Error("Password work failed");

export function createPasswordThreads(options: PasswordThreadOptions): PasswordThreads {
  const { size, logger } = options;
  const jobLimit = options.jobLimitMs ?? PASSWORD_JOB_LIMIT_MS;
  const waiting: Pending[] = [];
  let slots: Slot[] = [];
  let nextId = 0;
  let closed = false;

  const working = () => slots.some((slot) => slot.worker !== undefined);

  function dispatch(): void {
    for (const slot of slots) {
      if (waiting.length === 0) return;
      const worker = slot.worker;
      if (worker === undefined || slot.current !== undefined) continue;
      const pending = waiting.shift()!;
      slot.current = pending;
      slot.limit = setTimeout(() => fail(slot), jobLimit);
      worker.ref(); // a busy thread keeps the process alive, an idle one does not
      pending.taken?.(worker);
      try {
        worker.postMessage({ id: pending.id, password: pending.job.password, hash: pending.job.hash });
      } catch {
        fail(slot);
      }
    }
  }

  function settle(pending: Pending, result: unknown, ok: boolean): void {
    clearTimeout(pending.timer);
    if (ok) pending.resolve(result);
    else pending.reject(failed());
  }

  /** A job no thread has taken: fail it, and it is over. */
  function drop(pending: Pending): void {
    settle(pending, undefined, false);
    pending.end();
  }

  /** The slot's thread hangs, errored or exited: fail its job, end it and replace it. */
  function fail(slot: Slot): void {
    const worker = slot.worker;
    const current = slot.current;
    clearTimeout(slot.limit);
    slot.worker = undefined;
    slot.current = undefined;
    if (worker !== undefined) void worker.terminate().catch(() => undefined);
    if (closed) return;
    logger.warn("password_thread_failed");
    const delay = slot.failing ? Math.max(0, slot.lastAttempt + RETRY_MS - Date.now()) : 0;
    slot.failing = true;
    if (current !== undefined) {
      settle(current, undefined, false);
      current.end();
    }
    if (delay === 0) {
      spawn(slot);
    } else {
      slot.retry = setTimeout(() => spawn(slot), delay);
      slot.retry.unref();
    }
    if (!working()) for (const pending of waiting.splice(0)) drop(pending);
    dispatch();
  }

  function spawn(slot: Slot): void {
    slot.retry = undefined;
    if (closed) return;
    slot.lastAttempt = Date.now();
    let worker: Worker;
    try {
      // env: {} so that no secret is copied into the thread; its output is discarded.
      worker = new Worker(options.file ?? workerFile(), { env: {}, execArgv: [], stdout: true, stderr: true });
    } catch {
      fail(slot);
      return;
    }
    slot.worker = worker;
    // The piped output is never read, so it reaches nobody. Reading it would keep the process alive.
    worker.on("message", (message: { id?: unknown; result?: unknown; failed?: unknown }) => {
      const current = slot.current;
      if (slot.worker !== worker || current === undefined || message?.id !== current.id) return;
      clearTimeout(slot.limit);
      slot.current = undefined;
      worker.unref();
      const ok = message.failed !== true;
      if (ok) slot.failing = false;
      settle(current, message.result, ok);
      current.end();
      dispatch();
    });
    // The error itself is never read: its text could hold anything.
    worker.on("error", () => {
      if (slot.worker === worker) fail(slot);
    });
    worker.on("exit", () => {
      if (slot.worker === worker) fail(slot);
    });
    worker.unref();
    dispatch();
  }

  function submit(job: PasswordJob, taken?: (worker: Worker) => void): PasswordRun {
    if (closed || !working()) return { answer: Promise.reject(failed()), ended: Promise.resolve() };
    let end!: () => void;
    const ended = new Promise<void>((resolve) => (end = resolve));
    const answer = new Promise((resolve, reject) => {
      const pending: Pending = { id: ++nextId, job, resolve, reject, end, ...(taken === undefined ? {} : { taken }) };
      // The job's limit covers any wait for a thread as well as the work. A thread that took it late
      // is left to finish (its answer then changes nothing) until its own limit, which starts when it
      // takes the job: only that one ends a thread. The job is over (`ended`) only then.
      pending.timer = setTimeout(() => {
        const at = waiting.indexOf(pending);
        if (at >= 0) {
          waiting.splice(at, 1);
          drop(pending);
        } else {
          settle(pending, undefined, false);
        }
      }, jobLimit);
      waiting.push(pending);
      dispatch();
    });
    return { answer, ended };
  }

  return Object.freeze({
    async start() {
      slots = Array.from({ length: size }, () => ({
        worker: undefined,
        current: undefined,
        limit: undefined,
        failing: false,
        lastAttempt: 0,
        retry: undefined,
      }));
      for (const slot of slots) spawn(slot);
      // Timed from when the thread is up, so that starting it is not counted as hashing.
      const probes = Array.from({ length: size }, async () => {
        let from = performance.now();
        const hash = await submit({ password: randomBytes(32).toString("base64") }, (worker) => {
          from = performance.now();
          worker.once("online", () => (from = performance.now()));
        }).answer;
        if (typeof hash !== "string") throw failed();
        return { hash, ms: performance.now() - from };
      });
      const done = (await Promise.allSettled(probes)).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      if (done.length === 0) {
        await this.close();
        throw new Error("No password thread could start and hash");
      }
      return { hashMs: Math.max(...done.map((probe) => probe.ms)), decoy: done[0]!.hash };
    },
    run: (job: PasswordJob) => submit(job),
    working,
    async close() {
      closed = true;
      const threads = slots;
      for (const pending of waiting.splice(0)) drop(pending);
      await Promise.all(
        threads.map(async (slot) => {
          clearTimeout(slot.retry);
          clearTimeout(slot.limit);
          if (slot.current !== undefined) drop(slot.current);
          slot.current = undefined;
          const worker = slot.worker;
          slot.worker = undefined;
          await worker?.terminate().catch(() => undefined);
        }),
      );
    },
  });
}
