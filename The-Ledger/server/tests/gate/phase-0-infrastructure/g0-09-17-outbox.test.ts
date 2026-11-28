/**
 * G0-09 to G0-17 and G0-44 - outbox integrity (gate items 3 and 4).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.5, 4.5, 9.12, 9.13.
 *
 * Every test commits its own events, drains leftovers of earlier tests first, and asserts on the outbox, the event
 * log and the probe subscribers' calls (keyed by event ID), as the owner. Timing uses explicit latches and the
 * database clock, never a fixed sleep (9.13): every await is bounded at 10 s, every test at 30 s.
 *
 * The backoff numbers of the spec (20 ms and so on) describe production-like settings, not a test contract (PM ruling):
 * where a test must observe a recovery or a failure BEFORE the next claim, it uses a 5 s base backoff and the owner
 * sets `next_attempt_at = now()` to simulate the backoff having passed (makeDue), so it never depends on how long
 * a statement takes on a loaded machine. G0-15 and G0-16 keep the spec's settings and the database-clock bounds.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditWriteFailedError } from '../../../platform/errors/platform-errors.ts';
import type { EventEnvelope, UnitOfWork } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { Latch, bounded, pollUntil } from '../../support/latch.ts';
import {
  commitEvent,
  dbClock,
  drainOutbox,
  eventLogRows,
  makeDue,
  outboxRow,
  runUntilIdle,
  waitUntilDue,
  withWorker,
} from '../../support/outbox-helpers.ts';
import { PROBE_AUDIT_TYPES, PROBE_EVENT_TYPES, PROBE_MODULES, PROBE_SUBSCRIBERS } from '../../support/probe-modules.ts';
import { validEvent, withAuditInsertRevoked } from '../../support/unit-helpers.ts';

let h: Harness;
const ALPHA = PROBE_MODULES.alpha;
const ONE = PROBE_SUBSCRIBERS.one;
const TWO = PROBE_SUBSCRIBERS.two;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  h.kit.reset();
  h.logs.clear();
  await drainOutbox(h);
});

/** The calls a probe subscriber received for one event. */
const callsFor = (subscriber: string, eventId: string) => h.kit.callsOf(subscriber).filter((c) => c.event.eventId === eventId);

/** An idempotent probe subscriber: one effect row per (subscriber, event), `ON CONFLICT DO NOTHING`. */
const writeEffect = (subscriber: string) => async (event: EventEnvelope, uow: UnitOfWork): Promise<void> => {
  await uow.tx.execute(
    sql`INSERT INTO gate_test.subscriber_effects (subscriber, effect_key) VALUES (${subscriber}, ${event.eventId}) ON CONFLICT DO NOTHING`,
  );
};

async function effectCount(subscriber: string, eventId: string): Promise<number> {
  const r = await h.ownerQuery<{ n: string }>(`SELECT count(*) AS n FROM gate_test.subscriber_effects WHERE subscriber = $1 AND effect_key = $2`, [subscriber, eventId]);
  return Number(r.rows[0]!.n);
}

