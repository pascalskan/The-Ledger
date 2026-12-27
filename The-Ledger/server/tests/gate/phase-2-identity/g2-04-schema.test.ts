/**
 * G2-04 and G2-11 (the catalogue). Spec: docs/backend/phases/PHASE-2-identity.md 3.1 to 3.9, 3.12, and the names of
 * PHASE-1-tenant.md 3.1.10. The lists are typed from the specification, not from the migrations.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

/** type, nullable, default. `undefined` as the default: the specification states none either way. */
type Column = [type: string, nullable: boolean, fallback?: string | null];
const NEW_ID = 'gen_random_uuid()';
const NOW = 'now()';
const TZ = 'timestamp with time zone';
const id: Column = ['uuid', false, NEW_ID];
const uuid: Column = ['uuid', false, null];
const uuidN: Column = ['uuid', true, null];
const text: Column = ['text', false, null];
const textN: Column = ['text', true, null];
const bytes: Column = ['bytea', false, null];
const bytesN: Column = ['bytea', true, null];
const made: Column = [TZ, false, NOW];
const at: Column = [TZ, false, null];
const atN: Column = [TZ, true, null];
const times: Column = [`${TZ}[]`, false, `'{}'::${TZ}[]`];
const zero: Column = ['integer', false, '0'];

const TABLES: Record<string, Record<string, Column>> = {
  users: {
    user_id: id, company_id: uuid, display_name: text, status: ['text', false, "'invited'::text"], created_by: uuidN, created_at: made,
    activated_at: atN, deactivated_at: atN, updated_at: made,
  },
  sign_in_addresses: { user_id: uuid, company_id: uuid, email: text, released_at: atN },
  address_history: { change_id: id, company_id: uuid, user_id: uuid, previous_email: text, new_email: text, changed_by: uuidN, changed_at: made },
  credentials: {
    user_id: uuid, company_id: uuid, password_hash: textN, password_set_at: atN, reentry_count: zero, reentry_window_started_at: made,
    reentry_blocked_until: atN, email_code_sends: times, email_code_last_send_at: atN, email_code_failures: times, email_code_refunds: times,
  },
  authenticators: {
    user_id: uuid, company_id: uuid, secret_box: bytesN, secret_nonce: bytesN, key_id: textN, confirmed_at: atN, pending_box: bytesN,
    pending_nonce: bytesN, pending_key_id: textN, pending_created_at: atN, pending_from_recovery: ['boolean', true, null],
    changes_held_until: atN, last_used_step: ['bigint', true, null], recent_failures: times, updated_at: made,
  },
  recovery_codes: { code_id: id, company_id: uuid, user_id: uuid, code_hash: bytes, created_at: made, used_at: atN, revoked_at: atN },
  sign_in_challenges: {
    challenge_id: id, company_id: uuid, user_id: uuid, token_hash: bytes, password_set_at: at, method: text, enrolled_at: atN,
    password_checked_at: at, code_box: bytesN, code_nonce: bytesN, code_key_id: textN, created_at: made, expires_at: at,
    recovery_failures: zero, ended_at: atN,
  },
  user_roles: { company_id: uuid, user_id: uuid, role: text, updated_at: made },
  sessions: {
    session_id: id, company_id: uuid, user_id: uuid, tenant_lifecycle_version: ['integer', false, null], created_at: made,
    absolute_expires_at: at, may_replace_authenticator: ['boolean', false, 'false'], revoked_at: atN, revoke_reason: textN,
  },
  refresh_tokens: { token_id: id, company_id: uuid, session_id: uuid, token_hash: bytes, issued_at: made, expires_at: at, rotated_at: atN },
  password_tokens: {
    token_id: id, company_id: uuid, user_id: uuid, purpose: text, token_hash: bytes, address_hash: bytes, created_at: made,
    expires_at: at, used_at: atN, superseded_at: atN,
  },
  // 3.8 states the keys, the checks and which column is nullable; no default but the empty key list.
  custom_roles: {
    custom_role_id: ['uuid', false], company_id: uuid, name: ['text', false], description: ['text', true], permission_keys: ['text[]', false, "'{}'::text[]"],
    created_at: [TZ, false], updated_at: [TZ, false], archived_at: [TZ, true],
  },
  user_custom_roles: { company_id: uuid, user_id: uuid, custom_role_id: uuid, assigned_at: [TZ, false], removed_at: [TZ, true] },
  sign_in_attempts: { address_hash: bytes, purpose: text, failure_count: ['integer', false], window_started_at: at, blocked_until: atN },
  company_guards: { company_id: uuid, locked_at: made },
};

