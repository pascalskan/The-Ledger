/** G2-05, G2-06. Spec: docs/backend/phases/PHASE-2-identity.md 3.11. The grant table is typed from the specification. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

type Privilege = 'SELECT' | 'INSERT' | 'UPDATE';
const PRIVILEGES: readonly Privilege[] = ['SELECT', 'INSERT', 'UPDATE'];
/** `*` is every column; `-a,b` every column but those. */
type Grant = Partial<Record<Privilege, string>>;
interface Row {
  readonly runtime?: Grant;
  readonly app?: Grant;
  readonly worker?: Grant;
}

const TOKEN_INSERT = 'company_id,user_id,purpose,token_hash,address_hash,expires_at';
const MATRIX: Record<string, Row> = {
  users: { runtime: { SELECT: '*' }, app: { INSERT: 'user_id,company_id,display_name,created_by', UPDATE: 'status,activated_at,deactivated_at,updated_at' } },
  sign_in_addresses: { runtime: { SELECT: '*' }, app: { INSERT: 'user_id,company_id,email', UPDATE: 'email,released_at' } },
  address_history: { app: { SELECT: '*', INSERT: 'company_id,user_id,previous_email,new_email,changed_by' } },
  credentials: {
    app: {
      SELECT: '*', INSERT: 'user_id,company_id,password_hash,password_set_at',
      UPDATE: 'password_hash,password_set_at,reentry_count,reentry_window_started_at,reentry_blocked_until,email_code_sends,email_code_last_send_at,email_code_failures,email_code_refunds',
    },
  },
  authenticators: { app: { SELECT: '*', INSERT: 'user_id,company_id,pending_box,pending_nonce,pending_key_id,pending_created_at,pending_from_recovery', UPDATE: '-user_id,company_id' } },
  recovery_codes: { app: { SELECT: '*', INSERT: 'company_id,user_id,code_hash', UPDATE: 'used_at,revoked_at' } },
  sign_in_challenges: {
    app: {
      SELECT: '*', INSERT: 'challenge_id,company_id,user_id,token_hash,method,password_set_at,enrolled_at,password_checked_at,code_box,code_nonce,code_key_id,expires_at',
      UPDATE: 'recovery_failures,ended_at',
    },
  },
  user_roles: { runtime: { SELECT: '*' }, app: { INSERT: 'company_id,user_id,role', UPDATE: 'role,updated_at' } },
  sessions: {
    runtime: { SELECT: '*', UPDATE: 'revoked_at,revoke_reason' },
    app: { INSERT: 'session_id,company_id,user_id,tenant_lifecycle_version,absolute_expires_at,may_replace_authenticator', UPDATE: 'may_replace_authenticator' },
  },
  refresh_tokens: { app: { SELECT: '*', INSERT: 'company_id,session_id,token_hash,expires_at', UPDATE: 'rotated_at' } },
  password_tokens: {
    runtime: { SELECT: '-token_hash', UPDATE: 'superseded_at' },
    app: { SELECT: '*', UPDATE: 'used_at', INSERT: TOKEN_INSERT },
    worker: { INSERT: TOKEN_INSERT },
  },
  custom_roles: {},
  user_custom_roles: {},
  sign_in_attempts: { app: { SELECT: '*', INSERT: '*', UPDATE: '*' } },
  company_guards: { app: { SELECT: '*', INSERT: 'company_id', UPDATE: 'locked_at' } },
};

type Role = 'ledger_app' | 'ledger_worker';
const ROLES: readonly Role[] = ['ledger_app', 'ledger_worker'];

let columns: Array<{ table: string; column: string; type: string }>;
beforeAll(async () => {
  columns = (await h.ownerQuery<{ table: string; column: string; type: string }>(
    `SELECT c.relname AS table, a.attname AS column, format_type(a.atttypid, a.atttypmod) AS type FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r' JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'identity' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1, a.attnum`,
  )).rows;
});

const covers = (list: string | undefined, column: string): boolean =>
  list !== undefined && (list === '*' || (list.startsWith('-') ? !list.slice(1).split(',').includes(column) : list.split(',').includes(column)));

/** ledger_app and ledger_worker are members of ledger_runtime, so each holds its grants too. */
const granted = (role: Role, table: string, privilege: Privilege, column: string): boolean => {
  const row = MATRIX[table]!;
  return covers(row.runtime?.[privilege], column) || covers((role === 'ledger_app' ? row.app : row.worker)?.[privilege], column);
};

/** One statement that needs exactly that privilege on exactly that column, and touches no row. */
const statement = (table: string, column: string, type: string, privilege: Privilege): string =>
  privilege === 'SELECT' ? `SELECT ${column} FROM identity.${table} LIMIT 0`
  : privilege === 'UPDATE' ? `UPDATE identity.${table} SET ${column} = NULL WHERE false`
  : `INSERT INTO identity.${table} (${column}) SELECT NULL::${type} WHERE false`;

