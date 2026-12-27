/**
 * Race helpers (spec 9.1, "Deterministic races"): a seeded PRNG whose seed is printed on failure, a row lock held by
 * a second owner connection, and a wait for queued lock waiters. No sleeps order anything.
 */
import { randomInt } from 'node:crypto';
import { bounded, deferred, pollUntil } from '../latch.ts';
import type { Harness } from '../harness.ts';

export interface Prng {
  /** [0, 1) */
  next(): number;
  int(minInclusive: number, maxInclusive: number): number;
  pick<T>(items: readonly T[]): T;
}

/** mulberry32: small, deterministic, good enough to shuffle a start order. */
export function createPrng(seed: number): Prng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));
  return { next, int, pick: <T>(items: readonly T[]): T => items[int(0, items.length - 1)]! };
}

/**
 * Runs `fn` `count` times, each with its own seed (`base + i`). A failure names the seed of the failing run, so
 * `seededRuns(label, 1, fn, seed)` replays it.
 */
export async function seededRuns(
  label: string,
  count: number,
  fn: (prng: Prng, iteration: number) => Promise<void>,
  base: number = randomInt(0, 2 ** 31),
): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    const seed = base + i;
    try {
      await fn(createPrng(seed), i);
    } catch (error) {
      throw new Error(`gate: ${label} failed on run ${i + 1}/${count} with seed=${seed}: ${(error as Error).message}`, { cause: error });
    }
  }
}

export interface HeldLock {
  /** Rolls the holding transaction back. Safe to call twice. */
  release(): Promise<void>;
}

/**
 * Takes a lock (`SELECT ... FOR NO KEY UPDATE`, or any statement) on ONE owner connection and holds it until
 * `release()`. The owner pool has two connections: while a lock is held, at most one other owner query may be open.
 */
export async function holdRowLock(h: Harness, text: string, values: unknown[] = []): Promise<HeldLock> {
  const held = deferred<void>();
  const let_go = deferred<void>();
  const done = h.pools.owner.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      const result = await client.query(text, values);
      if (result.command === 'SELECT' && result.rowCount === 0) throw new Error('gate: the lock statement matched no row, so nothing is held');
      held.resolve();
      await let_go.promise;
    } finally {
      await client.query('ROLLBACK');
    }
  });
  done.catch((error: unknown) => held.reject(error));
  await bounded(held.promise, undefined, 'taking the row lock');
  return {
    async release() {
      let_go.resolve();
      await done;
    },
  };
}

/** Resolves once at least `count` backends of this database are waiting on a lock (so a use case is really queued). */
export async function waitForLockWaiters(h: Harness, count: number, options: { timeoutMs?: number } = {}): Promise<void> {
  await pollUntil(
    async () => {
      const res = await h.ownerQuery<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      );
      return res.rows[0]!.n >= count;
    },
    { label: `${count} lock waiter(s)`, timeoutMs: options.timeoutMs },
  );
}
