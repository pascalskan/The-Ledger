/**
 * G0-18 and G0-19 - causation is recorded, and cannot be forged or read by module code.
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.6, 4.1 (R2-01, R2-02), 8.2.
 */
import { inspect } from 'node:util';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AuditWriteFailedError,
  ForgedContextError,
  OutboxWriteFailedError,
} from '../../../platform/errors/platform-errors.ts';
import { createExecutionContext, createSystemContext, toCompanyId } from '../../../platform/testing/index.ts';
import { ZodError } from 'zod';
import { createHarness, recordStatements, type Harness } from '../../support/harness.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { commitEvent, drainOutbox, eventLogRows, outboxRow, runUntilIdle, withWorker } from '../../support/outbox-helpers.ts';
import { PROBE_AUDIT_TYPES, PROBE_EVENT_TYPES, PROBE_MODULES } from '../../support/probe-modules.ts';
import { insertProbeState, rowCounts, validAudit, validEvent } from '../../support/unit-helpers.ts';

let h: Harness;
const ALPHA = PROBE_MODULES.alpha;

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

const auditBySource = async (sourceId: string) =>
  (
    await h.ownerQuery(
      `SELECT actor_id, actor_role, causation_event_id, causation_actor_id FROM audit.audit_entries WHERE source_object_id = $1`,
      [sourceId],
    )
  ).rows;

describe('G0-18 traceability: causation is carried through a chain of events', () => {
  it('G0-18: U1 commits E1 through a probe route; S1 audits and records E2; S2 handles E2 and audits', async () => {
    let e2 = '';
    h.kit.on('one', async (event, uow) => {
      if (event.payload.step !== 1) return;
      await uow.audit.append({ entryType: PROBE_AUDIT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: event.eventId });
      e2 = await uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: event.eventId, payload: { step: 2 } });
    });
    h.kit.on('two', async (event, uow) => {
      if (event.payload.step !== 2) return;
      await uow.audit.append({ entryType: PROBE_AUDIT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: event.eventId });
    });

    const id = randomUUID();
    const token = platformToken({ userId: h.ids.userU1, companyId: h.ids.companyA, role: 'pm', email: syntheticEmail('g018') });
    const res = await request(h.api.app).post('/api/v1/__alpha/commit').set('Authorization', `Bearer ${token}`).send({ id });
    expect(res.status).toBe(200);
    const e1: string = res.body.eventId;

    await withWorker(h, {}, async (w) => {
      await runUntilIdle([w], h, [e1]);
      expect(e2, 'S1 did not record E2').not.toBe('');
      await runUntilIdle([w], h, [e1, e2]);
    });

    // U1's own audit row, written by the route: no causation.
    expect(await auditBySource(id)).toEqual([{ actor_id: h.ids.userU1, actor_role: 'pm', causation_event_id: null, causation_actor_id: null }]);
    // S1's audit row: caused by E1, whose human is U1.
    expect(await auditBySource(e1)).toEqual([{ actor_id: null, actor_role: 'system', causation_event_id: e1, causation_actor_id: h.ids.userU1 }]);
    // E2 (written by S1, a system actor): no actor, caused by E1, human U1 - in the outbox and in the event log.
    const outbox = (await outboxRow(h, e2))!;
    expect(outbox).toMatchObject({ actor_id: null, causation_event_id: e1, causation_actor_id: h.ids.userU1, status: 'delivered' });
    const log = await eventLogRows(h, e2);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ actor_id: null, causation_event_id: e1, causation_actor_id: h.ids.userU1 });
    // S2's audit row: caused by E2, and the human is still U1 (carried through the chain).
    expect(await auditBySource(e2)).toEqual([{ actor_id: null, actor_role: 'system', causation_event_id: e2, causation_actor_id: h.ids.userU1 }]);
    // E1 itself was written by U1.
    expect(await outboxRow(h, e1)).toMatchObject({ actor_id: h.ids.userU1, causation_event_id: null, causation_actor_id: null });
  });
});

