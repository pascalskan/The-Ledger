import os from "node:os";
import type { Request } from "express";
import type { Logger } from "pino";
import { ClientGoneError, ServiceBusyError } from "../errors/platform-errors";
import type { Passwords, PasswordTurn } from "../registry/capabilities";
import {
  createPasswordThreads,
  type PasswordJob,
  type PasswordRun,
  type PasswordThreadOptions,
} from "./password-threads";

// PA2-12, Phase 0 §4.11.3(g): the one queue for password work, first come first served, over the
// password threads (or a test's engine in their place).

/** A test's stand-in for the threads, run in-process behind the same queue. */
export interface PasswordEngine {
  hash(password: string): Promise<string>;
  compare(password: string, hash: string): Promise<boolean>;
  readonly threads: number;
  readonly hashMs: number;
}

const MIN_PLACES = 20;
/** The waiting places assume this much of a wait; the rest of the longest wait covers the database units. */
const PLACES_WAIT_MS = 8000;
const MIN_LONGEST_WAIT_MS = 10_000;
/**
 * The longest a turn is held, from its grant: a `work` that never settles (a database socket that
 * died silently) must not keep it for ever. The longest honest turn is about 20 s: two units at the
 * lock timeout and one job at its limit.
 */
export const PASSWORD_TURN_LIMIT_MS = 30_000;

/** Identity spec §6.4: `password_queue_full` is written at most this often, per process. */
const QUEUE_LINE_EVERY_MS = 60_000;

/** A cost-12 hash of a discarded random value, for an engine; threads make their own at start-up. */
const ENGINE_DECOY = "$2b$12$yEJIkYQLEaUc5Mw7otZJJuBM3REnPDGhYZ8KbCwCo8IC5tRE90IpW";

export const defaultPasswordThreads = (): number => (os.availableParallelism() === 1 ? 1 : 2);

export interface PasswordsOptions {
  readonly logger: Logger;
  readonly threads?: number;
  readonly engine?: PasswordEngine;
  /** Tests only. */
  readonly threadOptions?: Pick<PasswordThreadOptions, "file" | "jobLimitMs">;
  /** Tests only. */
  readonly createThreads?: typeof createPasswordThreads;
}

/** A share of the queue: at most `places` calls of it wait or work at once. */
interface Share {
  readonly places: number;
  held: number;
}

export interface PasswordService {
  readonly passwords: Passwords;
  /**
   * The same queue, for callers that together may hold at most `places` of it, waiting or working
   * (PA6a-08). Above that, SERVICE_BUSY. A place is held as long as its turn is.
   */
  limited(places: number): Passwords;
  /** Starts the threads, once. The API calls it before it listens; otherwise the first use does. */
  start(): Promise<void>;
  /** For tests. */
  close(): Promise<void>;
}

interface Ready {
  readonly capacity: number;
  readonly places: number;
  readonly longestWaitMs: number;
  readonly decoy: string;
  run(job: PasswordJob): PasswordRun;
  working(): boolean;
}

/** True once the response can no longer be answered. */
const gone = (res: Request["res"]) => res !== undefined && (res.destroyed || res.writableFinished || res.closed);