describe('G0-09 and G0-10 an event written in a rolled-back transaction is never delivered (gate item 3)', () => {
  it('G0-09: an event recorded in a unit whose work then throws is never delivered; no outbox row, no event_log row', async () => {
    const good = await commitEvent(h); // control: the worker below is alive and delivers a committed event
    let eventId = '';
    await expect(
      h.run(ALPHA, h.userContext(), async (uow) => {
        eventId = await uow.events.record(validEvent(randomUUID()));
        throw new Error('the use case failed');
      }),
    ).rejects.toThrow('the use case failed');
    expect(eventId).not.toBe('');
    await withWorker(h, {}, async (w) => {
      await w.worker.runOnce();
      await w.worker.runOnce();
    });
    expect(h.kit.calls.filter((c) => c.event.eventId === eventId)).toEqual([]);
    expect(await outboxRow(h, eventId)).toBeUndefined();
    expect(await eventLogRows(h, eventId)).toEqual([]);
    expect((await outboxRow(h, good.eventId))?.status).toBe('delivered');
    expect(callsFor(ONE, good.eventId)).toHaveLength(1);
  });

  it('G0-10: an event recorded, then the audit write fails and is swallowed -> the unit rejects; the event is never delivered', async () => {
    const good = await commitEvent(h);
    let eventId = '';
    const error = await withAuditInsertRevoked(h, async () => {
      try {
        await h.run(ALPHA, h.userContext(), async (uow) => {
          eventId = await uow.events.record(validEvent(randomUUID()));
          try {
            await uow.audit.append({ entryType: PROBE_AUDIT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: randomUUID() });
          } catch {
            // swallowed
          }
        });
      } catch (e) {
        return e;
      }
      throw new Error('the unit should have rejected');
    });
    expect(error).toBeInstanceOf(AuditWriteFailedError);
    await withWorker(h, {}, async (w) => {
      await w.worker.runOnce();
      await w.worker.runOnce();
    });
    expect(h.kit.calls.filter((c) => c.event.eventId === eventId)).toEqual([]);
    expect(await outboxRow(h, eventId)).toBeUndefined();
    expect(await eventLogRows(h, eventId)).toEqual([]);
    expect((await outboxRow(h, good.eventId))?.status).toBe('delivered');
  });
});

describe('G0-11 delivery happy path, tenant context and envelope', () => {
  it('G0-11: two subscribers each called once with the documented envelope; the row is delivered; one matching event_log row', async () => {
    const { eventId, id } = await commitEvent(h, { payload: { n: 11, label: 'envelope' } });
    await withWorker(h, {}, (w) => runUntilIdle([w], h, [eventId]));

    for (const name of [ONE, TWO]) {
      const calls = callsFor(name, eventId);
      expect(calls, name).toHaveLength(1);
      const { event, context } = calls[0]!;
      expect(event).toMatchObject({
        eventId,
        eventType: PROBE_EVENT_TYPES.plain,
        eventVersion: '1.0',
        companyId: h.ids.companyA,
        actorId: h.ids.userU1,
        sourceObjectType: 'probe',
        sourceObjectId: id,
        jobId: null,
        payload: { n: 11, label: 'envelope' },
      });
      expect(new Date(event.occurredAt).toISOString()).toBe(event.occurredAt); // ISO 8601 UTC
      // The subscriber's context: its own company, a system actor named after the subscriber, causation = the event.
      expect(context.companyId).toBe(h.ids.companyA);
      expect(context.actor).toEqual({ kind: 'system', component: name });
      expect(context.causation).toEqual({ eventId });
      // The envelope has no causation fields (4.5).
      expect(Object.keys(event).sort()).toEqual(
        ['actorId', 'companyId', 'eventId', 'eventType', 'eventVersion', 'jobId', 'occurredAt', 'payload', 'sourceObjectId', 'sourceObjectType'],
      );
    }
    const row = await outboxRow(h, eventId);
    expect(row).toMatchObject({ status: 'delivered', locked_by: null, locked_at: null });
    expect(row!.delivered_at).toBeInstanceOf(Date);
    expect([...row!.delivered_subscribers].sort()).toEqual([ONE, TWO].sort());
    const log = await eventLogRows(h, eventId);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      event_type: PROBE_EVENT_TYPES.plain,
      event_version: '1.0',
      source_module: ALPHA,
      company_id: h.ids.companyA,
      actor_id: h.ids.userU1,
      source_object_type: 'probe',
      source_object_id: id,
      job_id: null,
      payload: { n: 11, label: 'envelope' },
    });
    // The log row matches the envelope (and the outbox row) on the time, the version and the source fields too.
    const envelope = callsFor(ONE, eventId)[0]!.event;
    expect((log[0]!.occurred_at as Date).toISOString()).toBe(envelope.occurredAt);
    expect(row!.occurred_at.toISOString()).toBe(envelope.occurredAt);
    expect(log[0]!.event_version).toBe(envelope.eventVersion);
    expect(log[0]!.source_object_type).toBe(envelope.sourceObjectType);
    expect(log[0]!.job_id).toBeNull();
    expect(envelope.jobId).toBeNull();
  });
});

