/**
 * G0-03 to G0-08 - audit atomicity and the Unit of Work (gate item 2).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.4, 4.4, 4.1, 9.12.
 *
 * Every test asserts what the database holds afterwards (as the owner), not only what the function returned, and
 * pairs each refusal with a control that proves the same unit commits when nothing is wrong.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  AuditEntryTypeError,
  AuditWriteFailedError,
  ContextExpiredError,
  ForgedContextError,
  MissingTenantContextError,
  NestedUnitOfWorkError,
  UnitOfWorkClosedError,
} from '../../../platform/errors/platform-errors.ts';
import { tenantValues, tenantWhere, type UnitOfWork } from '../../../platform/testing/index.ts';
import { probeState } from '../../support/gate-tables.ts';
import { createHarness, recordStatements, type Harness } from '../../support/harness.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { PROBE_AUDIT_TYPES, PROBE_MODULES } from '../../support/probe-modules.ts';
import { insertProbeState, rowCounts, validAudit, validEvent, withAuditInsertRevoked } from '../../support/unit-helpers.ts';

let h: Harness;
const ALPHA = PROBE_MODULES.alpha;
const BETA = PROBE_MODULES.beta;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const never: RowShape = { probeState: 0, outbox: 0, audit: 0 };
interface RowShape {
  probeState: number;
  outbox: number;
  audit: number;
}

/** The error a promise rejects with (fails if it resolves). */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the promise to reject, but it resolved');
}

describe('G0-03 an audit write that fails rolls back its whole transaction', () => {
  it('G0-03: with INSERT on audit_entries revoked, the unit rejects and leaves no probe row, outbox row or audit row', async () => {
    const id = randomUUID();
    const ctx = h.userContext();
    const error = await withAuditInsertRevoked(h, () =>
      rejection(
        h.run(ALPHA, ctx, async (uow) => {
          await insertProbeState(uow, id);
          await uow.events.record(validEvent(id));
          await uow.audit.append(validAudit(id));
        }),
      ),
    );
    // A database failure gives the driver error: PostgreSQL insufficient_privilege.
    // The unit rejects with the driver's error; accept it directly or as the cause of a wrapper.
    const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
    expect(code).toBe('42501');
    expect(await rowCounts(h, id)).toEqual(never);
  });

  it('G0-03(control): the same unit commits all three rows once the grant is back (so the revoke is the cause)', async () => {
    const id = randomUUID();
    await h.run(ALPHA, h.userContext(), async (uow) => {
      await insertProbeState(uow, id);
      await uow.events.record(validEvent(id));
      await uow.audit.append(validAudit(id));
    });
    expect(await rowCounts(h, id)).toEqual({ probeState: 1, outbox: 1, audit: 1 });
  });
});

describe('G0-04 a unit whose audit write failed cannot commit, even if the work swallows the error', () => {
  it('G0-04: the work catches the audit error and returns normally -> AuditWriteFailedError (cause: the 42501); no rows', async () => {
    const id = randomUUID();
    const ctx = h.userContext();
    const error = await withAuditInsertRevoked(h, () =>
      rejection(
        h.run(ALPHA, ctx, async (uow) => {
          await insertProbeState(uow, id);
          await uow.events.record(validEvent(id));
          try {
            await uow.audit.append(validAudit(id));
          } catch {
            // a careless use case: carry on and return normally
          }
          return 'returned normally';
        }),
      ),
    );
    expect(error).toBeInstanceOf(AuditWriteFailedError);
    expect(((error as Error).cause as { code?: string }).code).toBe('42501');
    expect(await rowCounts(h, id)).toEqual(never);
  });
});

interface AuditCase {
  id: string;
  label: string;
  module: string;
  entry: Record<string, unknown>;
  /** The class the failing append throws, and what its cause is. */
  throws: typeof AuditWriteFailedError | typeof AuditEntryTypeError;
  cause: 'zod' | 'none';
}

