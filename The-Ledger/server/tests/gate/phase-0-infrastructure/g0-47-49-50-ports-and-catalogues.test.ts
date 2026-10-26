/**
 * G0-47 (human-only ports at run time), G0-49 (tenant stamping and app.company_id), G0-50 (event catalogue, type
 * ownership and job attribution), and the port half of G0-19(f).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.11, 4.1, 4.2, 4.4, 4.9, 9.6 (G0-19), 9.12.
 *
 * Probe modules: Alpha owns GateProbeRecorded and gate_test_probe; Beta owns GateJobProbeRecorded and
 * gate_test_job_probe (both jobRequired) and implements two ports Alpha defines: a human-only one (ceo, pm) and a
 * plain one. Both implementations write a probe_state row and an audit entry of Beta's type through the caller's unit.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AuditEntryTypeError,
  AuditWriteFailedError,
  EventTypeError,
  ForgedContextError,
  HumanActorRequiredError,
  OutboxWriteFailedError,
  TenantMismatchError,
} from '../../../platform/errors/platform-errors.ts';
import {
  createExecutionContext,
  createRuntimePool,
  createSystemContext,
  createUnitOfWorkRunner,
  tenantValues,
  testDatabase,
  toCompanyId,
  type ExecutionContext,
  type UnitOfWork,
} from '../../../platform/testing/index.ts';
import { ZodError } from 'zod';
import { probeState } from '../../support/gate-tables.ts';
import { createHarness, recordStatements, type Harness } from '../../support/harness.ts';
import { commitEvent, drainOutbox, eventLogRows, outboxRow, runUntilIdle, withWorker } from '../../support/outbox-helpers.ts';
import { PROBE_AUDIT_TYPES, PROBE_EVENT_TYPES, PROBE_MODULES, PROBE_SUBSCRIBERS } from '../../support/probe-modules.ts';
import { insertProbeState, rowCounts } from '../../support/unit-helpers.ts';

let h: Harness;
const ALPHA = PROBE_MODULES.alpha;
const BETA = PROBE_MODULES.beta;
const NOTHING = { probeState: 0, outbox: 0, audit: 0 };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  h.kit.reset();
  await drainOutbox(h);
});

/** The error a promise rejects with (fails if it resolves). */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the promise to reject, but it resolved');
}

const humanPort = () => {
  const port = h.kit.ports.human;
  if (!port) throw new Error('gate: the API-wired human-only port was not captured');
  return port;
};
const plainPort = () => {
  const port = h.kit.ports.plain;
  if (!port) throw new Error('gate: the API-wired plain port was not captured');
  return port;
};