const USER_PAIR = 'FOREIGN KEY (company_id, user_id) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT';
const COMPANY = 'FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT';
const pair = (column: string) => `FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT`;

/** Primary keys, unique constraints and foreign keys, by the name pattern of Phase 1 3.1.10. */
const KEYS: Record<string, Record<string, string>> = {
  users: { users_pkey: 'PRIMARY KEY (user_id)', users_company_id_user_id_key: 'UNIQUE (company_id, user_id)', users_created_by_fkey: pair('created_by') },
  sign_in_addresses: { sign_in_addresses_pkey: 'PRIMARY KEY (user_id)', sign_in_addresses_user_id_fkey: USER_PAIR },
  address_history: { address_history_pkey: 'PRIMARY KEY (change_id)', address_history_user_id_fkey: USER_PAIR, address_history_changed_by_fkey: pair('changed_by') },
  credentials: { credentials_pkey: 'PRIMARY KEY (user_id)', credentials_user_id_fkey: USER_PAIR },
  authenticators: { authenticators_pkey: 'PRIMARY KEY (user_id)', authenticators_user_id_fkey: USER_PAIR },
  recovery_codes: { recovery_codes_pkey: 'PRIMARY KEY (code_id)', recovery_codes_user_id_code_hash_key: 'UNIQUE (user_id, code_hash)', recovery_codes_user_id_fkey: USER_PAIR },
  sign_in_challenges: { sign_in_challenges_pkey: 'PRIMARY KEY (challenge_id)', sign_in_challenges_token_hash_key: 'UNIQUE (token_hash)', sign_in_challenges_user_id_fkey: USER_PAIR },
  user_roles: { user_roles_pkey: 'PRIMARY KEY (user_id, role)', user_roles_user_id_fkey: USER_PAIR },
  sessions: { sessions_pkey: 'PRIMARY KEY (session_id)', sessions_company_id_session_id_key: 'UNIQUE (company_id, session_id)', sessions_user_id_fkey: USER_PAIR },
  refresh_tokens: {
    refresh_tokens_pkey: 'PRIMARY KEY (token_id)', refresh_tokens_token_hash_key: 'UNIQUE (token_hash)',
    refresh_tokens_session_id_fkey: 'FOREIGN KEY (company_id, session_id) REFERENCES identity.sessions(company_id, session_id) ON DELETE RESTRICT',
  },
  password_tokens: { password_tokens_pkey: 'PRIMARY KEY (token_id)', password_tokens_token_hash_key: 'UNIQUE (token_hash)', password_tokens_user_id_fkey: USER_PAIR },
  custom_roles: { custom_roles_pkey: 'PRIMARY KEY (custom_role_id)', custom_roles_company_id_custom_role_id_key: 'UNIQUE (company_id, custom_role_id)' },
  user_custom_roles: {
    user_custom_roles_user_id_fkey: USER_PAIR,
    user_custom_roles_custom_role_id_fkey: 'FOREIGN KEY (company_id, custom_role_id) REFERENCES identity.custom_roles(company_id, custom_role_id) ON DELETE RESTRICT',
  },
  sign_in_attempts: { sign_in_attempts_pkey: 'PRIMARY KEY (address_hash, purpose)' },
  company_guards: { company_guards_pkey: 'PRIMARY KEY (company_id)' },
};
// 3.1: every table but the counters names its company
for (const table of Object.keys(TABLES)) if (table !== 'sign_in_attempts') KEYS[table]![`${table}_company_id_fkey`] = COMPANY;