const subject = (): string => randomUUID();
const auditCases: AuditCase[] = [
  { id: 'G0-05(a)', label: "entryType 'Timesheet Approved' (not snake_case)", module: ALPHA, entry: { entryType: 'Timesheet Approved', sourceObjectType: 'probe', sourceObjectId: subject() }, throws: AuditWriteFailedError, cause: 'zod' },
  { id: 'G0-05(b)', label: 'a destination type without an ID', module: ALPHA, entry: { ...validAudit(subject()), destinationObjectType: 'probe' }, throws: AuditWriteFailedError, cause: 'zod' },
  { id: 'G0-05(c)', label: 'a non-serialisable value (a BigInt)', module: ALPHA, entry: { ...validAudit(subject()), newValue: { big: 10n } }, throws: AuditWriteFailedError, cause: 'zod' },
  { id: 'G0-05(d)', label: 'an entry type not in any catalogue', module: ALPHA, entry: { entryType: 'gate_test_unregistered', sourceObjectType: 'probe', sourceObjectId: subject() }, throws: AuditEntryTypeError, cause: 'none' },
  { id: 'G0-05(e)', label: 'gate_test_job_probe (jobRequired) without a jobId', module: BETA, entry: { entryType: PROBE_AUDIT_TYPES.job, sourceObjectType: 'probe', sourceObjectId: subject() }, throws: AuditEntryTypeError, cause: 'none' },
  { id: 'G0-05(f)', label: 'a newValue of 65 KB', module: ALPHA, entry: { ...validAudit(subject()), newValue: { blob: 'x'.repeat(65 * 1024) } }, throws: AuditWriteFailedError, cause: 'zod' },
  { id: 'G0-05(g)', label: 'an unknown key actorRole', module: ALPHA, entry: { ...validAudit(subject()), actorRole: 'ceo' }, throws: AuditWriteFailedError, cause: 'zod' },
];

describe('G0-05 validation and catalogue failures roll back too', () => {
  for (const c of auditCases) {
    it(`${c.id}: ${c.label} -> rejects, no probe row survives`, async () => {
      const id = c.entry.sourceObjectId as string;
      const ctx = h.userContext();
      const error = await rejection(
        h.run(c.module, ctx, async (uow) => {
          await insertProbeState(uow, id);
          await uow.audit.append(c.entry as never);
        }),
      );
      expect(error).toBeInstanceOf(c.throws);
      if (c.cause === 'zod') expect(error).toBeInstanceOf(AuditWriteFailedError);
      expect(await rowCounts(h, id)).toEqual(never);
    });

    it(`${c.id} (swallowed): the same, with the error caught -> AuditWriteFailedError whose cause is the first failure`, async () => {
      const id = c.entry.sourceObjectId as string;
      const ctx = h.userContext();
      const error = await rejection(
        h.run(c.module, ctx, async (uow) => {
          await insertProbeState(uow, id);
          try {
            await uow.audit.append(c.entry as never);
          } catch {
            // swallowed
          }
        }),
      );
      expect(error).toBeInstanceOf(AuditWriteFailedError);
      const cause = (error as Error).cause;
      if (c.cause === 'zod') expect(cause).toBeInstanceOf(ZodError);
      else expect(cause).toBeInstanceOf(AuditEntryTypeError);
      expect(await rowCounts(h, id)).toEqual(never);
    });
  }

  it('G0-05(control): gate_test_job_probe WITH a jobId succeeds, in the module that owns it', async () => {
    const id = randomUUID();
    await h.run(BETA, h.userContext(), async (uow) => {
      await uow.audit.append({ entryType: PROBE_AUDIT_TYPES.job, sourceObjectType: 'probe', sourceObjectId: id, jobId: h.ids.jobJ });
    });
    const rows = await h.ownerQuery('SELECT job_id FROM audit.audit_entries WHERE source_object_id = $1', [id]);
    expect(rows.rows).toEqual([{ job_id: h.ids.jobJ }]);
  });
});

