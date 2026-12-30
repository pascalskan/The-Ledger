import type { OutboxSettings } from "../config";
import type { TestPools } from "./index";

// Tests only: what the worker's database tests share.

/** Small backoff and poll times, so no test waits. */
export const FAST_OUTBOX: OutboxSettings = { maxAttempts: 5, baseBackoffMs: 20, pollIntervalMs: 20, batchSize: 10, staleLockMs: 300000 };

export function outboxRows(pools: () => TestPools) {
  const query = (text: string, values: unknown[] = []) => pools().owner.withClient((c) => c.query(text, values));
  return {
    rowOf: async (eventId: string) => (await query("SELECT * FROM intelligence.event_outbox WHERE event_id = $1", [eventId])).rows[0],
    /** Makes a row waiting for its backoff due now, instead of sleeping until it is. */
    makeDue: (eventId: string) =>
      query("UPDATE intelligence.event_outbox SET next_attempt_at = now() - interval '1 second' WHERE event_id = $1", [eventId]),
  };
}

/**
 * Empties the queue. A file that runs the worker until nothing waits does this first: the database may
 * still hold every undelivered event of the files that ran before it.
 */
export const clearOutbox = (pools: TestPools) =>
  pools.owner.withClient((client) => client.query("DELETE FROM intelligence.event_outbox"));
