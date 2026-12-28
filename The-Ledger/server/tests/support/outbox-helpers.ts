/**
 * Helpers for the outbox and causation gate tests (G0-09 to G0-19, G0-44): committing a probe event, draining
 * leftovers from earlier tests, reading the outbox and event log as the owner, and waiting on the DATABASE clock
 * (never a fixed sleep: spec 9.13).
 */
import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '../../platform/testing/index.ts';
import type { Harness, TestWorker } from './harness.ts';
import { CYCLE_BOUND_MS, bounded, pollUntil } from './latch.ts';
import { PROBE_EVENT_TYPES, PROBE_MODULES } from './probe-modules.ts';

export interface CommittedEvent {
  readonly eventId: string;
  /** The source object ID the event is about. */
  readonly id: string;
}

/** Commits one probe event in its own unit (default: `GateProbeRecorded`, module alpha, company A, user U1, role pm). */
export async function commitEvent(
  h: Harness,
  options: { context?: ExecutionContext; id?: string; payload?: Record<string, string | number | boolean | null>; jobId?: string; module?: string; eventType?: string } = {},
): Promise<CommittedEvent> {
  const id = options.id ?? randomUUID();
  const eventId = await h.run(options.module ?? PROBE_MODULES.alpha, options.context ?? h.userContext(), (uow) =>
    uow.events.record({
      eventType: options.eventType ?? PROBE_EVENT_TYPES.plain,
      sourceObjectType: 'probe',
      sourceObjectId: id,
      payload: options.payload ?? { n: 1 },
      ...(options.jobId === undefined ? {} : { jobId: options.jobId }),
    }),
  );
  return { eventId, id };
}

/**
 * Removes outbox rows that are not delivered: leftovers of earlier tests and files would otherwise be claimed
 * by this test's workers. The owner may delete from the outbox (only the append-only tables are protected).
 */
export async function drainOutbox(h: Harness): Promise<void> {
  await h.ownerQuery(`DELETE FROM intelligence.event_outbox WHERE status <> 'delivered'`);
}

export interface OutboxRowView {
  status: string;
  retry_count: number;
  locked_by: string | null;
  locked_at: Date | null;
  delivered_at: Date | null;
  dead_lettered_at: Date | null;
  delivered_subscribers: string[];
  last_error: string | null;
  next_attempt_at: Date;
  causation_event_id: string | null;
  causation_actor_id: string | null;
  actor_id: string | null;
  source_module: string;
  job_id: string | null;
  occurred_at: Date;
}

export async function outboxRow(h: Harness, eventId: string): Promise<OutboxRowView | undefined> {
  const r = await h.ownerQuery<OutboxRowView>(`SELECT * FROM intelligence.event_outbox WHERE event_id = $1`, [eventId]);
  return r.rows[0];
}

export async function eventLogRows(h: Harness, eventId: string): Promise<Array<Record<string, unknown>>> {
  const r = await h.ownerQuery(`SELECT * FROM intelligence.event_log WHERE event_id = $1`, [eventId]);
  return r.rows;
}

/** The database clock at full precision, as text (compare in SQL, not in JavaScript, to keep microseconds). */
export async function dbClock(h: Harness): Promise<string> {
  const r = await h.ownerQuery<{ now: string }>(`SELECT clock_timestamp()::text AS now`);
  return r.rows[0]!.now;
}

/** Waits (polling the database clock, bounded) until the event's `next_attempt_at` has passed. */
export async function waitUntilDue(h: Harness, eventId: string): Promise<void> {
  await pollUntil(
    async () => {
      const r = await h.ownerQuery<{ due: boolean }>(`SELECT now() >= next_attempt_at AS due FROM intelligence.event_outbox WHERE event_id = $1`, [eventId]);
      return r.rows[0]?.due === true;
    },
    { label: `event ${eventId} due` },
  );
}

/**
 * Makes the event due now, as if the backoff had passed. Tests that need a recovery or a failure to be observed
 * BEFORE the next claim use a long base backoff (so the same runOnce cannot also claim the row) and then call this,
 * which keeps them independent of how long a statement takes on a loaded machine.
 */
export async function makeDue(h: Harness, eventId: string): Promise<void> {
  await h.ownerQuery(`UPDATE intelligence.event_outbox SET next_attempt_at = now() WHERE event_id = $1`, [eventId]);
}

/**
 * A whole run shares one outbox, claimed oldest first, so a bounded number of cycles can end before it reaches a row of
 * the running test. This makes the due rows named the oldest, keeping their order among themselves. A row that waits for
 * a later time (a backoff, a row postponed by the test) is left as it is.
 */
export async function putFirst(h: Harness, rows: { companyId: string } | { eventIds: readonly string[] }): Promise<void> {
  const [where, value] = 'companyId' in rows ? ['company_id = $1', rows.companyId] : ['event_id = ANY($1::uuid[])', rows.eventIds];
  await h.ownerQuery(
    `UPDATE intelligence.event_outbox SET next_attempt_at = next_attempt_at - interval '1 day'
      WHERE ${where} AND status = 'pending' AND next_attempt_at <= now()`,
    [value],
  );
}

/** Runs `worker.runOnce()` on every worker concurrently, repeatedly, until none of `eventIds` is pending or processing. */
export async function runUntilIdle(workers: readonly TestWorker[], h: Harness, eventIds: readonly string[], maxCycles = 20): Promise<number> {
  let claimed = 0;
  await putFirst(h, { eventIds });
  for (let cycle = 0; cycle < maxCycles; cycle++) {
    const results = await bounded(Promise.all(workers.map((w) => w.worker.runOnce())), CYCLE_BOUND_MS, 'worker cycle');
    claimed += results.reduce((n, r) => n + r.claimed, 0);
    const open = await h.ownerQuery(`SELECT event_id FROM intelligence.event_outbox WHERE event_id = ANY($1::uuid[]) AND status IN ('pending','processing','failed')`, [eventIds]);
    if ((open.rowCount ?? 0) === 0) return claimed;
    // A failed row waits out its backoff on the DATABASE clock, so a failing subscriber cannot use up the cycles in milliseconds.
    for (const row of open.rows as Array<{ event_id: string }>) await waitUntilDue(h, row.event_id).catch(() => undefined);
  }
  throw new Error('gate: the outbox did not go idle');
}

/** Runs `fn` with a worker and stops it (and closes its pool) afterwards. */
export async function withWorker<T>(h: Harness, options: Parameters<Harness['createTestWorker']>[0], fn: (w: TestWorker) => Promise<T>): Promise<T> {
  const w = await h.createTestWorker(options);
  try {
    return await fn(w);
  } finally {
    await w.stop();
  }
}