describe('G0-03 (other direction) a write that succeeded is still uncommitted until the unit commits', () => {
  it('G0-03(atomic): append and record succeed, then the work throws -> nothing exists afterwards, and a read on ANOTHER connection saw nothing mid-unit', async () => {
    const id = randomUUID();
    let midUnit: Awaited<ReturnType<typeof rowCounts>> | undefined;
    const error = await rejection(
      h.run(ALPHA, h.userContext(), async (uow) => {
        await insertProbeState(uow, id);
        await uow.audit.append(validAudit(id));
        await uow.events.record(validEvent(id));
        // The owner pool is a different connection: if the writes were on the unit's own client they are invisible here.
        midUnit = await rowCounts(h, id);
        throw new Error('the use case failed after its writes');
      }),
    );
    expect((error as Error).message).toBe('the use case failed after its writes');
    expect(midUnit, 'the writes were visible to another connection before the unit committed').toEqual(never);
    expect(await rowCounts(h, id)).toEqual(never);
  });

  it('G0-03(atomic)(control): when the work does not throw, the same writes are invisible mid-unit and present after the commit', async () => {
    const id = randomUUID();
    let midUnit: Awaited<ReturnType<typeof rowCounts>> | undefined;
    await h.run(ALPHA, h.userContext(), async (uow) => {
      await insertProbeState(uow, id);
      await uow.audit.append(validAudit(id));
      await uow.events.record(validEvent(id));
      midUnit = await rowCounts(h, id);
    });
    expect(midUnit).toEqual(never);
    expect(await rowCounts(h, id)).toEqual({ probeState: 1, outbox: 1, audit: 1 });
  });
});

describe('G0-06 no write outside a transaction', () => {
  it('G0-06: after the unit has resolved, append and record throw UnitOfWorkClosedError and write nothing', async () => {
    const id = randomUUID();
    let kept!: UnitOfWork;
    await h.run(ALPHA, h.userContext(), async (uow) => {
      kept = uow;
      await insertProbeState(uow, id);
    });
    expect(await rejection(kept.audit.append(validAudit(id)))).toBeInstanceOf(UnitOfWorkClosedError);
    expect(await rejection(kept.events.record(validEvent(id)))).toBeInstanceOf(UnitOfWorkClosedError);
    // Only the committed probe row exists: nothing was written through the stale reference.
    expect(await rowCounts(h, id)).toEqual({ probeState: 1, outbox: 0, audit: 0 });
  });

  it('G0-06(rejected): after the unit has rejected, append and record throw UnitOfWorkClosedError and write nothing', async () => {
    const id = randomUUID();
    let kept!: UnitOfWork;
    const error = await rejection(
      h.run(ALPHA, h.userContext(), async (uow) => {
        kept = uow;
        await insertProbeState(uow, id);
        throw new Error('the use case failed');
      }),
    );
    expect((error as Error).message).toBe('the use case failed');
    expect(await rejection(kept.audit.append(validAudit(id)))).toBeInstanceOf(UnitOfWorkClosedError);
    expect(await rejection(kept.events.record(validEvent(id)))).toBeInstanceOf(UnitOfWorkClosedError);
    expect(await rowCounts(h, id)).toEqual(never);
  });
});