describe('G0-12 a redelivered event is handled once by an idempotent subscriber (gate item 4)', () => {
  it('G0-12(a): after a full redelivery the subscriber was called twice but has one effect row; one event_log row; delivered', async () => {
    h.kit.on('one', writeEffect(ONE));
    const { eventId } = await commitEvent(h);
    await withWorker(h, {}, async (w) => {
      await runUntilIdle([w], h, [eventId]);
      // Not a requeue (which never clears delivered_subscribers): a duplicate delivery the platform cannot prevent.
      await h.ownerQuery(
        `UPDATE intelligence.event_outbox SET status = 'pending', delivered_subscribers = '{}', delivered_at = NULL, next_attempt_at = now() WHERE event_id = $1`,
        [eventId],
      );
      await runUntilIdle([w], h, [eventId]);
    });
    expect(callsFor(ONE, eventId)).toHaveLength(2);
    expect(await effectCount(ONE, eventId)).toBe(1);
    expect(await eventLogRows(h, eventId)).toHaveLength(1);
    expect((await outboxRow(h, eventId))?.status).toBe('delivered');
  });

  it('G0-12(b): B writes its effect then throws -> B rolled back, A kept; the retry skips A; both end with one effect row', async () => {
    let bCalls = 0;
    h.kit.on('one', writeEffect(ONE));
    h.kit.on('two', async (event, uow) => {
      bCalls += 1;
      await writeEffect(TWO)(event, uow);
      if (bCalls === 1) throw new Error('subscriber B fails on its first call');
    });
    const { eventId } = await commitEvent(h);
    await withWorker(h, {}, async (w) => {
      await w.worker.runOnce();
      expect(await effectCount(TWO, eventId), "B's effect row survived its rollback").toBe(0);
      expect(await effectCount(ONE, eventId), "A's effect row is missing").toBe(1);
      await waitUntilDue(h, eventId);
      await w.worker.runOnce();
    });
    expect(callsFor(ONE, eventId)).toHaveLength(1); // A was skipped on the retry
    expect(callsFor(TWO, eventId)).toHaveLength(2);
    expect(await effectCount(ONE, eventId)).toBe(1);
    expect(await effectCount(TWO, eventId)).toBe(1);
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'delivered', retry_count: 1 });
  });
});