describe('G2-05 grants', () => {
  it('G2-05: the matrix names every identity table', () => {
    expect([...new Set(columns.map((c) => c.table))].sort()).toEqual(Object.keys(MATRIX).sort());
  });

  it.each(ROLES)('G2-05: the column privileges of %s are exactly the table of 3.11', async (role) => {
    const held = await h.ownerQuery<{ grant: string }>(
      `SELECT c.table_name || '.' || c.column_name || ' ' || p.privilege AS grant FROM information_schema.columns c,
              unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) AS p(privilege)
        WHERE c.table_schema = 'identity' AND has_column_privilege($1, format('identity.%I', c.table_name), c.column_name::text, p.privilege)`,
      [role],
    );
    const expected = columns.flatMap((c) => PRIVILEGES.filter((p) => granted(role, c.table, p, c.column)).map((p) => `${c.table}.${c.column} ${p}`));
    expect(held.rows.map((r) => r.grant).sort()).toEqual(expected.sort());
  });

  it.each(ROLES)('G2-05: as %s every granted statement runs and every other is refused with 42501', async (role) => {
    const wrong: string[] = [];
    let allowed = 0;
    let refused = 0;
    for (const { table, column, type } of columns) {
      for (const privilege of PRIVILEGES) {
        const sql = statement(table, column, type, privilege);
        const outcome = await asRole(h, role, sql);
        if (granted(role, table, privilege, column)) {
          allowed += 1;
          if (!outcome.ok) wrong.push(`refused: ${sql} (${outcome.code})`);
        } else {
          refused += 1;
          if (outcome.code !== '42501') wrong.push(`not refused: ${sql} (${outcome.code ?? 'ran'})`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(Math.min(allowed, refused)).toBeGreaterThan(0);
  });

  it('G2-05: the named cases', async () => {
    const refused: Array<[Role, string]> = [
      ...ROLES.flatMap((role): Array<[Role, string]> => [
        [role, 'UPDATE identity.users SET display_name = display_name WHERE false'],
        [role, 'SELECT * FROM identity.custom_roles LIMIT 0'],
        [role, 'SELECT * FROM identity.user_custom_roles LIMIT 0'],
      ]),
      ...['credentials', 'authenticators', 'recovery_codes', 'sign_in_challenges', 'refresh_tokens', 'sign_in_attempts', 'company_guards']
        .map((table): [Role, string] => ['ledger_worker', `SELECT * FROM identity.${table} LIMIT 0`]),
      ['ledger_worker', 'SELECT token_hash FROM identity.password_tokens LIMIT 0'],
      ['ledger_worker', 'UPDATE identity.password_tokens SET used_at = NULL WHERE false'],
    ];
    for (const [role, sql] of refused) expect([role, sql, (await asRole(h, role, sql)).code]).toEqual([role, sql, '42501']);
    // controls: the same roles may run the neighbouring statement
    expect((await asRole(h, 'ledger_worker', 'SELECT token_id, purpose FROM identity.password_tokens LIMIT 0')).ok).toBe(true);
    expect((await asRole(h, 'ledger_app', 'SELECT token_hash FROM identity.password_tokens LIMIT 0')).ok).toBe(true);
    expect((await asRole(h, 'ledger_app', 'UPDATE identity.users SET updated_at = updated_at WHERE false')).ok).toBe(true);
  });

  it('G2-05: PUBLIC holds nothing on the schema, its tables or their columns', async () => {
    const acl = await h.ownerQuery(
      `SELECT 'schema' AS object FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a WHERE n.nspname = 'identity' AND a.grantee = 0
       UNION ALL SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
        WHERE n.nspname = 'identity' AND c.relkind = 'r' AND a.grantee = 0
       UNION ALL SELECT c.relname || '.' || t.attname FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(t.attacl) a
        WHERE n.nspname = 'identity' AND a.grantee = 0`,
    );
    expect(acl.rows).toEqual([]);
  });
});

describe('G2-06 no removal', () => {
  it.each(ROLES)('G2-06: %s has no DELETE and no TRUNCATE on any identity table', async (role) => {
    const held = await h.ownerQuery(
      `SELECT c.relname, p.privilege FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, unnest(ARRAY['DELETE', 'TRUNCATE']) AS p(privilege)
        WHERE n.nspname = 'identity' AND c.relkind = 'r' AND has_table_privilege($1, c.oid, p.privilege)`,
      [role],
    );
    expect(held.rows).toEqual([]);
    for (const table of Object.keys(MATRIX)) {
      for (const sql of [`DELETE FROM identity.${table} WHERE false`, `TRUNCATE identity.${table}`]) {
        expect([sql, (await asRole(h, role, sql)).code]).toEqual([sql, '42501']);
      }
    }
  });
});