describe('G0-07 one transaction per use case; no savepoints (R2-06)', () => {
  it('G0-07(a): runInTransaction inside another unit throws NestedUnitOfWorkError; nothing is written', async () => {
    const recorded = recordStatements(h.pools.app);
    const built = await h.buildApp({ db: recorded.pool });
    const runner = built.registries!.runner;
    const id = randomUUID();
    const ctx = h.userContext();
    const error = await rejection(
      runner.run(ALPHA, ctx, async (outer) => {
        await insertProbeState(outer, id);
        await runner.run(ALPHA, ctx, async () => undefined);
      }),
    );
    expect(error).toBeInstanceOf(NestedUnitOfWorkError);
    expect(await rowCounts(h, id)).toEqual(never);
    expect(recorded.statements.some((s) => /savepoint/i.test(s))).toBe(false);
  });

  it('G0-07(b): uow.tx.transaction(...) rejects with NestedUnitOfWorkError and issues no SAVEPOINT', async () => {
    const recorded = recordStatements(h.pools.app);
    const built = await h.buildApp({ db: recorded.pool });
    const id = randomUUID();
    const error = await rejection(
      built.registries!.runner.run(ALPHA, h.userContext(), async (uow) => {
        await insertProbeState(uow, id);
        // transaction() rejects asynchronously.
        await uow.tx.transaction(async () => undefined);
      }),
    );
    expect(error).toBeInstanceOf(NestedUnitOfWorkError);
    expect(await rowCounts(h, id)).toEqual(never);
    expect(recorded.statements.some((s) => /savepoint/i.test(s))).toBe(false);
  });

  it('G0-07(c): both failures swallowed, a probe row written, an audit write fails and is swallowed -> the unit still rolls back (poisoned)', async () => {
    const recorded = recordStatements(h.pools.app);
    const built = await h.buildApp({ db: recorded.pool });
    const id = randomUUID();
    const error = await rejection(
      built.registries!.runner.run(ALPHA, h.userContext(), async (uow) => {
        await uow.tx.transaction(async () => undefined).catch(() => undefined);
        await insertProbeState(uow, id);
        await uow.audit.append({ entryType: 'Not Valid', sourceObjectType: 'probe', sourceObjectId: id } as never).catch(() => undefined);
      }),
    );
    expect(error).toBeInstanceOf(AuditWriteFailedError);
    expect(await rowCounts(h, id)).toEqual(never);
    expect(recorded.statements.some((s) => /savepoint/i.test(s))).toBe(false);
  });

  it('G0-07(control): the same shape without the failures commits', async () => {
    const id = randomUUID();
    await h.run(ALPHA, h.userContext(), async (uow) => {
      await insertProbeState(uow, id);
      await uow.audit.append(validAudit(id));
    });
    expect(await rowCounts(h, id)).toEqual({ probeState: 1, outbox: 0, audit: 1 });
  });
});