describe('G0-13 claim exclusivity', () => {
  it('G0-13: 30 events, two workers running concurrently on separate pools -> every event delivered once, and BOTH workers claimed rows', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await commitEvent(h, { payload: { i } })).eventId);
    const claimedBy = new Map<string, string>(); // event ID -> the worker that held it (locked_by of the claimed row)
    const hooks = {
      afterSubscriber(row: { event_id: string; locked_by?: string | null }): void {
        if (row.locked_by) claimedBy.set(row.event_id, row.locked_by);
      },
    };
    const w1 = await h.createTestWorker({ instanceId: `gate-w1-${randomUUID().slice(0, 8)}`, hooks });
    const w2 = await h.createTestWorker({ instanceId: `gate-w2-${randomUUID().slice(0, 8)}`, hooks });
    // The first subscriber call waits (latch-like, bounded) until BOTH workers hold claimed rows, so the claims
    // genuinely overlap and the test cannot pass with one worker doing everything.
    let first = true;
    h.kit.on('one', async () => {
      if (!first) return;
      first = false;
      await pollUntil(
        async () => {
          const r = await h.ownerQuery<{ n: string }>(`SELECT count(DISTINCT locked_by) AS n FROM intelligence.event_outbox WHERE status = 'processing' AND locked_by = ANY($1)`, [[w1.instanceId, w2.instanceId]]);
          return Number(r.rows[0]!.n) === 2;
        },
        { label: 'both workers holding claimed rows' },
      );
    });
    const claimed = await runUntilIdle([w1, w2], h, ids);
    // No event was claimed twice: the claims across both workers add up to exactly the events.
    expect(claimed).toBe(30);
    // Both workers did claim: two distinct lock holders, each with rows, together covering every event.
    const holders = new Map<string, number>();
    for (const holder of claimedBy.values()) holders.set(holder, (holders.get(holder) ?? 0) + 1);
    expect([...holders.keys()].sort(), 'only one worker claimed rows').toEqual([w1.instanceId, w2.instanceId].sort());
    expect([...holders.values()].reduce((a, b) => a + b, 0)).toBe(30);
    for (const eventId of ids) {
      expect(callsFor(ONE, eventId), eventId).toHaveLength(1);
      expect(callsFor(TWO, eventId), eventId).toHaveLength(1);
    }
    const log = await h.ownerQuery(`SELECT 1 FROM intelligence.event_log WHERE event_id = ANY($1::uuid[])`, [ids]);
    expect(log.rowCount).toBe(30);
    const delivered = await h.ownerQuery(`SELECT 1 FROM intelligence.event_outbox WHERE event_id = ANY($1::uuid[]) AND status = 'delivered'`, [ids]);
    expect(delivered.rowCount).toBe(30);
  });
});

