/**
 * Deterministic synchronisation for the timing-sensitive gate tests
 * (spec §9.13: G0-14, G0-38). Explicit promises, never sleeps; every wait is
 * bounded so a deadlock fails the test instead of hanging it.
 */

/** Default bound for a single await in a latch-driven test (§9.13: 10 seconds). */
export const AWAIT_BOUND_MS = 10_000;

/** Bound for a whole worker cycle, or a burst of concurrent requests (two awaits' worth). */
export const CYCLE_BOUND_MS = 20_000;

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
  readonly settled: boolean;
}

export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  let settled = false;
  const promise = new Promise<T>((res, rej) => {
    resolve = (v) => { settled = true; res(v); };
    reject = (e) => { settled = true; rej(e); };
  });
  return {
    promise,
    resolve: (v) => resolve(v),
    reject: (e) => reject(e),
    get settled() { return settled; },
  };
}

/**
 * A latch: code under test calls `wait()`; the test sees `reached` resolve when
 * the first waiter arrives, and lets every waiter through with `release()`.
 * `holdFirstOnly` makes only the first `wait()` block (G0-14(a): the latch holds
 * W1's invocation; W2's later call runs straight through).
 */
export class Latch {
  private readonly gate = deferred<void>();
  private readonly arrived = deferred<void>();
  private waiters = 0;

  constructor(private readonly options: { holdFirstOnly?: boolean; label?: string; boundMs?: number } = {}) {}

  /** Resolves when the first waiter has reached the latch. */
  get reached(): Promise<void> {
    return this.arrived.promise;
  }

  get waiterCount(): number {
    return this.waiters;
  }

  async wait(): Promise<void> {
    this.waiters += 1;
    const first = this.waiters === 1;
    if (first) this.arrived.resolve();
    if (this.options.holdFirstOnly && !first) return;
    await bounded(this.gate.promise, this.options.boundMs ?? AWAIT_BOUND_MS, `latch ${this.options.label ?? ''} wait`);
  }

  release(): void {
    this.gate.resolve();
  }
}

/**
 * The bound of a wait that includes starting a `tsx` process. One start of the tenant CLI took about 3 s on an idle
 * laptop and 23 to 25 s with as many busy processes added as it has threads (16), so `AWAIT_BOUND_MS` is too short for it.
 * A whole run under load passed 40 s, so it is far above what one start needs: a test waits for the event, not the time.
 */
export const PROCESS_START_BOUND_MS = 90_000;

/** The timeout of a test that starts such processes: two of them at their bound, and the rest of the test. */
export const PROCESS_TEST_TIMEOUT_MS = 240_000;

/** Rejects if `promise` has not settled within `ms`. */
export async function bounded<T>(promise: Promise<T>, ms: number = AWAIT_BOUND_MS, label = 'await'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`gate: ${label} did not settle within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Polls `check` until it returns true, without a fixed sleep between the test
 * and the condition (§9.13, G0-15: "polling `SELECT now() >= next_attempt_at`").
 */
export async function pollUntil(
  check: () => Promise<boolean>,
  options: { timeoutMs?: number; intervalMs?: number; label?: string } = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? AWAIT_BOUND_MS;
  const intervalMs = options.intervalMs ?? 5;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // A check that itself hangs is bounded too.
    const remaining = Math.max(1, deadline - Date.now());
    const done = await bounded(check(), remaining, `${options.label ?? 'condition'} check`).catch((error: unknown) => {
      throw error;
    });
    if (done) return;
    if (Date.now() > deadline) {
      throw new Error(`gate: ${options.label ?? 'condition'} not met within ${timeoutMs} ms`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