/** The CHECKs whose names the specification states or its pattern gives (one column each). */
const CHECKS: Record<string, string[]> = {
  users: ['users_display_name_check', 'users_status_check', 'users_deactivated_at_check', 'users_activated_at_check'],
  sign_in_addresses: ['sign_in_addresses_email_check'],
  address_history: ['address_history_previous_email_check', 'address_history_new_email_check'],
  credentials: [
    'credentials_password_hash_check', 'credentials_password_set_at_check', 'credentials_reentry_count_check',
    'credentials_email_code_sends_check', 'credentials_email_code_failures_check', 'credentials_email_code_refunds_check',
  ],
  authenticators: [
    'authenticators_secret_box_check', 'authenticators_secret_nonce_check', 'authenticators_pending_box_check',
    'authenticators_pending_nonce_check', 'authenticators_recent_failures_check',
  ],
  recovery_codes: ['recovery_codes_code_hash_check'],
  sign_in_challenges: ['sign_in_challenges_token_hash_check', 'sign_in_challenges_method_check', 'sign_in_challenges_enrolled_at_check'],
  user_roles: ['user_roles_role_check'],
  sessions: ['sessions_revoke_reason_check'],
  refresh_tokens: ['refresh_tokens_token_hash_check'],
  password_tokens: [
    'password_tokens_purpose_check', 'password_tokens_token_hash_check', 'password_tokens_address_hash_check',
    'password_tokens_ended_check', 'password_tokens_lifetime_check',
  ],
  custom_roles: ['custom_roles_name_check', 'custom_roles_description_check', 'custom_roles_permission_keys_check'],
  user_custom_roles: [],
  sign_in_attempts: ['sign_in_attempts_address_hash_check', 'sign_in_attempts_purpose_check', 'sign_in_attempts_failure_count_check'],
  company_guards: [],
};
/** CHECKs over several columns, which the specification describes and does not name: how many each table has. */
const UNNAMED_CHECKS: Record<string, number> = { authenticators: 2, sign_in_challenges: 1, sessions: 1 };

/** Indexes that back no constraint: the columns, uniqueness and predicate of section 3. A name only where it gives one. */
const INDEXES: Array<[table: string, unique: boolean, columns: string, predicate: string | null, name?: string]> = [
  ['users', false, 'company_id, created_at, user_id', null],
  ['sign_in_addresses', true, 'email', '(released_at IS NULL)', 'sign_in_addresses_email_key'],
  ['address_history', false, 'company_id, user_id, changed_at', null],
  ['user_roles', true, 'user_id', null, 'user_roles_one_role_key'],
  ['sessions', false, 'company_id, user_id, absolute_expires_at', '(revoked_at IS NULL)'],
  ['refresh_tokens', true, 'session_id', '(rotated_at IS NULL)'],
  ['password_tokens', true, 'user_id', "((purpose = ANY (ARRAY['invitation'::text, 'reset'::text])) AND (used_at IS NULL) AND (superseded_at IS NULL))", 'password_tokens_live_link_key'],
  ['password_tokens', false, 'user_id, expires_at', '((used_at IS NULL) AND (superseded_at IS NULL))'],
  ['sign_in_challenges', false, 'user_id, expires_at', '(ended_at IS NULL)'],
  ['user_custom_roles', true, 'user_id, custom_role_id', '(removed_at IS NULL)'],
];

