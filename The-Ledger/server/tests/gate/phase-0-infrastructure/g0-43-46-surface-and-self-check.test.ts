/**
 * G0-43 (the platform's public surface; only append() writes audit rows) and G0-46 (the runtime role self-check;
 * no owner credentials at runtime; throwaway roles).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.11 (G0-43), 9.7 (G0-46), 3.5, 4.6, 9.12.
 */
import { randomUUID } from 'node:crypto';
import { is } from 'drizzle-orm';
import { PgSchema, PgTable } from 'drizzle-orm/pg-core';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FullApiConfig } from '../../../platform/config/index.ts';
import { auditEntries } from '../../../platform/db/schema/audit.ts';
import { eventLog, eventOutbox } from '../../../platform/db/schema/intelligence.ts';
import * as surface from '../../../platform/index.ts';
import {
  RuntimeRoleError,
  createOwnerPool,
  createRuntimePool,
  createSystemContext,
  GATE_ROLE_LABEL,
  dropLeftoverGateRoles,
  loadApiConfig,
  testDatabase,
  toCompanyId,
} from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { PROBE_MODULES } from '../../support/probe-modules.ts';
import { asReplitShape } from '../../support/replit-shape.ts';
import { withThrowawayRoles } from '../../support/role-sql.ts';
import { apiEnv, testUrls, urlParts, withProcessEnv } from '../../support/test-env.ts';
import { commitEvent, drainOutbox, outboxRow } from '../../support/outbox-helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

// ---------------------------------------------------------------------------------------------------------------
// G0-43
// ---------------------------------------------------------------------------------------------------------------

/** drizzle's `is()` throws on objects with a null prototype; such an object is not a table. */
const isTable = (value: unknown): boolean => {
  if (typeof value !== 'object' && typeof value !== 'function') return false;
  if (value === null) return false;
  try {
    return is(value, PgTable);
  } catch {
    return false;
  }
};

/** What must not be reachable from the module surface (spec 9.11, G0-43). Returns the problems found. */
function surfaceProblems(exported: Record<string, unknown>): string[] {
  const problems: string[] = [];
  const tables: Array<[string, unknown]> = [['auditEntries (T-1)', auditEntries], ['eventOutbox (T-2)', eventOutbox], ['eventLog (T-3)', eventLog]];
  const forbiddenValues: Array<[string, unknown]> = [
    ['createSystemContext', createSystemContext],
    ['toCompanyId', toCompanyId],
    ['createRuntimePool', createRuntimePool],
    ['createOwnerPool', createOwnerPool],
  ];
  for (const [name, value] of Object.entries(exported)) {
    for (const [label, table] of tables) if (value === table) problems.push(`${name} is the Drizzle table ${label}`);
    for (const [label, forbidden] of forbiddenValues) if (value === forbidden) problems.push(`${name} is ${label}`);
    if (isTable(value)) problems.push(`${name} is a Drizzle table`);
    if (value instanceof pg.Pool || value instanceof pg.Client) problems.push(`${name} is a raw pg pool or client`);
    if (typeof value === 'object' && value !== null && typeof (value as { query?: unknown }).query === 'function' && typeof (value as { connect?: unknown }).connect === 'function') {
      problems.push(`${name} looks like a pool or a db handle`);
    }
    if (['createSystemContext', 'toCompanyId', 'runInTransactionAs', 'db', 'pool'].includes(name)) problems.push(`${name} is exported by name`);
    // One level into objects: a schema handle may hold no table objects of its own.
    if (typeof value === 'object' && value !== null) {
      for (const [inner, child] of Object.entries(value)) {
        if (isTable(child)) problems.push(`${name}.${inner} is a Drizzle table`);
      }
    }
  }
  return problems;
}