describe('G0-14 fencing after stale-lock recovery', () => {
  it('G0-14(a): W1 stalls at the latch, its lock goes stale, W2 recovers and delivers; W1 is fenced out and writes nothing', async () => {
    const latch = new Latch({ holdFirstOnly: true, label: 'G0-14(a)' });
    const suffix = randomUUID().slice(0, 8);
    // A long base backoff, so W2's recovering runOnce cannot also claim the row; "the backoff passes" is then
    // simulated with makeDue (the spec's 20 ms would let a slow statement make the first run claim as well).
    const w1 = await h.createTestWorker({ instanceId: `gate-w1-${suffix}`, settings: { baseBackoffMs: 5000 } });
    const w2 = await h.createTestWorker({ instanceId: `gate-w2-${suffix}`, settings: { baseBackoffMs: 5000 } });
    let call = 0;
    h.kit.on('one', async (event, uow) => {
      const caller = (call += 1) === 1 ? w1.instanceId : w2.instanceId;
      await latch.wait(); // the FIRST statement: before any write, so no row or key lock is held while waiting
      await uow.tx.execute(sql`INSERT INTO gate_test.probe_state (id, company_id, value) VALUES (${randomUUID()}, ${uow.context.companyId}, ${caller})`);
      await writeEffect(ONE)(event, uow);
    });
    const { eventId } = await commitEvent(h);

    const run1 = w1.worker.runOnce(); // not awaited
    await bounded(latch.reached, 10_000, 'W1 reaching the latch');
    await h.ownerQuery(`UPDATE intelligence.event_outbox SET locked_at = locked_at - interval '10 minutes' WHERE event_id = $1`, [eventId]);
    await bounded(w2.worker.runOnce(), 10_000, 'W2 recovering');
    // OQ-09: the stale lock counted as a failed attempt.
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'failed', retry_count: 1, locked_by: null });
    await makeDue(h, eventId);
    await bounded(w2.worker.runOnce(), 10_000, 'W2 delivering');
    latch.release();
    await bounded(run1, 10_000, 'W1 finishing');

    const tagged = await h.ownerQuery<{ value: string }>(`SELECT value FROM gate_test.probe_state WHERE value IN ($1, $2)`, [w1.instanceId, w2.instanceId]);
    expect(tagged.rows.map((r) => r.value), 'W1 left a row: its transaction was not rolled back').toEqual([w2.instanceId]);
    expect(await effectCount(ONE, eventId)).toBe(1);
    expect(await eventLogRows(h, eventId)).toHaveLength(1);
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'delivered', retry_count: 1, locked_by: null });
    // W1 learned it lost the claim (LockLostError) and recorded no failure, delivery or event_log row.
    // Primary: levels, event ID and counts. About this event there are exactly two WARN lines (W2's stale-lock
    // recovery and W1's lost claim), no ERROR line, and no failure line from W1 (a second counted attempt).
    const aboutEvent = h.logs.lines().filter((l) => l.eventId === eventId);
    expect(aboutEvent.filter((l) => l.level === 'WARN')).toHaveLength(2);
    expect(aboutEvent.filter((l) => l.level === 'ERROR')).toEqual([]);
    // Secondary: the wording.
    expect(aboutEvent.filter((l) => l.level === 'WARN').map((l) => l.message).sort()).toEqual(['Claim lost during delivery; stopping this event', 'Recovered a stale lock']);
    expect(callsFor(ONE, eventId)).toHaveLength(2); // W1 (held, then fenced) and W2
  });

  it('G0-14(a2): W1 resumes while W2 is still delivering (the row is processing, locked by W2): W1 is fenced out by locked_by alone', async () => {
    // The spec flow (a) resumes W1 after W2 has delivered, when the row's status alone fences W1. Section 9.12
    // says an UPDATE that omits locked_by must be caught by G0-14(a); that only holds if W1 resumes while the
    // row is still `processing`. So: W2's delivery is held on a second latch while W1 is released.
    const latch1 = new Latch({ holdFirstOnly: true, label: 'G0-14(a2) W1' });
    const latch2 = new Latch({ label: 'G0-14(a2) W2' });
    const suffix = randomUUID().slice(0, 8);
    const w1 = await h.createTestWorker({ instanceId: `gate-w1-${suffix}`, settings: { baseBackoffMs: 5000 } });
    const w2 = await h.createTestWorker({ instanceId: `gate-w2-${suffix}`, settings: { baseBackoffMs: 5000 } });
    let call = 0;
    h.kit.on('one', async (event, uow) => {
      const n = (call += 1);
      const caller = n === 1 ? w1.instanceId : w2.instanceId;
      await latch1.wait();
      if (n === 2) await latch2.wait(); // W2 stays inside its subscriber while W1 resumes
      await uow.tx.execute(sql`INSERT INTO gate_test.probe_state (id, company_id, value) VALUES (${randomUUID()}, ${uow.context.companyId}, ${caller})`);
      await writeEffect(ONE)(event, uow);
    });
    const { eventId } = await commitEvent(h);

    const run1 = w1.worker.runOnce();
    await bounded(latch1.reached, 10_000, 'W1 reaching the latch');
    await h.ownerQuery(`UPDATE intelligence.event_outbox SET locked_at = locked_at - interval '10 minutes' WHERE event_id = $1`, [eventId]);
    await bounded(w2.worker.runOnce(), 10_000, 'W2 recovering');
    await makeDue(h, eventId);
    const run2 = w2.worker.runOnce(); // claims the row; its subscriber waits on latch2
    await bounded(latch2.reached, 10_000, 'W2 reaching its latch');
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'processing', locked_by: w2.instanceId });
    latch1.release(); // W1 resumes now, while W2 holds the row
    await bounded(run1, 10_000, 'W1 finishing');
    latch2.release();
    await bounded(run2, 10_000, 'W2 finishing');

    const tagged = await h.ownerQuery<{ value: string }>(`SELECT value FROM gate_test.probe_state WHERE value IN ($1, $2)`, [w1.instanceId, w2.instanceId]);
    expect(tagged.rows.map((r) => r.value), 'W1 committed work for a row W2 holds').toEqual([w2.instanceId]);
    expect(await effectCount(ONE, eventId)).toBe(1);
    expect(await eventLogRows(h, eventId)).toHaveLength(1);
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'delivered', locked_by: null });
  });

  it('G0-14(b): a finish that lost its lock after every subscriber committed: nothing is called, the row is delivered, one event_log row', async () => {
    const { eventId } = await commitEvent(h);
    await h.ownerQuery(
      `UPDATE intelligence.event_outbox SET status = 'failed', locked_at = NULL, locked_by = NULL, next_attempt_at = now(), delivered_subscribers = $2::text[] WHERE event_id = $1`,
      [eventId, [ONE, TWO]],
    );
    await withWorker(h, {}, (w) => runUntilIdle([w], h, [eventId]));
    expect(h.kit.calls.filter((c) => c.event.eventId === eventId)).toEqual([]);
    expect((await outboxRow(h, eventId))?.status).toBe('delivered');
    expect(await eventLogRows(h, eventId)).toHaveLength(1);
  });

  it('G0-14(c): the finish is fenced by locked_by: with the lock taken just before the finish, no event_log row and the row stays processing', async () => {
    const { eventId } = await commitEvent(h);
    await withWorker(
      h,
      {
        hooks: {
          // Runs after every subscriber has committed, before the finish step.
          async beforeFinish(row) {
            if (row.event_id === eventId) await h.ownerQuery(`UPDATE intelligence.event_outbox SET locked_by = 'other' WHERE event_id = $1`, [eventId]);
          },
        },
      },
      async (w) => {
        await w.worker.runOnce();
      },
    );
    expect(await eventLogRows(h, eventId), 'a finish without the locked_by guard wrote an event_log row').toEqual([]);
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'processing', locked_by: 'other' });
    // Primary: one WARN line about this event and no ERROR line. Secondary: the wording.
    const aboutEvent = h.logs.lines().filter((l) => l.eventId === eventId);
    expect(aboutEvent.filter((l) => l.level === 'WARN')).toHaveLength(1);
    expect(aboutEvent.filter((l) => l.level === 'ERROR')).toEqual([]);
    expect(aboutEvent.find((l) => l.level === 'WARN')!.message).toMatch(/Claim lost before the event was finished/);
  });

  it("G0-14(d): the lock heartbeat covers the whole batch: a second row's locked_at is refreshed after the first row's subscriber commits", async () => {
    const first = await commitEvent(h);
    const second = await commitEvent(h);
    const latch = new Latch({ label: 'G0-14(d) B' });
    let clockAfterA: string | undefined;
    h.kit.on('two', async (event) => {
      if (event.eventId === first.eventId) await latch.wait(); // B waits, still inside the first row
    });
    await withWorker(
      h,
      {
        settings: { batchSize: 2 },
        hooks: {
          async afterSubscriber(row, entry) {
            if (row.event_id === first.eventId && entry.subscriber.name === ONE) clockAfterA = await dbClock(h);
          },
        },
      },
      async (w) => {
        const run = w.worker.runOnce();
        await bounded(latch.reached, 10_000, 'B reaching the latch');
        expect(clockAfterA, 'the afterSubscriber hook did not run for A').toBeDefined();
        const r = await h.ownerQuery<{ refreshed: boolean }>(
          `SELECT locked_at >= $2::timestamptz AS refreshed FROM intelligence.event_outbox WHERE event_id = $1 AND status = 'processing'`,
          [second.eventId, clockAfterA],
        );
        expect(r.rows, 'the second row is not held by the worker').toHaveLength(1);
        expect(r.rows[0]!.refreshed, "the second row's locked_at was not refreshed after A committed").toBe(true);
        latch.release();
        await bounded(run, 10_000, 'the batch finishing');
      },
    );
    expect((await outboxRow(h, first.eventId))?.status).toBe('delivered');
    expect((await outboxRow(h, second.eventId))?.status).toBe('delivered');
  });
});

