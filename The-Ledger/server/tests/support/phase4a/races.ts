/**
 * Deterministic races (spec 9.1, "L"): an owner trigger that makes one chosen statement wait on an advisory lock the
 * test holds. The request is then paused after everything it did before that statement, its locks included.
 */
import type { Harness } from '../harness.ts';
import { pollUntil } from '../latch.ts';
import { holdRowLock, waitForLockWaiters } from '../phase1/race.ts';

const KEY = 4_004_001;

export interface Pause {
  /** Lets the paused statements go and removes the trigger. Safe to call twice. */
  release(): Promise<void>;
}

export async function pauseOn(h: Harness, table: string, event: 'INSERT' | 'UPDATE', when: string): Promise<Pause> {
  await h.ownerQuery(
    `CREATE OR REPLACE FUNCTION inventory.gate_pause() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
     BEGIN PERFORM pg_catalog.pg_advisory_xact_lock_shared(${KEY}); RETURN NEW; END $$`,
  );
  await h.ownerQuery(`CREATE TRIGGER aaa_gate_pause BEFORE ${event} ON inventory.${table} FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION inventory.gate_pause()`);
  const held = await holdRowLock(h, `SELECT pg_advisory_xact_lock(${KEY})`);
  let done = false;
  return {
    async release() {
      if (done) return;
      done = true;
      await held.release();
      await h.ownerQuery(`DROP TRIGGER aaa_gate_pause ON inventory.${table}`);
      await h.ownerQuery('DROP FUNCTION inventory.gate_pause()');
    },
  };
}

/** Starts a supertest request now (it is lazy) and keeps whether it has answered. */
export function started<T>(request: PromiseLike<T>): { answer: Promise<T>; settled: () => boolean } {
  let settled = false;
  const answer = Promise.resolve(request).finally(() => {
    settled = true;
  });
  answer.catch(() => undefined);
  return { answer, settled: () => settled };
}

/** Until the request has answered or `waiting` backends wait on a lock: either way it has gone as far as it can. */
export async function goneAsFarAsItCan(h: Harness, request: { settled: () => boolean }, waiting: number): Promise<void> {
  await pollUntil(
    async () => {
      if (request.settled()) return true;
      const found = await h.ownerQuery<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      );
      return found.rows[0]!.n >= waiting;
    },
    { label: `${waiting} lock waiter(s) or an answer` },
  );
}

export { holdRowLock, waitForLockWaiters };