describe('G2-04 the identity schema is section 3', () => {
  it('G2-04: exactly these tables, with no type of its own', async () => {
    const relations = await h.ownerQuery<{ name: string }>(
      `SELECT c.relkind::text || ':' || c.relname::text AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'identity' AND c.relkind <> 'i'`,
    );
    expect(relations.rows.map((r) => r.name).sort()).toEqual(Object.keys(TABLES).map((t) => `r:${t}`).sort());
    const types = await h.ownerQuery(`SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'identity' AND t.typtype IN ('e', 'd', 'r')`);
    expect(types.rows).toEqual([]);
  });

  it.each(Object.keys(TABLES))('G2-04: identity.%s has its columns, types, nullability and defaults', async (table) => {
    const found = await h.ownerQuery<{ name: string; type: string; nullable: boolean; fallback: string | null }>(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable, pg_get_expr(d.adbin, d.adrelid) AS fallback
         FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = to_regclass('identity.' || $1::text) AND a.attnum > 0 AND NOT a.attisdropped`,
      [table],
    );
    const expected = TABLES[table]!;
    const actual = Object.fromEntries(found.rows.map((c) => [c.name, expected[c.name]?.length === 2 ? [c.type, c.nullable] : [c.type, c.nullable, c.fallback]]));
    expect(actual).toEqual(expected);
  });

  it.each(Object.keys(TABLES))('G2-04: identity.%s has its keys and CHECKs under their names', async (table) => {
    const found = await h.ownerQuery<{ name: string; type: string; def: string }>(
      `SELECT conname AS name, contype AS type, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = to_regclass('identity.' || $1::text) AND contype IN ('p', 'u', 'f', 'c', 'x')`,
      [table],
    );
    expect(Object.fromEntries(found.rows.filter((c) => c.type !== 'c').map((c) => [c.name, c.def]))).toEqual(KEYS[table]);
    const checks = found.rows.filter((c) => c.type === 'c').map((c) => c.name);
    expect(CHECKS[table]!.filter((name) => !checks.includes(name)), 'missing').toEqual([]);
    const others = checks.filter((name) => !CHECKS[table]!.includes(name));
    expect(others, 'checks the specification does not name').toHaveLength(UNNAMED_CHECKS[table] ?? 0);
    expect(others.filter((name) => !name.startsWith(`${table}_`) || !name.endsWith('_check'))).toEqual([]);
  });

  it('G2-04: the indexes that back no constraint', async () => {
    const found = await h.ownerQuery<{ table: string; name: string; unique: boolean; columns: string; predicate: string | null }>(`
      SELECT t.relname AS table, i.relname AS name, x.indisunique AS unique, pg_get_expr(x.indpred, x.indrelid) AS predicate,
             (SELECT string_agg(a.attname, ', ' ORDER BY k.ord) FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k(num, ord)
                JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.num) AS columns
        FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class t ON t.oid = x.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = 'identity' AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.indexrelid AND c.conrelid = x.indrelid)`);
    const key = (table: string, columns: string) => `${table}(${columns})`;
    expect(found.rows.map((r) => key(r.table, r.columns)).sort()).toEqual(INDEXES.map(([table, , columns]) => key(table, columns)).sort());
    for (const [table, unique, columns, predicate, name] of INDEXES) {
      const index = found.rows.find((r) => key(r.table, r.columns) === key(table, columns))!;
      expect([key(table, columns), index.unique, index.predicate, name === undefined ? undefined : index.name]).toEqual([key(table, columns), unique, predicate, name]);
    }
  });
});

describe('G2-11 functions', () => {
  it('G2-11: no function of identity is SECURITY DEFINER, executable by PUBLIC, or calls set_config or SET', async () => {
    const functions = await h.ownerQuery<{ name: string; definer: boolean; open: boolean; source: string }>(`
      SELECT p.proname AS name, p.prosecdef AS definer, p.prosrc AS source,
             EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS open
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'identity'`);
    expect(functions.rows.length).toBeGreaterThan(0);
    for (const f of functions.rows) {
      const source = f.source.replace(/--.*$/gm, '');
      // `UPDATE ... SET` is not the SET command: only one that starts a statement counts.
      const calls = /\bset_config\s*\(/i.test(source) || /(?:^|;|\bBEGIN\b|\bTHEN\b|\bELSE\b|\bLOOP\b)\s*SET\s/i.test(source);
      expect([f.name, f.definer, f.open, calls]).toEqual([f.name, false, false, false]);
    }
  });
});