describe('G0-15 and G0-16 retry, backoff and dead letter', () => {
  it('G0-15: a subscriber that always throws -> failed with 20, 40, 80, 160 ms backoff, then dead_lettered; one ERROR line; no marker in any log', async () => {
    const marker = 'PAYLOAD-MARKER-15';
    h.kit.on('one', () => {
      throw new Error('boom');
    });
    const { eventId } = await commitEvent(h, { payload: { secret: marker } });
    await withWorker(h, { settings: { maxAttempts: 5, baseBackoffMs: 20 } }, async (w) => {
      for (let n = 1; n <= 5; n++) {
        await waitUntilDue(h, eventId);
        const before = await dbClock(h);
        await w.worker.runOnce();
        const after = await dbClock(h);
        const row = (await outboxRow(h, eventId))!;
        expect(row.retry_count, `after failure ${n}`).toBe(n);
        if (n < 5) {
          expect(row.status).toBe('failed');
          const d = 20 * 2 ** (n - 1);
          const within = await h.ownerQuery<{ ok: boolean }>(
            `SELECT next_attempt_at >= $2::timestamptz + make_interval(secs => $4::double precision / 1000.0)
                AND next_attempt_at <= $3::timestamptz + make_interval(secs => $4::double precision / 1000.0) AS ok
               FROM intelligence.event_outbox WHERE event_id = $1`,
            [eventId, before, after, d],
          );
          expect(within.rows[0]!.ok, `after failure ${n}: next_attempt_at is not within the database-clock bounds + ${d} ms`).toBe(true);
        } else {
          expect(row.status).toBe('dead_lettered');
          expect(row.dead_lettered_at).toBeInstanceOf(Date);
        }
      }
      // Never claimed again.
      await w.worker.runOnce();
      await w.worker.runOnce();
    });
    const final = (await outboxRow(h, eventId))!;
    expect(final).toMatchObject({ status: 'dead_lettered', retry_count: 5 });
    expect(callsFor(ONE, eventId)).toHaveLength(5);
    expect(await eventLogRows(h, eventId)).toEqual([]);
    expect(final.last_error).toContain(ONE);
    expect(final.last_error).not.toContain(marker);
    // Primary: exactly one ERROR line about the event, with its fields. Secondary: the wording.
    const deadLetters = h.logs.atLevel('ERROR').filter((l) => l.eventId === eventId);
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]).toMatchObject({ eventId, eventType: 'GateProbeRecorded', companyId: h.ids.companyA, attempt: 5 });
    expect(deadLetters[0]!.message).toBe('Event dead-lettered');
    expect(h.logs.leaks([marker]), 'the payload marker was logged').toEqual([]);
  });

  it('G0-16: after failure 1 with a 10 s base backoff, an immediate runOnce does not claim the row or call the subscriber', async () => {
    h.kit.on('one', () => {
      throw new Error('boom');
    });
    const { eventId } = await commitEvent(h);
    await withWorker(h, { settings: { baseBackoffMs: 10_000 } }, async (w) => {
      await w.worker.runOnce();
      expect(callsFor(ONE, eventId)).toHaveLength(1);
      const again = await w.worker.runOnce();
      expect(again.claimed).toBe(0);
    });
    expect(callsFor(ONE, eventId)).toHaveLength(1);
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'failed', retry_count: 1 });
    const wait = await h.ownerQuery<{ future: boolean }>(`SELECT next_attempt_at > now() + interval '5 seconds' AS future FROM intelligence.event_outbox WHERE event_id = $1`, [eventId]);
    expect(wait.rows[0]!.future).toBe(true);
  });
});