describe('G0-08 missing, forged and expired contexts are refused before any SQL runs', () => {
  const company = (): string => h.ids.companyA;
  const literal = (companyId: unknown): never =>
    ({ companyId, actor: { kind: 'user', userId: h.ids.userU1, role: 'pm' }, causation: null }) as never;
  const row = (id: string): never => ({ id, value: 'x' }) as never;

  /** Runs `attempt` against a runner on a recorded pool; asserts it threw `expected` and sent no statement. */
  async function refused(expected: new (...a: never[]) => Error, attempt: (run: (ctx: never) => Promise<unknown>) => Promise<unknown> | unknown): Promise<void> {
    const recorded = recordStatements(h.pools.app);
    const built = await h.buildApp({ db: recorded.pool });
    const runner = built.registries!.runner;
    const run = (ctx: never): Promise<unknown> => runner.run(ALPHA, ctx, async () => 'ran');
    const error = await rejection(Promise.resolve().then(() => attempt(run)));
    expect(error).toBeInstanceOf(expected);
    expect(recorded.statements, 'a statement was sent before the refusal').toEqual([]);
    expect(recorded.acquisitions(), 'a pool client was acquired before the refusal').toBe(0);
  }

  for (const [label, value] of [['undefined', undefined], ["''", ''], ["'not-a-uuid'", 'not-a-uuid']] as const) {
    it(`G0-08(a): company ID ${label} -> MissingTenantContextError from runInTransaction, tenantWhere and tenantValues`, async () => {
      await refused(MissingTenantContextError, (run) => run(literal(value)));
      expect(() => tenantWhere(probeState, literal(value))).toThrow(MissingTenantContextError);
      expect(() => tenantValues(probeState, literal(value), row(randomUUID()))).toThrow(MissingTenantContextError);
    });
  }

  it('G0-08(b): an object literal shaped like a context -> ForgedContextError everywhere', async () => {
    await refused(ForgedContextError, (run) => run(literal(company())));
    expect(() => tenantWhere(probeState, literal(company()))).toThrow(ForgedContextError);
    expect(() => tenantValues(probeState, literal(company()), row(randomUUID()))).toThrow(ForgedContextError);
  });

  describe('G0-08(c): copies of a genuine context are forged, unchanged or altered', () => {
    const genuine = () => h.userContext();
    type Ctx = ReturnType<typeof genuine>;
    // The three ways of copying, applied to every variant: unchanged, a changed companyId, a changed actor, a changed causation.
    const methods: Array<[string, (c: Ctx, over: Record<string, unknown>) => unknown]> = [
      ['spread', (c, over) => ({ ...c, ...over })],
      ['Object.assign', (c, over) => Object.assign({}, c, over)],
      ['structuredClone', (c, over) => ({ ...structuredClone(c), ...over })],
    ];
    const variants: Array<[string, () => Record<string, unknown>]> = [
      ['unchanged', () => ({})],
      ['a changed companyId', () => ({ companyId: h.ids.companyB })],
      ['a changed actor', () => ({ actor: { kind: 'user', userId: h.ids.userU2, role: 'ceo' } })],
      ['a changed causation', () => ({ causation: { eventId: randomUUID() } })],
    ];
    for (const [method, copy] of methods) {
      for (const [variant, over] of variants) {
        it(`${method}, ${variant} -> ForgedContextError from runInTransaction, tenantWhere and tenantValues`, async () => {
          const bad = copy(genuine(), over()) as never;
          await refused(ForgedContextError, (run) => run(bad));
          expect(() => tenantWhere(probeState, bad)).toThrow(ForgedContextError);
          expect(() => tenantValues(probeState, bad, row(randomUUID()))).toThrow(ForgedContextError);
        });
      }
    }

    it('G0-08(c)(control): the genuine context itself is accepted', async () => {
      const recorded = recordStatements(h.pools.app);
      const built = await h.buildApp({ db: recorded.pool });
      await built.registries!.runner.run(ALPHA, genuine(), async () => undefined);
      expect(recorded.statements.length).toBeGreaterThan(0);
      expect(recorded.acquisitions()).toBeGreaterThan(0); // control: an accepted context does acquire a client
      expect(() => tenantWhere(probeState, genuine())).not.toThrow();
    });
  });

  it('G0-08(d): assigning to a genuine context\'s companyId or actor.role throws TypeError and changes nothing', () => {
    const ctx = h.userContext({ role: 'pm' });
    expect(() => {
      (ctx as { companyId: string }).companyId = h.ids.companyB;
    }).toThrow(TypeError);
    expect(() => {
      (ctx.actor as { role: string }).role = 'ceo';
    }).toThrow(TypeError);
    expect(() => {
      (ctx as { actor: unknown }).actor = { kind: 'system', component: 'x' };
    }).toThrow(TypeError);
    expect(ctx.companyId).toBe(h.ids.companyA);
    expect(ctx.actor).toEqual({ kind: 'user', userId: h.ids.userU1, role: 'pm' });
  });

  it('G0-08(e): a request context captured in a probe route and used after the response finished -> ContextExpiredError, no SQL', async () => {
    const token = platformToken({ userId: h.ids.userU1, companyId: h.ids.companyA, role: 'pm', email: syntheticEmail('g008e') });
    const before = h.kit.captured.length;
    const res = await request(h.api.app).get('/api/v1/__probe/capture').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const captured = h.kit.captured[before]!;
    await captured.closed;
    await refused(ContextExpiredError, (run) => run(captured.context as never));
    expect(() => tenantWhere(probeState, captured.context)).toThrow(ContextExpiredError);
  });
});