describe('G0-19 causation cannot be forged or read by module code (R2-01, R2-02)', () => {
  const FORBIDDEN_KEYS: Array<[string, unknown]> = [
    ['causationEventId', randomUUID()],
    ['causationActorId', randomUUID()],
    ['companyId', randomUUID()],
    ['actorId', randomUUID()],
    ['actorRole', 'ceo'],
    ['occurredAt', '2020-01-01T00:00:00.000Z'],
  ];

  for (const [key, value] of FORBIDDEN_KEYS) {
    it(`G0-19(a): append with the extra key ${key} is rejected by the strict schema; nothing is written`, async () => {
      const id = randomUUID();
      const error = await h
        .run(ALPHA, h.userContext(), async (uow) => {
          await insertProbeState(uow, id);
          await uow.audit.append({ ...validAudit(id), [key]: value } as never);
        })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AuditWriteFailedError);
      expect((error as Error).cause).toBeInstanceOf(ZodError);
      expect(await rowCounts(h, id)).toEqual({ probeState: 0, outbox: 0, audit: 0 });
    });

    it(`G0-19(a): record with the extra key ${key} is rejected by the strict schema; nothing is written`, async () => {
      const id = randomUUID();
      const error = await h
        .run(ALPHA, h.userContext(), async (uow) => {
          await insertProbeState(uow, id);
          await uow.events.record({ ...validEvent(id), [key]: value } as never);
        })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(OutboxWriteFailedError);
      expect((error as Error).cause).toBeInstanceOf(ZodError);
      expect(await rowCounts(h, id)).toEqual({ probeState: 0, outbox: 0, audit: 0 });
    });
  }

  it('G0-19(payload): an event payload over 64 KB is refused (4.5), with the exact boundary and a control just under the cap', async () => {
    // {"blob":"<N x>"} serialises to N + 11 bytes; the cap is 64 KB = 65 536 bytes.
    const payload = (bytes: number) => ({ blob: 'x'.repeat(bytes - 11) });
    const attempt = (bytes: number, id: string) =>
      h.run(ALPHA, h.userContext(), async (uow) => {
        await insertProbeState(uow, id);
        await uow.events.record({ ...validEvent(id), payload: payload(bytes) });
      });
    for (const bytes of [65_537, 80_000]) {
      const id = randomUUID();
      const error = await attempt(bytes, id).catch((e: unknown) => e);
      expect(error, `${bytes} bytes`).toBeInstanceOf(OutboxWriteFailedError);
      expect((error as Error).cause).toBeInstanceOf(ZodError);
      expect(await rowCounts(h, id)).toEqual({ probeState: 0, outbox: 0, audit: 0 });
    }
    for (const bytes of [65_536, 1_000]) {
      const id = randomUUID();
      await attempt(bytes, id);
      expect((await rowCounts(h, id)).outbox, `${bytes} bytes`).toBe(1);
    }
  });

  it("G0-19(b): caller metadata keys requestId and runId lose to the context's values; with none in the context they are dropped", async () => {
    const withIds = createExecutionContext({
      companyId: toCompanyId(h.ids.companyA),
      actor: { kind: 'user', userId: h.ids.userU1, role: 'pm' },
      requestId: 'req-gate-b',
      runId: 'run-gate-b',
    });
    const forged = { requestId: 'forged-request', runId: 'forged-run', kept: 'yes' };
    const a = randomUUID();
    await h.run(ALPHA, withIds, (uow) => uow.audit.append({ ...validAudit(a), metadata: forged }));
    const b = randomUUID();
    await h.run(ALPHA, h.userContext(), (uow) => uow.audit.append({ ...validAudit(b), metadata: forged }));
    const meta = async (id: string) => (await h.ownerQuery<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit.audit_entries WHERE source_object_id = $1`, [id])).rows[0]!.metadata;
    expect(await meta(a)).toEqual({ requestId: 'req-gate-b', runId: 'run-gate-b', kept: 'yes' });
    expect(await meta(b)).toEqual({ kept: 'yes' });
  });

  it('G0-19(c): runInTransaction with an object-literal context that includes causation is refused as not a platform context', async () => {
    const recorded = recordStatements(h.pools.app);
    const built = await h.buildApp({ db: recorded.pool });
    const literal = {
      companyId: h.ids.companyA,
      actor: { kind: 'system', component: 'script' },
      causation: { eventId: randomUUID() },
    };
    await expect(built.registries!.runner.run(ALPHA, literal, async () => undefined)).rejects.toBeInstanceOf(ForgedContextError);
    expect(recorded.statements).toEqual([]);
    expect(recorded.acquisitions(), 'a pool client was acquired for a forged context').toBe(0);
  });

  it('G0-19(d): createSystemContext(A, "script") then a write -> the rows carry causation NULL, a system actor and no actor ID', async () => {
    const id = randomUUID();
    await h.run(ALPHA, createSystemContext(h.ids.companyA, 'script'), async (uow) => {
      await uow.audit.append(validAudit(id));
      await uow.events.record(validEvent(id));
    });
    expect(await auditBySource(id)).toEqual([{ actor_id: null, actor_role: 'system', causation_event_id: null, causation_actor_id: null }]);
    const outbox = await h.ownerQuery(`SELECT actor_id, causation_event_id, causation_actor_id FROM intelligence.event_outbox WHERE source_object_id = $1`, [id]);
    expect(outbox.rows).toEqual([{ actor_id: null, causation_event_id: null, causation_actor_id: null }]);
  });

  describe('G0-19(e): raw SQL as ledger_app is held to the same rules by the database (23514)', () => {
    const auditInsert = `INSERT INTO audit.audit_entries (company_id, entry_type, actor_id, actor_role, source_object_type, source_object_id, causation_event_id, causation_actor_id)
                         VALUES ($1, 'gate_test_probe', $2, $3, 'probe', $4, $5, $6)`;
    const outboxInsert = `INSERT INTO intelligence.event_outbox (event_id, event_type, event_version, source_module, company_id, actor_id, source_object_type, source_object_id, payload, causation_event_id, causation_actor_id)
                          VALUES ($1, 'GateProbeRecorded', '1.0', 'gate_alpha', $2, $3, 'probe', $4, '{}'::jsonb, $5, $6)`;
    const asApp = (text: string, values: unknown[]) => h.pools.app.withClient((c) => c.query(text, values));
    const codeOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
      try {
        await promise;
      } catch (e) {
        return (e as { code?: string }).code;
      }
      return undefined;
    };

    it('an audit row with causation_event_id set and actor_role ceo is refused', async () => {
      expect(await codeOf(asApp(auditInsert, [h.ids.companyA, h.ids.userU1, 'ceo', randomUUID(), randomUUID(), null]))).toBe('23514');
    });
    it('an audit row with causation_actor_id but no causation_event_id is refused', async () => {
      expect(await codeOf(asApp(auditInsert, [h.ids.companyA, null, 'system', randomUUID(), null, h.ids.userU1]))).toBe('23514');
    });
    it('an outbox row with causation_event_id and a non-null actor_id is refused', async () => {
      expect(await codeOf(asApp(outboxInsert, [randomUUID(), h.ids.companyA, h.ids.userU1, randomUUID(), randomUUID(), null]))).toBe('23514');
    });
    it('control: a system audit row and a system outbox row with causation are accepted', async () => {
      const id = randomUUID();
      await asApp(auditInsert, [h.ids.companyA, null, 'system', id, randomUUID(), h.ids.userU1]);
      await asApp(outboxInsert, [randomUUID(), h.ids.companyA, null, id, randomUUID(), h.ids.userU1]);
      expect((await rowCounts(h, id))).toEqual({ probeState: 0, outbox: 1, audit: 1 });
    });
  });

  it('G0-19(f)(g): inside a subscriber, altered copies of its context are refused before any SQL, and causation exposes only eventId', async () => {
    const recorded = recordStatements(h.pools.app);
    const built = await h.buildApp({ db: recorded.pool });
    const runner = built.registries!.runner;
    const refusals: Array<{ label: string; error: unknown }> = [];
    const seen: Record<string, unknown> = {};
    h.kit.on('one', async (_event, uow) => {
      const c = uow.context;
      const copies: Array<[string, unknown]> = [
        ['spread with causation null', { ...c, causation: null }],
        ['spread with a user actor', { ...c, actor: { kind: 'user', userId: h.ids.userU1, role: 'ceo' } }],
        ['Object.assign copy', Object.assign({}, c)],
        ['Object.assign with causation null', Object.assign({}, c, { causation: null })],
        ['Object.assign with a user actor', Object.assign({}, c, { actor: { kind: 'user', userId: h.ids.userU1, role: 'ceo' } })],
      ];
      for (const [label, copy] of copies) {
        const error = await runner.run(ALPHA, copy, async () => undefined).catch((e: unknown) => e);
        refusals.push({ label, error });
      }
      // (g) everything module code can learn about causation.
      const causation = c.causation as object;
      seen.keys = Object.keys(causation);
      seen.ownKeys = Reflect.ownKeys(causation).map(String);
      seen.json = JSON.stringify(causation);
      seen.contextJson = JSON.stringify(c);
      seen.contextOwnKeys = Reflect.ownKeys(c).map(String);
      seen.inspected = inspect(c, { showHidden: true, depth: 6 });
      seen.symbols = Object.getOwnPropertySymbols(c).length;
    });
    const { eventId } = await commitEvent(h);
    await withWorker(h, {}, (w) => runUntilIdle([w], h, [eventId]));

    expect(refusals.map((r) => r.label)).toHaveLength(5);
    for (const r of refusals) expect(r.error, r.label).toBeInstanceOf(ForgedContextError);
    expect(recorded.statements, 'a forged context reached the database').toEqual([]);
    expect(recorded.acquisitions(), 'a forged context acquired a pool client').toBe(0);

    expect(seen.keys).toEqual(['eventId']);
    expect(seen.ownKeys).toEqual(['eventId']);
    expect(seen.json).toBe(JSON.stringify({ eventId }));
    expect(seen.symbols).toBe(0);
    for (const [name, output] of Object.entries(seen)) {
      expect(String(JSON.stringify(output)).includes(h.ids.userU1), `U1's ID appears in ${name}`).toBe(false);
    }
  });

  // The port half of G0-19(f) (altered copies passed to a probe port) is in g0-47-49-50-ports-and-catalogues.test.ts.
});