describe('G0-17 every event is handled in its own tenant context', () => {
  it("G0-17: events for companies A and B -> each subscriber's context, probe row and audit entry carry that event's company, as a system actor", async () => {
    h.kit.on('one', async (event, uow) => {
      await uow.tx.execute(sql`INSERT INTO gate_test.probe_state (id, company_id, value) VALUES (${randomUUID()}, ${uow.context.companyId}, ${event.eventId})`);
      await uow.audit.append({ entryType: PROBE_AUDIT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: event.eventId });
    });
    const a = await commitEvent(h);
    const b = await commitEvent(h, { context: h.userContext({ companyId: h.ids.companyB }) });
    await withWorker(h, {}, (w) => runUntilIdle([w], h, [a.eventId, b.eventId]));
    for (const [event, company] of [[a, h.ids.companyA], [b, h.ids.companyB]] as const) {
      const calls = callsFor(ONE, event.eventId);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.context.companyId).toBe(company);
      expect(calls[0]!.event.companyId).toBe(company);
      const probe = await h.ownerQuery(`SELECT company_id FROM gate_test.probe_state WHERE value = $1`, [event.eventId]);
      expect(probe.rows).toEqual([{ company_id: company }]);
      const audit = await h.ownerQuery(`SELECT company_id, actor_role, actor_id FROM audit.audit_entries WHERE source_object_id = $1`, [event.eventId]);
      expect(audit.rows).toEqual([{ company_id: company, actor_role: 'system', actor_id: null }]);
    }
  });
});