describe('G0-47 a humanOnly port refuses a system or subscriber unit, a portal user or the wrong role, before it runs', () => {
  const callHuman = (uow: UnitOfWork, id: string) => humanPort().write(uow, { id, jobId: h.ids.jobJ });

  it('G0-47(a): a createSystemContext unit -> HumanActorRequiredError; no probe row, no audit row', async () => {
    const id = randomUUID();
    const error = await rejection(h.run(ALPHA, createSystemContext(h.ids.companyA, 'script'), (uow) => callHuman(uow, id)));
    expect(error).toBeInstanceOf(HumanActorRequiredError);
    expect(await rowCounts(h, id)).toEqual(NOTHING);
  });

  it("G0-47(b): a subscriber unit holding the API-wired implementation in its closure -> HumanActorRequiredError before it runs", async () => {
    const id = randomUUID();
    let caught: unknown;
    h.kit.on('one', async (_event, uow) => {
      try {
        await callHuman(uow, id);
      } catch (error) {
        caught = error;
      }
    });
    const { eventId } = await commitEvent(h);
    await withWorker(h, {}, async (w) => {
      await w.worker.runOnce();
    });
    expect(h.kit.callsOf(PROBE_SUBSCRIBERS.one).filter((c) => c.event.eventId === eventId)).toHaveLength(1);
    expect(caught).toBeInstanceOf(HumanActorRequiredError);
    expect(await rowCounts(h, id)).toEqual(NOTHING);
    // Swallowed inside the subscriber, the refusal still poisoned its unit: the delivery failed, nothing was committed.
    expect((await outboxRow(h, eventId))?.status).toBe('failed');
  });

  it('G0-47(c): a portal-user request -> HumanActorRequiredError; no rows', async () => {
    const id = randomUUID();
    const portal = createExecutionContext({
      companyId: toCompanyId(h.ids.companyA),
      actor: { kind: 'portal_user', portalAccountId: h.ids.portalAccount, clientId: h.ids.clientId, role: 'client' },
    });
    expect(await rejection(h.run(ALPHA, portal, (uow) => callHuman(uow, id)))).toBeInstanceOf(HumanActorRequiredError);
    expect(await rowCounts(h, id)).toEqual(NOTHING);
  });

  it('G0-47(d): a platform user with role worker -> HumanActorRequiredError; no rows', async () => {
    const id = randomUUID();
    expect(await rejection(h.run(ALPHA, h.userContext({ role: 'worker' }), (uow) => callHuman(uow, id)))).toBeInstanceOf(HumanActorRequiredError);
    expect(await rowCounts(h, id)).toEqual(NOTHING);
  });

  it("G0-47(e): the caller writes its own row, catches the refusal and returns normally -> the unit is poisoned and rolls back, the caller's row included", async () => {
    const id = randomUUID();
    const own = randomUUID();
    const error = await rejection(
      h.run(ALPHA, createSystemContext(h.ids.companyA, 'script'), async (uow) => {
        await insertProbeState(uow, own);
        try {
          await callHuman(uow, id);
        } catch {
          // swallowed
        }
        return 'returned normally';
      }),
    );
    expect(error).toBeInstanceOf(HumanActorRequiredError);
    expect(await rowCounts(h, id)).toEqual(NOTHING);
    expect(await rowCounts(h, own), "the caller's own row survived").toEqual(NOTHING);
  });

  for (const role of ['ceo', 'pm'] as const) {
    it(`G0-47(f): a ${role} user request succeeds; the audit row has the user as actor, their role and causation NULL, accepted against Beta's catalogue`, async () => {
      const id = randomUUID();
      await h.run(ALPHA, h.userContext({ role }), (uow) => callHuman(uow, id));
      const audit = await h.ownerQuery(
        `SELECT entry_type, actor_id, actor_role, causation_event_id, causation_actor_id, job_id FROM audit.audit_entries WHERE source_object_id = $1`,
        [id],
      );
      expect(audit.rows).toEqual([
        { entry_type: PROBE_AUDIT_TYPES.job, actor_id: h.ids.userU1, actor_role: role, causation_event_id: null, causation_actor_id: null, job_id: h.ids.jobJ },
      ]);
      expect((await rowCounts(h, id)).probeState).toBe(1);
    });
  }

  it("G0-47(control): the wrapper adopts the unit - Beta's type is refused when Alpha writes it directly, accepted through the port", async () => {
    const direct = await rejection(
      h.run(ALPHA, h.userContext(), (uow) => uow.audit.append({ entryType: PROBE_AUDIT_TYPES.job, sourceObjectType: 'probe', sourceObjectId: randomUUID(), jobId: h.ids.jobJ })),
    );
    expect(direct).toBeInstanceOf(AuditEntryTypeError);
    // The plain (not humanOnly) port accepts a system unit and adopts it for Beta.
    const id = randomUUID();
    await h.run(ALPHA, createSystemContext(h.ids.companyA, 'script'), (uow) => plainPort().write(uow, { id, jobId: h.ids.jobJ }));
    expect((await rowCounts(h, id)).audit).toBe(1);
  });
});

describe('G0-19(f) (port half) altered copies of a subscriber context are refused by a port before any SQL', () => {
  it("passing a context-altered copy of the unit to a probe port: the plain port gives ForgedContextError, the human-only port refuses too; nothing is written", async () => {
    const id = randomUUID();
    const results: Array<{ label: string; plain: unknown; human: unknown }> = [];
    h.kit.on('one', async (_event, uow) => {
      const c = uow.context;
      const forged: Array<[string, unknown]> = [
        ['spread with causation null', { ...c, causation: null }],
        ['spread with a user actor', { ...c, actor: { kind: 'user', userId: h.ids.userU1, role: 'ceo' } }],
        ['Object.assign copy', Object.assign({}, c)],
        ['Object.assign with causation null', Object.assign({}, c, { causation: null })],
        ['Object.assign with a user actor', Object.assign({}, c, { actor: { kind: 'user', userId: h.ids.userU1, role: 'ceo' } })],
      ];
      for (const [label, context] of forged) {
        const view = { ...uow, context } as unknown as UnitOfWork; // a copy of the unit carrying the altered context
        const plain = await plainPort().write(view, { id, jobId: h.ids.jobJ }).then(() => undefined, (e: unknown) => e);
        const human = await humanPort().write(view, { id, jobId: h.ids.jobJ }).then(() => undefined, (e: unknown) => e);
        results.push({ label, plain, human });
      }
    });
    const { eventId } = await commitEvent(h);
    await withWorker(h, {}, async (w) => {
      await w.worker.runOnce();
    });
    expect(results).toHaveLength(5);
    for (const r of results) {
      expect(r.plain, `${r.label}: plain port`).toBeInstanceOf(ForgedContextError);
      // The human-only wrapper checks the unit before the context and says so; either way nothing runs.
      expect(r.human, `${r.label}: human-only port`).toBeInstanceOf(HumanActorRequiredError);
    }
    expect(await rowCounts(h, id)).toEqual(NOTHING);
    expect(h.kit.callsOf(PROBE_SUBSCRIBERS.one).filter((c) => c.event.eventId === eventId)).toHaveLength(1);
  });
});