describe('G0-43 only append() writes audit rows; the platform surface hands out no table, pool or context factory', () => {
  it("G0-43: server/platform/index.ts exports no T-1/T-2/T-3 table, pool, db handle, createSystemContext or toCompanyId", () => {
    const exported = surface as unknown as Record<string, unknown>;
    expect(Object.keys(exported).length).toBeGreaterThan(5); // the list is not empty
    expect(surfaceProblems(exported)).toEqual([]);
    expect(is(surface.intelligenceSchema, PgSchema)).toBe(true); // the schema handle is allowed, its tables are not
    expect(typeof surface.tenantWhere).toBe('function'); // control: real exports are seen
  });

  it('G0-43(control): the detector finds every kind of forbidden export in a deliberately polluted surface', () => {
    const polluted = {
      ...surface,
      auditEntries,
      eventOutbox,
      eventLog,
      toCompanyId,
      createSystemContext,
      createRuntimePool,
      aPool: new pg.Pool({ max: 1 }),
      db: {},
      schemaWithTable: { events: eventOutbox },
    };
    const problems = surfaceProblems(polluted as unknown as Record<string, unknown>);
    for (const expected of ['auditEntries', 'eventOutbox', 'eventLog', 'toCompanyId', 'createSystemContext', 'createRuntimePool', 'aPool', 'db', 'schemaWithTable.events']) {
      expect(problems.some((p) => p.includes(expected)), `not detected: ${expected}`).toBe(true);
    }
    void polluted.aPool.end();
  });

  it('G0-43: uow.audit has exactly one method, append, and uow.events exactly one, record', async () => {
    const shape = await h.run(PROBE_MODULES.alpha, h.userContext(), async (uow) => {
      const methods = (o: object): string[] => {
        const names = new Set<string>();
        for (let p: object | null = o; p !== null && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
          for (const n of Reflect.ownKeys(p)) if (n !== 'constructor') names.add(String(n));
        }
        return [...names].sort();
      };
      return { audit: methods(uow.audit), events: methods(uow.events) };
    });
    expect(shape.audit).toEqual(['append']);
    expect(shape.events).toEqual(['record']);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// G0-46
// ---------------------------------------------------------------------------------------------------------------

const token = (): string => platformToken({ userId: h.ids.userU1, companyId: h.ids.companyA, role: 'pm', email: syntheticEmail('g046') });

describe('G0-46 the runtime role self-check refuses a connection that is not the expected role', () => {
  it('G0-46(a): the API built with the OWNER test URL -> /health 503, a probe route 500; the ERROR line names the condition and role, never the URL or password', async () => {
    const owner = testUrls().owner;
    const env = apiEnv({ LEDGER_APP_DATABASE_URL: owner });
    const config = loadApiConfig(env, { loadDotEnv: false }) as FullApiConfig;
    const pool = createRuntimePool({ settings: config.database, logger: h.logger, expectedRole: 'ledger_app', max: 2 });
    try {
      h.logs.clear();
      const built = await h.buildApp({ env, db: pool });
      const health = await request(built.app).get('/health');
      expect(health.status).toBe(503);
      expect(health.body).toEqual({ status: 'unavailable', mode: 'full' });
      const probe = await request(built.app).get('/api/v1/__probe/db').set('Authorization', `Bearer ${token()}`);
      expect(probe.status).toBe(500);
      expect(probe.body.error.code).toBe('INTERNAL_ERROR');

      const refusals = h.logs.atLevel('ERROR').filter((l) => l.message === 'Database connection refused by the runtime role self-check');
      expect(refusals.length).toBeGreaterThanOrEqual(1);
      for (const line of refusals) {
        expect(['unexpected role', 'owns platform schema']).toContain(line.condition);
        expect(line.role).toBe(urlParts(owner).user);
      }
      const found = h.logs.leaks([owner, urlParts(owner).password].filter((v) => v !== '')).length > 0;
      expect(found, 'an owner credential (URL or password) was found in a log line').toBe(false);
    } finally {
      await pool.end();
    }
  });

  it("G0-46(b): the worker built with the ledger_app URL -> runOnce is refused ('unexpected role'); nothing is claimed", async () => {
    await drainOutbox(h);
    h.kit.reset();
    const { eventId } = await commitEvent(h);
    const pool = createRuntimePool({ settings: testDatabase().app, logger: h.logger, expectedRole: 'ledger_worker', max: 1 });
    const w = await h.createTestWorker({ pool });
    try {
      const error = await w.worker.runOnce().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RuntimeRoleError);
      expect((error as RuntimeRoleError).condition).toBe('unexpected role');
      expect((error as Error).message.includes(urlParts(testUrls().app).password), 'the app password was found in the refusal message').toBe(false);
    } finally {
      await w.stop();
      await pool.end();
    }
    expect(await outboxRow(h, eventId)).toMatchObject({ status: 'pending', locked_by: null, retry_count: 0 });
    expect(h.kit.calls.filter((c) => c.event.eventId === eventId)).toEqual([]);
  });

  it("G0-46(c): Replit's shape - DATABASE_URL, PG* and a password file hold a role's credentials (not the app's); the API from complete _TEST settings still runs as ledger_app on the guarded test database (RP-02)", async () => {
    const result = await asReplitShape(h, async () => {
      const env = apiEnv();
      const config = loadApiConfig(env, { loadDotEnv: false }) as FullApiConfig;
      const pool = createRuntimePool({ settings: config.database, logger: h.logger, expectedRole: 'ledger_app', max: 1 });
      try {
        const built = await h.buildApp({ env, db: pool });
        return await request(built.app).get('/api/v1/__probe/db').set('Authorization', `Bearer ${token()}`);
      } finally {
        await pool.end();
      }
    });
    expect(result.status).toBe(200);
    // The guarded test database, whatever it is called on this host (ledger_test, ledger_pm_test, ...).
    expect(result.body).toEqual({ current_user: 'ledger_app', current_database: testDatabase().database });
  });

  describe('throwaway roles (R3-12, RB2-06): created with VALID UNTIL and CONNECTION LIMIT 2, dropped in finally', () => {
    /** A pool for the throwaway login role, expecting its own name, on a fresh connection each time. */
    const poolFor = (login: string, password: string) =>
      createRuntimePool({ settings: { ...testDatabase().app, user: login, password }, logger: h.logger, expectedRole: login, max: 1 });

    const attemptConnect = async (roles: { login: string; loginPassword: string; enableLogin(): Promise<void> }): Promise<unknown> => {
      await roles.enableLogin(); // the role is NOLOGIN until just before a connect attempt
      const pool = poolFor(roles.login, roles.loginPassword);
      try {
        await pool.withClient((c) => c.query('SELECT 1'));
        return undefined;
      } catch (error) {
        return error;
      } finally {
        await pool.end();
      }
    };

    it('G0-46(d): a role in ledger_runtime only is accepted; then with an extra group role, and with pg_write_all_data, it is refused (unexpected memberships)', async () => {
      await withThrowawayRoles(h, async (roles) => {
        // Control: the check does not refuse everything.
        expect(await attemptConnect(roles), 'the granted role was refused').toBeUndefined();

        await h.ownerQuery(`GRANT ${roles.extra} TO ${roles.login}`);
        h.logs.clear();
        const withExtra = await attemptConnect(roles);
        expect(withExtra).toBeInstanceOf(RuntimeRoleError);
        expect((withExtra as RuntimeRoleError).condition).toBe('unexpected memberships');
        // The refusal names the failed condition, the connecting role AND the extra role (9.7), never the password.
        expect((withExtra as RuntimeRoleError).role).toBe(roles.login);
        expect((withExtra as RuntimeRoleError).unexpectedRoles).toEqual([roles.extra]);
        expect((withExtra as Error).message).toContain(roles.extra);
        expect((withExtra as Error).message).not.toContain(roles.loginPassword);
        const refusal = h.logs.atLevel('ERROR').filter((l) => l.message === 'Database connection refused by the runtime role self-check');
        expect(refusal).toHaveLength(1);
        expect(refusal[0]).toMatchObject({ condition: 'unexpected memberships', role: roles.login, unexpectedRoles: [roles.extra] });
        expect(h.logs.leaks([roles.loginPassword])).toEqual([]);

        await h.ownerQuery(`REVOKE ${roles.extra} FROM ${roles.login}`);
        expect(await attemptConnect(roles), 'revoking the extra role should restore acceptance').toBeUndefined();

        // Unconditional (RP-04): the owner is a superuser, so it can always grant this.
        await h.ownerQuery(`GRANT pg_write_all_data TO ${roles.login}`);
        h.logs.clear();
        const withPredefined = await attemptConnect(roles);
        expect(withPredefined).toBeInstanceOf(RuntimeRoleError);
        expect((withPredefined as RuntimeRoleError).condition).toBe('unexpected memberships');
        expect((withPredefined as RuntimeRoleError).unexpectedRoles).toEqual(['pg_write_all_data']);
        expect((withPredefined as Error).message).toContain('pg_write_all_data');
        const predefinedLine = h.logs.atLevel('ERROR').filter((l) => l.message === 'Database connection refused by the runtime role self-check');
        expect(predefinedLine).toHaveLength(1);
        expect(predefinedLine[0]).toMatchObject({ role: roles.login, unexpectedRoles: ['pg_write_all_data'] });
        expect(h.logs.leaks([roles.loginPassword])).toEqual([]);
      });
    });

    it("G0-46(e): a role in ledger_runtime only that was granted UPDATE (payload) on the outbox directly is refused ('can rewrite envelope')", async () => {
      await withThrowawayRoles(h, async (roles) => {
        expect(await attemptConnect(roles), 'control').toBeUndefined();
        await h.ownerQuery(`GRANT UPDATE (payload) ON intelligence.event_outbox TO ${roles.login}`);
        const error = await attemptConnect(roles);
        expect(error).toBeInstanceOf(RuntimeRoleError);
        expect((error as RuntimeRoleError).condition).toBe('can rewrite envelope');
      });
    });

    it('G0-46(f)(control): an UNLABELLED gate_probe_ role (not ours, e.g. on a shared server) survives the global-setup cleanup', async () => {
      const unlabelled = `gate_probe_unlabelled_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      try {
        // Bounded all the same: VALID UNTIL two minutes ahead (database clock), CONNECTION LIMIT 2, NOLOGIN.
        const until = (await h.ownerQuery<{ u: string }>(`SELECT (now() + interval '2 minutes')::text AS u`)).rows[0]!.u;
        await h.ownerQuery(`CREATE ROLE ${unlabelled} NOLOGIN VALID UNTIL '${until}' CONNECTION LIMIT 2`);
        const cleanup = await h.pools.owner.withClient((client) => dropLeftoverGateRoles(client));
        expect(cleanup.dropped).not.toContain(unlabelled);
        expect((await h.ownerQuery(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [unlabelled])).rowCount, 'the cleanup dropped an unlabelled role').toBe(1);
      } finally {
        await h.ownerQuery(`DROP ROLE IF EXISTS ${unlabelled}`).catch(() => undefined);
      }
    });

    it('G0-46(f): the throwaway role is bounded (VALID UNTIL within 2 minutes, CONNECTION LIMIT 2), and the global-setup cleanup drops a leftover gate_probe_ role', async () => {
      await withThrowawayRoles(h, async (roles) => {
        const r = await h.ownerQuery<{ bounded: boolean; rolconnlimit: number }>(
          `SELECT (rolvaliduntil > now() AND rolvaliduntil <= now() + interval '2 minutes') AS bounded, rolconnlimit FROM pg_roles WHERE rolname = $1`,
          [roles.login],
        );
        expect(r.rows).toEqual([{ bounded: true, rolconnlimit: 2 }]);
      });

      const leftover = `gate_probe_leftover_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      try {
        await h.ownerQuery(`CREATE ROLE ${leftover} NOLOGIN`);
        await h.ownerQuery(`COMMENT ON ROLE ${leftover} IS '${GATE_ROLE_LABEL}'`); // the cleanup drops only labelled roles
        expect((await h.ownerQuery(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [leftover])).rowCount).toBe(1);
        const cleanup = await h.pools.owner.withClient((client) => dropLeftoverGateRoles(client));
        expect(cleanup.dropped).toContain(leftover);
        expect(cleanup.failed).toEqual([]);
        expect((await h.ownerQuery(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [leftover])).rowCount).toBe(0);
      } finally {
        await h.ownerQuery(`DROP ROLE IF EXISTS ${leftover}`).catch(() => undefined);
      }
    });
  });
});