describe('G0-44 stale-lock recovery counts as an attempt; delivered subscribers are never forgotten', () => {
  const crash = (eventId: string, delivered: string[]) =>
    h.ownerQuery(
      `UPDATE intelligence.event_outbox
          SET status = 'processing', locked_by = 'ghost', locked_at = now() - interval '10 minutes', delivered_subscribers = $2::text[]
        WHERE event_id = $1`,
      [eventId, delivered],
    );

  it('G0-44: a crash after A committed -> failed, retry_count 1, delivered {A}, last_error names the stale lock; the next delivery calls only B', async () => {
    const { eventId } = await commitEvent(h);
    await crash(eventId, [ONE]);
    await withWorker(h, { settings: { baseBackoffMs: 5000 } }, async (w) => {
      await w.worker.runOnce(); // recovers (and claims nothing: the 5 s backoff has not passed)
      const recovered = (await outboxRow(h, eventId))!;
      expect(recovered).toMatchObject({ status: 'failed', retry_count: 1, delivered_subscribers: [ONE], locked_by: null });
      expect(recovered.last_error).toMatch(/stale lock/);
      expect(recovered.last_error).toContain('ghost');
      await makeDue(h, eventId);
      await w.worker.runOnce();
    });
    expect(callsFor(ONE, eventId)).toEqual([]);
    expect(callsFor(TWO, eventId)).toHaveLength(1);
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'delivered', retry_count: 1 });
  });

  it('G0-44(repeated): five stale-lock recoveries -> dead_lettered with retry_count 5, one ERROR line, never claimed again', async () => {
    const { eventId } = await commitEvent(h);
    await withWorker(h, { settings: { maxAttempts: 5, baseBackoffMs: 5000 } }, async (w) => {
      for (let n = 1; n <= 5; n++) {
        await crash(eventId, []);
        await w.worker.runOnce();
        const row = (await outboxRow(h, eventId))!;
        expect(row.retry_count, `after recovery ${n}`).toBe(n);
        expect(row.status).toBe(n < 5 ? 'failed' : 'dead_lettered');
      }
      await w.worker.runOnce();
      await w.worker.runOnce();
    });
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'dead_lettered', retry_count: 5 });
    expect(h.kit.calls.filter((c) => c.event.eventId === eventId)).toEqual([]);
    // Primary: exactly one ERROR line about the event, at the fifth attempt. Secondary: the wording.
    const errors = h.logs.atLevel('ERROR').filter((l) => l.eventId === eventId);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ eventId, eventType: 'GateProbeRecorded', companyId: h.ids.companyA, attempt: 5 });
    expect(errors[0]!.message).toBe('Event dead-lettered after a stale lock');
  });
});