describe('G0-49 tenant stamping and the database tenant setting (R2-08)', () => {
  const ctxA = (): ExecutionContext => h.userContext({ companyId: h.ids.companyA });
  const settingSql = sql`SELECT current_setting('app.company_id', true) AS v, pg_backend_pid() AS pid`;

  it("G0-49(a): tenantValues(probeTable, ctxA, { companyId: B, ... }) -> TenantMismatchError with no SQL issued", async () => {
    const recorded = recordStatements(h.pools.app);
    await h.buildApp({ db: recorded.pool });
    expect(() => tenantValues(probeState, ctxA(), { id: randomUUID(), value: 'x', companyId: h.ids.companyB })).toThrow(TenantMismatchError);
    expect(recorded.statements).toEqual([]);
    // Control: the same row without a company, or with the context's own, is accepted.
    expect(() => tenantValues(probeState, ctxA(), { id: randomUUID(), value: 'x', companyId: h.ids.companyA })).not.toThrow();
  });

  it('G0-49(b): tenantValues(probeTable, ctxA, { ... }) -> the row carries company A, also when stored', async () => {
    const id = randomUUID();
    const values = tenantValues(probeState, ctxA(), { id, value: 'stamped' });
    expect(values.companyId).toBe(h.ids.companyA);
    await h.run(ALPHA, ctxA(), (uow) => uow.tx.insert(probeState).values(values));
    const stored = await h.ownerQuery(`SELECT company_id FROM gate_test.probe_state WHERE id = $1`, [id]);
    expect(stored.rows).toEqual([{ company_id: h.ids.companyA }]);
  });

  it("G0-49(c): inside runInTransaction(ctxA), current_setting('app.company_id') is company A's ID", async () => {
    const result = await h.run(ALPHA, ctxA(), (uow) => uow.tx.execute(settingSql));
    expect(result.rows[0]).toMatchObject({ v: h.ids.companyA });
    const other = await h.run(ALPHA, h.userContext({ companyId: h.ids.companyB }), (uow) => uow.tx.execute(settingSql));
    expect(other.rows[0]).toMatchObject({ v: h.ids.companyB }); // and company B's in B's unit
  });

  it('G0-49(d): on a pool of size 1, after the unit commits, a new plain transaction on the same connection sees the setting empty or NULL (it was transaction-local)', async () => {
    const pool = createRuntimePool({ settings: testDatabase().app, logger: h.logger, expectedRole: 'ledger_app', max: 1 });
    try {
      const runner = createUnitOfWorkRunner({ pool });
      const inside = await runner.run(ALPHA, ctxA(), (uow) => uow.tx.execute(settingSql));
      expect(inside.rows[0]).toMatchObject({ v: h.ids.companyA });
      const after = await pool.withClient(async (client) => {
        await client.query('BEGIN');
        try {
          return (await client.query<{ v: string | null; pid: number }>(`SELECT current_setting('app.company_id', true) AS v, pg_backend_pid() AS pid`)).rows[0]!;
        } finally {
          await client.query('ROLLBACK');
        }
      });
      expect(after.pid, 'a different connection: the check would be vacuous').toBe((inside.rows[0] as { pid: number }).pid);
      expect(after.v === null || after.v === '', `the tenant setting leaked: ${String(after.v)}`).toBe(true);
    } finally {
      await pool.end();
    }
  });
});