export function createPasswords(options: PasswordsOptions): PasswordService {
  const { logger, engine } = options;
  let threads: ReturnType<typeof createPasswordThreads> | undefined;
  let starting: Promise<Ready> | undefined;
  let active = 0;
  const waiting: { grant(): void }[] = [];

  let queueLineAt: number | undefined;
  let queueLinesHeld = 0;
  /** The queue refused, or a wait ended: nothing about who asked. A client that leaves is neither. */
  function noteQueueFull(): void {
    const now = performance.now();
    if (queueLineAt !== undefined && now - queueLineAt < QUEUE_LINE_EVERY_MS) {
      queueLinesHeld += 1;
      return;
    }
    logger.warn({ suppressed: queueLinesHeld }, "password_queue_full");
    queueLineAt = now;
    queueLinesHeld = 0;
  }

  function sized(capacity: number, hashMs: number): Pick<Ready, "capacity" | "places" | "longestWaitMs"> {
    const places = Math.max(MIN_PLACES, Math.floor((PLACES_WAIT_MS * capacity) / hashMs));
    const longestWaitMs = Math.max(MIN_LONGEST_WAIT_MS, (25 * hashMs) / capacity);
    if (longestWaitMs > MIN_LONGEST_WAIT_MS) logger.warn("password_threads_slow");
    return { capacity, places, longestWaitMs };
  }

  async function prepare(): Promise<Ready> {
    if (engine !== undefined) {
      return {
        ...sized(engine.threads, engine.hashMs),
        decoy: ENGINE_DECOY,
        run: ({ password, hash }) => {
          const answer: Promise<unknown> = hash === undefined ? engine.hash(password) : engine.compare(password, hash);
          return { answer, ended: answer.then(() => undefined, () => undefined) };
        },
        working: () => true,
      };
    }
    const size = options.threads ?? defaultPasswordThreads();
    const pool = (options.createThreads ?? createPasswordThreads)({ size, logger, ...options.threadOptions });
    threads = pool;
    const { hashMs, decoy } = await pool.start();
    return { ...sized(size, hashMs), decoy, run: pool.run, working: pool.working };
  }

  // A failed start is not remembered: the next use tries again.
  const ready = () =>
    (starting ??= prepare().catch((error: unknown) => {
      starting = undefined;
      throw error;
    }));

  /** Waits for one of `capacity` turns. */
  function acquire(queue: Ready, res: Request["res"]): Promise<void> {
    if (!queue.working()) return Promise.reject(new ServiceBusyError());
    if (active < queue.capacity) {
      active += 1;
      return Promise.resolve();
    }
    if (waiting.length >= queue.places) {
      noteQueueFull();
      return Promise.reject(new ServiceBusyError());
    }
    return new Promise((resolve, reject) => {
      const leave = () => {
        clearTimeout(timer);
        res?.removeListener("close", dropped);
      };
      const waiter = {
        grant() {
          leave();
          if (gone(res)) reject(new ClientGoneError());
          else if (!queue.working()) reject(new ServiceBusyError());
          else {
            active += 1;
            resolve();
          }
        },
      };
      const remove = (error: Error) => {
        leave();
        const at = waiting.indexOf(waiter);
        if (at >= 0) waiting.splice(at, 1);
        reject(error);
      };
      const dropped = () => remove(new ClientGoneError());
      const timer = setTimeout(() => {
        noteQueueFull();
        remove(new ServiceBusyError());
      }, queue.longestWaitMs);
      timer.unref();
      res?.once("close", dropped);
      waiting.push(waiter);
    });
  }

  function release(capacity: number): void {
    active -= 1;
    // a waiter that is turned away takes no turn, so look again
    while (active < capacity && waiting.length > 0) waiting.shift()!.grant();
  }

  async function withTurn<T>(
    share: Share | undefined,
    req: Request | undefined,
    work: (turn: PasswordTurn) => Promise<T>,
  ): Promise<T> {
    // Without the response a waiter whose client has gone could not be dropped.
    if (req !== undefined && req.res === undefined) throw new Error("A password turn needs the request's response");
    const res = req?.res;
    if (gone(res)) throw new ClientGoneError();
    // Counted before the first await, so that calls made together cannot all pass.
    if (share !== undefined) {
      if (share.held >= share.places) throw new ServiceBusyError();
      share.held += 1;
    }
    const giveBack = () => {
      if (share !== undefined) share.held -= 1;
    };
    let queue: Ready;
    try {
      try {
        queue = await ready();
      } catch {
        throw new ServiceBusyError();
      }
      if (gone(res)) throw new ClientGoneError();
      await acquire(queue, res);
    } catch (error) {
      giveBack(); // no turn was had
      throw error;
    }

    let over = false;
    let released = false;
    const releaseOnce = () => {
      if (released) return;
      released = true;
      giveBack();
      release(queue.capacity);
    };
    let job: Promise<unknown> | undefined;
    let running = false;
    /** The one job of a turn. Every failure is SERVICE_BUSY, carrying nothing. */
    function start(input: PasswordJob): Promise<unknown> {
      if (over || job !== undefined) throw new Error("A password turn does one job, while it lasts");
      running = true;
      const run = Promise.resolve().then(() => queue.run(input));
      const done = run
        .then((taken) => taken.answer)
        .catch(() => {
          throw new ServiceBusyError();
        });
      // The turn lasts as long as a thread is working on the job (§4.11.3(g)), not only until the
      // caller has its answer.
      void run
        .then((taken) => taken.ended)
        .catch(() => undefined)
        .then(() => {
          running = false;
          if (over) releaseOnce();
        });
      done.catch(() => undefined); // handled even if `work` never awaits it
      job = done;
      return done;
    }
    const turn: PasswordTurn = Object.freeze({
      async compare(password: string, hash: string | null): Promise<boolean> {
        const result = await start({ password, hash: hash ?? queue.decoy });
        // only the boolean true is a match, and nothing matches an account that has no hash
        return hash !== null && result === true;
      },
      async hash(password: string): Promise<string> {
        const result = await start({ password });
        if (typeof result !== "string") throw new ServiceBusyError();
        return result;
      },
    });

    let ceiling: NodeJS.Timeout | undefined;
    const expired = new Promise<never>((_, reject) => {
      ceiling = setTimeout(() => {
        over = true; // no job can start from now on
        logger.warn("password_turn_expired");
        reject(new ServiceBusyError());
      }, PASSWORD_TURN_LIMIT_MS);
      ceiling.unref();
    });
    try {
      // `race` keeps a handler on `work`, so a rejection that comes after the ceiling is handled.
      return await Promise.race([(async () => work(turn))(), expired]);
    } finally {
      clearTimeout(ceiling);
      over = true;
      // A job that is still running keeps the turn until it ends.
      if (!running) releaseOnce();
    }
  }

  const view = (share?: Share): Passwords =>
    Object.freeze({
      withTurn: <T>(req: Request | undefined, work: (turn: PasswordTurn) => Promise<T>) => withTurn(share, req, work),
    });

  return Object.freeze({
    passwords: view(),
    limited: (places: number) => view({ places, held: 0 }),
    start: async () => void (await ready()),
    async close() {
      await threads?.close();
    },
  });
}
