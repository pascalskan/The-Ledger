/**
 * G0-39 - the test-database guard, against the platform (D-12; R2-12, RP-01, RP-03, RP-04).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.10 (G0-39), 4.6 "Test-database guard", 9.12.
 *
 * Cases are in `support/guard-cases.ts` (controls in `g0-39-test-database-guard.test.ts`). Every refusal is a
 * `TestDatabaseGuardError` with an acceptable `.rule` and `.variable`, a message and string form that hold none of
 * the case's placeholder passwords, and no `pg` pool or client constructed. The unroutable hosts mean nothing could
 * connect even if the guard let one through.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TestDatabaseGuardError,
  assertTestDatabase,
  createOwnerPool,
  createRuntimePool,
  listSchemasToDrop,
  rebuildTestDatabase,
  testDatabase,
} from '../../../platform/testing/index.ts';
import { GUARD_CASES, guardArgs, leakedSecrets } from '../../support/guard-cases.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { spyOnPgConstructors } from '../../support/pg-spy.ts';
import { testUrls, urlParts, withProcessEnv } from '../../support/test-env.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

describe('G0-39 assertTestDatabase', () => {
  for (const c of GUARD_CASES) {
    it(`${c.id}: ${c.description} -> ${c.expect === 'refuse' ? 'TestDatabaseGuardError' : 'passes'}`, async () => {
      const spy = spyOnPgConstructors();
      // With the OWNER's credentials in PG* (as on Replit): a guard that filled a missing user or password from them
      // would accept (o1) and (o2), or leak them.
      const owner = urlParts(testUrls().owner);
      await withProcessEnv({ PGHOST: owner.host, PGPORT: String(owner.port), PGUSER: owner.user, PGPASSWORD: `wrong-owner-password-${randomBytes(6).toString('hex')}`, PGDATABASE: 'heliumdb' }, async () => {
      try {
        let error: unknown;
        let result: ReturnType<typeof assertTestDatabase> | undefined;
        try {
          result = assertTestDatabase(guardArgs(c.env));
        } catch (e) {
          error = e;
        }
        if (c.expect === 'refuse') {
          expect(result, `${c.id} was accepted`).toBeUndefined();
          expect(error).toBeInstanceOf(TestDatabaseGuardError);
          const guard = error as TestDatabaseGuardError;
          expect(c.rules, `${c.id}: rule ${guard.rule}`).toContain(guard.rule);
          expect(c.variables, `${c.id}: variable ${guard.variable}`).toContain(guard.variable);
          // No password in the message or in any other string form of the error.
          expect(c.secrets.length).toBeGreaterThan(0);
          const forms = [guard.message, String(guard), guard.stack ?? '', JSON.stringify(guard), JSON.stringify({ ...guard })];
          for (const form of forms) expect(leakedSecrets(form, c.secrets), `${c.id}: a password is in the error`).toEqual([]);
        } else {
          expect(error, `${c.id} was refused: ${(error as Error | undefined)?.message}`).toBeUndefined();
          expect(result!.database).toBe('ledger_test'); // the synthetic name used by the accepted cases
          expect(result!.app).toMatchObject({ user: 'ledger_app', database: 'ledger_test' });
        }
        // The guard is a pure check: it constructs no pool and no client.
        expect(spy.poolCalls).toEqual([]);
        expect(spy.clientCalls).toEqual([]);
      } finally {
        spy.restore();
      }
      });
    });
  }

  it('G0-39(valid): the 9.10 valid set - ledger_test in all three URLs, complete, with ?sslmode=require - passes and the app settings use verified TLS', () => {
    const valid = GUARD_CASES.find((x) => x.id === 'G0-39(valid-1)')!;
    const guarded = assertTestDatabase(guardArgs(valid.env));
    expect(guarded.app.ssl).toMatchObject({ rejectUnauthorized: true });
  });
});

describe('G0-39(m) rebuildTestDatabase checks the live connection before any DROP (R2-12)', () => {
  /** An owner client that records every statement and answers current_database() with `database`. */
  function stubOwner(database: string) {
    const statements: string[] = [];
    return {
      statements,
      client: {
        async query(text: string): Promise<{ rows: any[] }> {
          statements.push(text);
          if (/current_database\(\)/.test(text)) return { rows: [{ db: database }] };
          if (/FROM pg_namespace/.test(text)) return { rows: [{ nspname: 'audit' }] };
          if (/format\('DROP SCHEMA/.test(text)) return { rows: [{ stmt: 'DROP SCHEMA "audit" CASCADE' }] };
          return { rows: [] };
        },
      },
    };
  }
  const inputs = () => guardArgs(GUARD_CASES.find((x) => x.id === 'G0-39(valid-1)')!.env);

  it('G0-39(m): an owner client whose current_database() returns ledger_dev -> refused before any DROP', async () => {
    const stub = stubOwner('ledger_dev');
    const error = await rebuildTestDatabase(inputs(), stub.client, { migrate: async () => undefined }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TestDatabaseGuardError);
    expect((error as TestDatabaseGuardError).rule).toBe('database-name');
    expect(stub.statements.filter((s) => /DROP/i.test(s)), 'a DROP was issued against the stubbed ledger_dev').toEqual([]);
    expect(stub.statements.length).toBeGreaterThanOrEqual(1); // at least the current_database() check ran
    expect(stub.statements.some((x) => /current_database\(\)/.test(x))).toBe(true);
  });

  it('G0-39(m)(control): when current_database() matches the guarded name the same call does issue the DROP (so the check above can fail)', async () => {
    const stub = stubOwner('ledger_test');
    const result = await rebuildTestDatabase(inputs(), stub.client, { migrate: async () => undefined });
    expect(result.dropped).toEqual(['audit']);
    expect(stub.statements.some((s) => /DROP SCHEMA/i.test(s))).toBe(true);
  });
});

describe('G0-39(n) a pool factory refuses a non-_test database under Vitest, before connecting', () => {
  it('G0-39(n): a db/client.ts pool built from a non-_test URL is refused; no pool is constructed', () => {
    const spy = spyOnPgConstructors();
    try {
      const settings = { ...testDatabase().app, database: 'ledger_dev' };
      expect(() => createRuntimePool({ settings, logger: h.logger, expectedRole: 'ledger_app' })).toThrow(TestDatabaseGuardError);
      expect(() => createOwnerPool({ settings: { ...testDatabase().migration, database: 'ledger_dev' }, logger: h.logger })).toThrow(TestDatabaseGuardError);
      expect(spy.poolCalls, 'a pool was constructed for a non-test database').toEqual([]);
    } finally {
      spy.restore();
    }
  });
});

describe('G0-39(q) the rebuild never lists a system schema (RP-04)', () => {
  it('G0-39(q): the schemas the rebuild would drop contain audit, intelligence, drizzle and gate_test and no public, information_schema or pg_* schema', async () => {
    const listed = await h.pools.owner.withClient((client) => listSchemasToDrop(client));
    for (const must of ['audit', 'intelligence', 'drizzle', 'gate_test']) expect(listed, must).toContain(must);
    expect(listed).not.toContain('public');
    expect(listed).not.toContain('information_schema');
    expect(listed.filter((n) => n.startsWith('pg_'))).toEqual([]);
    // Control (see g0-39-test-database-guard.test.ts): the owner does own pg_catalog, so the exclusion is needed.
    const owned = await h.ownerQuery<{ nspname: string }>(`SELECT nspname FROM pg_namespace WHERE nspowner = current_user::regrole AND nspname = 'pg_catalog'`);
    expect(owned.rowCount).toBe(1);
  });
});