describe('G0-50 event catalogue, type ownership and job attribution on events (R2-16, R3-10)', () => {
  interface Refused {
    id: string;
    label: string;
    module: string;
    run: (uow: UnitOfWork, id: string) => Promise<unknown>;
    /** What the failing call throws. */
    throws: new (...a: never[]) => Error;
    /** What the unit rejects with when the work swallows it. */
    poison: new (...a: never[]) => Error;
  }
  const record = (uow: UnitOfWork, id: string, extra: Record<string, unknown>) =>
    uow.events.record({ eventType: PROBE_EVENT_TYPES.job, sourceObjectType: 'probe', sourceObjectId: id, payload: { n: 1 }, ...extra } as never);

  const refused: Refused[] = [
    { id: 'G0-50(a)', label: 'record an unregistered event type', module: ALPHA, run: (u, id) => record(u, id, { eventType: 'GateUnregistered' }), throws: EventTypeError, poison: OutboxWriteFailedError },
    { id: 'G0-50(b)', label: 'in a Beta unit, record GateJobProbeRecorded (jobRequired) without jobId', module: BETA, run: (u, id) => record(u, id, {}), throws: EventTypeError, poison: OutboxWriteFailedError },
    { id: 'G0-50(c)', label: 'record with an explicit sourceModule key', module: ALPHA, run: (u, id) => record(u, id, { eventType: PROBE_EVENT_TYPES.plain, sourceModule: BETA }), throws: OutboxWriteFailedError, poison: OutboxWriteFailedError },
    { id: 'G0-50(e1)', label: "in an Alpha unit, record Beta's GateJobProbeRecorded", module: ALPHA, run: (u, id) => record(u, id, { jobId: h.ids.jobJ }), throws: EventTypeError, poison: OutboxWriteFailedError },
    {
      id: 'G0-50(e2)',
      label: "in an Alpha unit, append Beta's gate_test_job_probe",
      module: ALPHA,
      run: (u, id) => u.audit.append({ entryType: PROBE_AUDIT_TYPES.job, sourceObjectType: 'probe', sourceObjectId: id, jobId: h.ids.jobJ }),
      throws: AuditEntryTypeError,
      poison: AuditWriteFailedError,
    },
    { id: 'G0-50(f)', label: "Beta's public function called with an Alpha uow WITHOUT adopt", module: ALPHA, run: (u, id) => h.kit.betaWrite(u, { id, jobId: h.ids.jobJ, adopt: false }), throws: AuditEntryTypeError, poison: AuditWriteFailedError },
  ];

  for (const c of refused) {
    it(`${c.id}: ${c.label} -> refused; the unit (which also inserted a probe row) is poisoned and rolled back`, async () => {
      const id = randomUUID();
      const direct = await rejection(
        h.run(c.module, h.userContext(), async (uow) => {
          await insertProbeState(uow, id);
          await c.run(uow, id);
        }),
      );
      expect(direct).toBeInstanceOf(c.throws);
      if (c.id === 'G0-50(c)') expect((direct as Error).cause).toBeInstanceOf(ZodError);
      expect(await rowCounts(h, id)).toEqual(NOTHING);

      const swallowed = await rejection(
        h.run(c.module, h.userContext(), async (uow) => {
          await insertProbeState(uow, id);
          try {
            await c.run(uow, id);
          } catch {
            // swallowed
          }
        }),
      );
      expect(swallowed).toBeInstanceOf(c.poison);
      expect(await rowCounts(h, id)).toEqual(NOTHING);
    });
  }

  it("G0-50(g): the same call WITH deps.adopt(uow) succeeds, with source_module 'gate_beta' and Alpha's human actor", async () => {
    const id = randomUUID();
    await h.run(ALPHA, h.userContext({ role: 'ceo' }), (uow) => h.kit.betaWrite(uow, { id, jobId: h.ids.jobJ, adopt: true }));
    const audit = await h.ownerQuery(`SELECT entry_type, actor_id, actor_role, job_id FROM audit.audit_entries WHERE source_object_id = $1`, [id]);
    expect(audit.rows).toEqual([{ entry_type: PROBE_AUDIT_TYPES.job, actor_id: h.ids.userU1, actor_role: 'ceo', job_id: h.ids.jobJ }]);
    const outbox = await h.ownerQuery(`SELECT source_module, actor_id, job_id, event_type FROM intelligence.event_outbox WHERE source_object_id = $1`, [id]);
    expect(outbox.rows).toEqual([{ source_module: BETA, actor_id: h.ids.userU1, job_id: h.ids.jobJ, event_type: PROBE_EVENT_TYPES.job }]);
  });

  it("G0-50(d): in a Beta unit, GateJobProbeRecorded with jobId J, committed and delivered -> job_id J on the outbox and event_log rows, envelope.jobId J, source_module = the unit's module", async () => {
    const { eventId } = await commitEvent(h, { module: BETA, eventType: PROBE_EVENT_TYPES.job, jobId: h.ids.jobJ });
    await withWorker(h, {}, (w) => runUntilIdle([w], h, [eventId]));
    const outbox = (await outboxRow(h, eventId))!;
    expect(outbox).toMatchObject({ status: 'delivered', job_id: h.ids.jobJ, source_module: BETA });
    const log = await eventLogRows(h, eventId);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ job_id: h.ids.jobJ, source_module: BETA });
    const calls = h.kit.callsOf(PROBE_SUBSCRIBERS.job).filter((c) => c.event.eventId === eventId);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.event.jobId).toBe(h.ids.jobJ);
  });
});
