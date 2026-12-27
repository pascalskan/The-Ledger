/** G2-09, G2-10. Spec: docs/backend/phases/PHASE-2-identity.md 3.2 to 3.9. Each bad row has a good twin. */
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asOwner } from '../../support/phase1/db-outcome.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { bareUser, identityRows, type IdentityRows } from '../../support/phase2/rows.ts';
import { gateApp } from '../../support/phase2/http.ts';
import { newUser } from '../../support/phase2/seed.ts';
import { FIXTURE_PASSWORD_HASH, signInAs } from '../../support/users.ts';

let h: Harness;
let rows: IdentityRows;
/** Another company, and a user of it with no other row. */
let other: string;
let stranger: string;
/** A user of `rows`' company with no other row. */
let bare: string;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  rows = await identityRows(h);
  other = await freshCompany(h, { users: false });
  stranger = await bareUser(h, other);
  bare = await bareUser(h, rows.companyId);
});
afterAll(async () => {
  await h?.close();
});

type Values = Record<string, unknown>;
const insert = (table: string, values: Values) =>
  asOwner(h, `INSERT INTO identity.${table} (${Object.keys(values).join(', ')}) VALUES (${Object.keys(values).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(values));

const later = (seconds: number): Date => new Date(Date.now() + seconds * 1000);
const address = (): string => `gate.${randomBytes(8).toString('hex')}@gate.example.invalid`;

/** A good row of each table, for the bare user unless a column says otherwise. */
const good: Record<string, () => Values> = {
  users: () => ({ company_id: rows.companyId, display_name: 'Gate user' }),
  sign_in_addresses: () => ({ user_id: bare, company_id: rows.companyId, email: address() }),
  credentials: () => ({ user_id: bare, company_id: rows.companyId, password_hash: FIXTURE_PASSWORD_HASH, password_set_at: new Date() }),
  authenticators: () => ({ user_id: bare, company_id: rows.companyId, secret_box: randomBytes(36), secret_nonce: randomBytes(12), key_id: 'gate1', confirmed_at: new Date() }),
  recovery_codes: () => ({ company_id: rows.companyId, user_id: bare, code_hash: randomBytes(32) }),
  sign_in_challenges: () => ({
    company_id: rows.companyId, user_id: bare, token_hash: randomBytes(32), password_set_at: new Date(), method: 'app', enrolled_at: new Date(),
    password_checked_at: new Date(), expires_at: later(300),
  }),
  user_roles: () => ({ company_id: rows.companyId, user_id: bare, role: 'pm' }),
  sessions: () => ({ company_id: rows.companyId, user_id: bare, tenant_lifecycle_version: 1, absolute_expires_at: later(3600) }),
  refresh_tokens: () => ({ company_id: rows.companyId, session_id: rows.sessionId, token_hash: randomBytes(32), expires_at: later(3600), rotated_at: new Date() }),
  password_tokens: () => ({ company_id: rows.companyId, user_id: bare, purpose: 'two_factor', token_hash: randomBytes(32), address_hash: randomBytes(32), expires_at: later(3600) }),
  custom_roles: () => ({ company_id: rows.companyId, name: 'Gate role two' }),
  address_history: () => ({ company_id: rows.companyId, user_id: bare, previous_email: address(), new_email: address() }),
  sign_in_attempts: () => ({ address_hash: randomBytes(32), purpose: 'sign_in', failure_count: 0, window_started_at: new Date() }),
};

const pending = (): Values => ({
  pending_box: randomBytes(36), pending_nonce: randomBytes(12), pending_key_id: 'gate1', pending_created_at: new Date(), pending_from_recovery: false,
});
const emailChallenge = (): Values => ({ method: 'email', enrolled_at: null, code_box: randomBytes(22), code_nonce: randomBytes(12), code_key_id: 'gate1' });

/** Changes to a good row that must be accepted: the twins of the refusals above. */
const ACCEPTED: Array<[string, string, () => Values]> = [
  ['address_history', 'two good addresses', () => ({})],
  ['authenticators', 'a pending secret beside the confirmed one', pending],
  ['sign_in_challenges', 'an email challenge with a full code', emailChallenge],
  ...[
    'logout', 'revoke_all', 'password_reset', 'role_changed', 'deactivated', 'reactivated', 'two_factor_changed', 'tenant_suspended',
    'tenant_terminated', 'token_reuse', 'session_limit',
  ].map((reason): [string, string, () => Values] => ['sessions', `the reason ${reason}`, () => ({ revoked_at: new Date(), revoke_reason: reason })]),
  ...['sign_in', 'reset', 'invitation', 'two_factor'].map(
    (purpose): [string, string, () => Values] => ['sign_in_attempts', `the purpose ${purpose}`, () => ({ purpose })],
  ),
];

/** table, what is wrong, the change to a good row, the constraint (a name, or a pattern where 3 names none). */
const CHECKS: Array<[string, string, () => Values, string | RegExp]> = [
  ['users', 'a padded name', () => ({ display_name: ' Gate ' }), 'users_display_name_check'],
  ['users', 'a name of 201 characters', () => ({ display_name: 'a'.repeat(201) }), 'users_display_name_check'],
  ['users', 'a name with a line separator', () => ({ display_name: 'a\u2028b' }), 'users_display_name_check'],
  ['users', 'an unknown status', () => ({ status: 'archived' }), 'users_status_check'],
  ['users', 'deactivated without deactivated_at', () => ({ status: 'deactivated' }), 'users_deactivated_at_check'],
  ['users', 'deactivated_at on an invited user', () => ({ deactivated_at: new Date() }), 'users_deactivated_at_check'],
  ['users', 'active without activated_at', () => ({ status: 'active' }), 'users_activated_at_check'],
  ['sign_in_addresses', 'an upper-case address', () => ({ email: 'Upper@gate.example.invalid' }), 'sign_in_addresses_email_check'],
  ['sign_in_addresses', 'a non-ASCII address', () => ({ email: 'zo\u00eb@gate.example.invalid' }), 'sign_in_addresses_email_check'],
  ['sign_in_addresses', 'an address with no dot in its domain', () => ({ email: 'a@b' }), 'sign_in_addresses_email_check'],
  ['credentials', 'a cost-10 hash', () => ({ password_hash: FIXTURE_PASSWORD_HASH.replace('$12$', '$10$') }), 'credentials_password_hash_check'],
  ['credentials', 'a hash without password_set_at', () => ({ password_set_at: null }), 'credentials_password_set_at_check'],
  ['credentials', 'a negative count', () => ({ reentry_count: -1 }), 'credentials_reentry_count_check'],
  ['credentials', '11 code sends', () => ({ email_code_sends: Array(11).fill(new Date()) }), 'credentials_email_code_sends_check'],
  ['credentials', '31 code failures', () => ({ email_code_failures: Array(31).fill(new Date()) }), 'credentials_email_code_failures_check'],
  ['credentials', '11 refunds', () => ({ email_code_refunds: Array(11).fill(new Date()) }), 'credentials_email_code_refunds_check'],
  ['authenticators', 'a secret without confirmed_at', () => ({ confirmed_at: null }), /^authenticators_.+_check$/],
  ['authenticators', 'confirmed_at without a secret', () => ({ secret_box: null }), /^authenticators_.+_check$/],
  ['authenticators', 'a half-filled pending secret', () => ({ pending_box: randomBytes(36) }), /^authenticators_.+_check$/],
  ['authenticators', 'a box of 35 bytes', () => ({ secret_box: randomBytes(35) }), 'authenticators_secret_box_check'],
  ['authenticators', 'a nonce of 11 bytes', () => ({ secret_nonce: randomBytes(11) }), 'authenticators_secret_nonce_check'],
  ['authenticators', '31 failure times', () => ({ recent_failures: Array(31).fill(new Date()) }), 'authenticators_recent_failures_check'],
  ['recovery_codes', 'a hash of 31 bytes', () => ({ code_hash: randomBytes(31) }), 'recovery_codes_code_hash_check'],
  ['sign_in_challenges', 'a token hash of 31 bytes', () => ({ token_hash: randomBytes(31) }), 'sign_in_challenges_token_hash_check'],
  ['sign_in_challenges', 'an app challenge without enrolled_at', () => ({ enrolled_at: null }), 'sign_in_challenges_enrolled_at_check'],
  ['sign_in_challenges', 'an app challenge with a code', () => ({ code_box: randomBytes(22), code_nonce: randomBytes(12), code_key_id: 'gate1' }), /^sign_in_challenges_.+_check$/],
  ['sign_in_challenges', 'an email challenge without a code', () => ({ method: 'email', enrolled_at: null }), /^sign_in_challenges_.+_check$/],
  ['users', 'an empty name', () => ({ display_name: '' }), 'users_display_name_check'],
  ['address_history', 'a previous address in capitals', () => ({ previous_email: 'Old@gate.example.invalid' }), 'address_history_previous_email_check'],
  ['address_history', 'a new address with no dot in its domain', () => ({ new_email: 'a@b' }), 'address_history_new_email_check'],
  ['sign_in_addresses', 'an address of 255 characters', () => ({ email: `${'a'.repeat(255 - '@gate.example.invalid'.length)}@gate.example.invalid` }), 'sign_in_addresses_email_check'],
  ['credentials', 'password_set_at without a hash', () => ({ password_hash: null }), 'credentials_password_set_at_check'],
  ['authenticators', 'a pending box of 35 bytes', () => ({ ...pending(), pending_box: randomBytes(35) }), 'authenticators_pending_box_check'],
  ['authenticators', 'a pending nonce of 11 bytes', () => ({ ...pending(), pending_nonce: randomBytes(11) }), 'authenticators_pending_nonce_check'],
  ['authenticators', 'a secret without its key_id', () => ({ key_id: null }), /^authenticators_.+_check$/],
  ['authenticators', 'a secret without its nonce', () => ({ secret_nonce: null }), /^authenticators_.+_check$/],
  ['authenticators', 'a pending secret without pending_from_recovery', () => ({ ...pending(), pending_from_recovery: null }), /^authenticators_.+_check$/],
  ['sign_in_challenges', 'an unknown method', () => ({ method: 'sms', enrolled_at: null }), 'sign_in_challenges_method_check'],
  ['sign_in_challenges', 'a partly filled e-mailed code', () => ({ method: 'email', enrolled_at: null, code_box: randomBytes(22), code_nonce: randomBytes(12) }), /^sign_in_challenges_.+_check$/],
  ['sign_in_challenges', 'an email challenge with enrolled_at', () => ({ ...emailChallenge(), enrolled_at: new Date() }), 'sign_in_challenges_enrolled_at_check'],
  ['user_roles', 'the role client', () => ({ role: 'client' }), 'user_roles_role_check'],
  ['sessions', 'an unknown reason', () => ({ revoked_at: new Date(), revoke_reason: 'other' }), 'sessions_revoke_reason_check'],
  ['sessions', 'a reason without revoked_at', () => ({ revoke_reason: 'logout' }), /^sessions_.+_check$/],
  ['sessions', 'revoked_at without a reason', () => ({ revoked_at: new Date() }), /^sessions_.+_check$/],
  ['refresh_tokens', 'a hash of 31 bytes', () => ({ token_hash: randomBytes(31) }), 'refresh_tokens_token_hash_check'],
  ['password_tokens', 'an unknown purpose', () => ({ purpose: 'other' }), 'password_tokens_purpose_check'],
  ['password_tokens', 'a token hash of 31 bytes', () => ({ token_hash: randomBytes(31) }), 'password_tokens_token_hash_check'],
  ['password_tokens', 'an address hash of 31 bytes', () => ({ address_hash: randomBytes(31) }), 'password_tokens_address_hash_check'],
  ['password_tokens', 'used and superseded', () => ({ used_at: new Date(), superseded_at: new Date() }), 'password_tokens_ended_check'],
  ['password_tokens', 'a life of 73 hours', () => ({ expires_at: later(73 * 3600) }), 'password_tokens_lifetime_check'],
  ['custom_roles', 'a padded name', () => ({ name: ' Role ' }), 'custom_roles_name_check'],
  ['custom_roles', 'a name of 101 characters', () => ({ name: 'a'.repeat(101) }), 'custom_roles_name_check'],
  ['custom_roles', 'a description of 501 characters', () => ({ description: 'a'.repeat(501) }), 'custom_roles_description_check'],
  ['custom_roles', 'a permission key in capitals', () => ({ permission_keys: ['Bad'] }), 'custom_roles_permission_keys_check'],
  ['sign_in_attempts', 'an address hash of 31 bytes', () => ({ address_hash: randomBytes(31) }), 'sign_in_attempts_address_hash_check'],
  ['sign_in_attempts', 'an unknown purpose', () => ({ purpose: 'other' }), 'sign_in_attempts_purpose_check'],
  ['sign_in_attempts', 'a negative count', () => ({ failure_count: -1 }), 'sign_in_attempts_failure_count_check'],
];

describe('G2-09 CHECK constraints', () => {
  it.each(Object.keys(good))('G2-09: the good row of %s is accepted (the twin of every case below)', async (table) => {
    await expect(insert(table, good[table]!())).resolves.toEqual({ ok: true });
  });

  it.each(CHECKS)('G2-09: %s refuses %s', async (table, _what, change, constraint) => {
    const outcome = await insert(table, { ...good[table]!(), ...change() });
    expect([outcome.ok, outcome.code]).toEqual([false, '23514']);
    if (typeof constraint === 'string') expect(outcome.constraint).toBe(constraint);
    else expect(outcome.constraint).toMatch(constraint);
  });

  it.each(ACCEPTED)('G2-09: %s accepts %s', async (table, _what, change) => {
    await expect(insert(table, { ...good[table]!(), ...change() })).resolves.toEqual({ ok: true });
  });

  it('G2-09: invited to active needs activated_at', async () => {
    const set = (assignments: string) => asOwner(h, `UPDATE identity.users SET ${assignments} WHERE user_id = $1`, [bare]);
    await expect(set("status = 'active'")).resolves.toMatchObject({ ok: false, code: '23514', constraint: 'users_activated_at_check' });
    await expect(set("status = 'active', activated_at = now()")).resolves.toEqual({ ok: true });
  });

  it('G2-09: 72 hours is accepted', async () => {
    await expect(
      asOwner(h, `INSERT INTO identity.password_tokens (company_id, user_id, purpose, token_hash, address_hash, expires_at)
                  VALUES ($1, $2, 'reset', $3, $4, now() + interval '72 hours')`, [rows.companyId, bare, randomBytes(32), randomBytes(32)]),
    ).resolves.toEqual({ ok: true });
  });
});

describe('G2-09 unique keys and indexes', () => {
  const duplicate = (name: string | RegExp) => ({ ok: false, code: '23505', constraint: typeof name === 'string' ? name : expect.stringMatching(name) });
  /** The first row, then the second, in one transaction. */
  const pair = (table: string, first: Values, second: Values) =>
    h.ownerTransaction(async (client) => {
      const sql = (v: Values) => `INSERT INTO identity.${table} (${Object.keys(v).join(', ')}) VALUES (${Object.keys(v).map((_, i) => `$${i + 1}`).join(', ')})`;
      await client.query(sql(first), Object.values(first));
      try {
        await client.query(sql(second), Object.values(second));
        return { ok: true };
      } catch (error) {
        const e = error as { code?: string; constraint?: string };
        return { ok: false, code: e.code, constraint: e.constraint };
      }
    });

  it('G2-09: a second role for a user', async () => {
    await expect(pair('user_roles', good.user_roles!(), { ...good.user_roles!(), role: 'worker' })).resolves.toEqual(duplicate('user_roles_one_role_key'));
  });

  it('G2-09: a second unreleased use of an address; a released one may be used again', async () => {
    const taken = (await h.ownerQuery<{ email: string }>('SELECT email FROM identity.sign_in_addresses WHERE user_id = $1', [rows.pm.userId])).rows[0]!.email;
    await expect(insert('sign_in_addresses', { ...good.sign_in_addresses!(), email: taken })).resolves.toMatchObject(duplicate('sign_in_addresses_email_key'));
    const gone = address();
    const user = await bareUser(h, rows.companyId);
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [user]);
    await h.ownerQuery('INSERT INTO identity.sign_in_addresses (user_id, company_id, email, released_at) VALUES ($1, $2, $3, now())', [user, rows.companyId, gone]);
    await expect(insert('sign_in_addresses', { ...good.sign_in_addresses!(), email: gone })).resolves.toEqual({ ok: true });
  });

  it('G2-09: two unrotated tokens in a session', async () => {
    await expect(insert('refresh_tokens', { ...good.refresh_tokens!(), rotated_at: null })).resolves.toMatchObject(duplicate(/^refresh_tokens_/));
  });

  it('G2-09: two live password links; two set-up tokens and two live challenges are accepted', async () => {
    const link = (purpose: string) => ({ ...good.password_tokens!(), token_hash: randomBytes(32), purpose });
    await expect(pair('password_tokens', link('invitation'), link('reset'))).resolves.toEqual(duplicate('password_tokens_live_link_key'));
    await expect(pair('password_tokens', link('two_factor'), link('two_factor'))).resolves.toEqual({ ok: true });
    await expect(pair('sign_in_challenges', good.sign_in_challenges!(), good.sign_in_challenges!())).resolves.toEqual({ ok: true });
  });

  it('G2-09: a repeated token hash, recovery code and live custom-role assignment', async () => {
    for (const [table, name] of [['refresh_tokens', 'refresh_tokens_token_hash_key'], ['password_tokens', 'password_tokens_token_hash_key'], ['sign_in_challenges', 'sign_in_challenges_token_hash_key']] as const) {
      const first = good[table]!();
      await expect(pair(table, first, { ...good[table]!(), token_hash: first.token_hash })).resolves.toEqual(duplicate(name));
    }
    const code = good.recovery_codes!();
    await expect(pair('recovery_codes', code, code)).resolves.toEqual(duplicate('recovery_codes_user_id_code_hash_key'));
    const assigned = { company_id: rows.companyId, user_id: bare, custom_role_id: rows.customRoleId };
    await expect(pair('user_custom_roles', assigned, assigned)).resolves.toEqual(duplicate(/^user_custom_roles_/));
  });
});

/** table, the column that names the other company's user (or row), the foreign key by the name pattern of Phase 1 3.1.10. */
const CROSS: Array<[string, string, string]> = [
  ['sign_in_addresses', 'user_id', 'sign_in_addresses_user_id_fkey'],
  ['credentials', 'user_id', 'credentials_user_id_fkey'],
  ['authenticators', 'user_id', 'authenticators_user_id_fkey'],
  ['recovery_codes', 'user_id', 'recovery_codes_user_id_fkey'],
  ['sign_in_challenges', 'user_id', 'sign_in_challenges_user_id_fkey'],
  ['user_roles', 'user_id', 'user_roles_user_id_fkey'],
  ['sessions', 'user_id', 'sessions_user_id_fkey'],
  ['password_tokens', 'user_id', 'password_tokens_user_id_fkey'],
  ['users', 'created_by', 'users_created_by_fkey'],
];

describe('G2-10 a child row names no user of another company', () => {
  const refused = (constraint: string) => ({ ok: false, code: '23503', constraint });

  it.each(CROSS)('G2-10: %s.%s', async (table, column, constraint) => {
    await expect(insert(table, { ...good[table]!(), [column]: stranger })).resolves.toMatchObject(refused(constraint));
    await expect(insert(table, { ...good[table]!(), [column]: bare })).resolves.toEqual({ ok: true });
  });

  it('G2-10: address_history, both columns', async () => {
    const row = () => ({ company_id: rows.companyId, user_id: bare, previous_email: address(), new_email: address() });
    await expect(insert('address_history', { ...row(), user_id: stranger })).resolves.toMatchObject(refused('address_history_user_id_fkey'));
    await expect(insert('address_history', { ...row(), changed_by: stranger })).resolves.toMatchObject(refused('address_history_changed_by_fkey'));
    await expect(insert('address_history', { ...row(), changed_by: rows.ceo.userId })).resolves.toEqual({ ok: true });
  });

  it('G2-10: refresh_tokens names a session of its own company', async () => {
    const theirs = randomUUID();
    await h.ownerQuery(`INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at) VALUES ($1, $2, $3, 1, now() + interval '1 hour')`, [theirs, other, stranger]);
    await expect(insert('refresh_tokens', { ...good.refresh_tokens!(), session_id: theirs })).resolves.toMatchObject(refused('refresh_tokens_session_id_fkey'));
    await expect(insert('refresh_tokens', good.refresh_tokens!())).resolves.toEqual({ ok: true });
  });

  it('G2-10: user_custom_roles, the user and the role', async () => {
    const theirRole = randomUUID();
    await h.ownerQuery(`INSERT INTO identity.custom_roles (custom_role_id, company_id, name) VALUES ($1, $2, 'Gate theirs')`, [theirRole, other]);
    const row = { company_id: rows.companyId, user_id: bare, custom_role_id: rows.customRoleId };
    await expect(insert('user_custom_roles', { ...row, user_id: stranger })).resolves.toMatchObject(refused('user_custom_roles_user_id_fkey'));
    await expect(insert('user_custom_roles', { ...row, custom_role_id: theirRole })).resolves.toMatchObject(refused('user_custom_roles_custom_role_id_fkey'));
    await expect(insert('user_custom_roles', row)).resolves.toEqual({ ok: true });
  });

  it('G2-10: tenant.configurations.updated_by names a user of its own company', async () => {
    const set = (userId: string) => asOwner(h, 'UPDATE tenant.configurations SET updated_by = $2 WHERE company_id = $1', [rows.companyId, userId]);
    await expect(set(stranger)).resolves.toMatchObject(refused('configurations_updated_by_fkey'));
    await expect(set(randomUUID())).resolves.toMatchObject(refused('configurations_updated_by_fkey'));
    await expect(set(bare)).resolves.toEqual({ ok: true });
  });
});

describe('G2-12 custom roles change no answer', () => {
  it('G2-12: custom roles and permission keys inserted for a worker change no answer of any route', async () => {
    const h = await createHarness();
    try {
      await h.fixtures();
      const gate = await gateApp(h);
      const worker = await newUser(h, 'worker');
      const { accessToken } = await signInAs(h, worker);
      const other = randomUUID();
      const auth = (path: string) => `/api/v1/auth${path}`;
      const routes: Array<['get' | 'post' | 'patch', string]> = [
        ['get', auth('/me')], ['get', auth('/me/two-factor')], ['post', auth('/me/two-factor/replace')], ['post', auth('/me/two-factor/recovery-codes')],
        ['get', auth('/users')], ['post', auth('/users')], ['get', auth(`/users/${other}`)], ['post', auth(`/users/${other}/role`)],
        ['post', auth(`/users/${other}/deactivate`)], ['get', auth(`/users/${other}/reactivation`)], ['post', auth(`/users/${other}/reactivate`)],
        ['post', auth(`/users/${other}/two-factor/reset`)], ['post', auth(`/users/${other}/sessions/revoke`)], ['post', auth(`/users/${other}/invitation`)],
        ['get', '/api/v1/tenant/configuration'], ['patch', '/api/v1/tenant/configuration'],
      ];
      const answers = async () => {
        const all: string[] = [];
        for (const [method, path] of routes) {
          const call = request(gate.app)[method](path).set('Authorization', `Bearer ${accessToken}`);
          const res = await (method === 'get' ? call : call.send({}));
          all.push(`${method} ${path} ${res.status} ${JSON.stringify(res.body, (key, value) => (key === 'requestId' ? undefined : value))}`);
        }
        return all;
      };
      const before = await answers();
      const role = randomUUID();
      await h.ownerQuery(
        `INSERT INTO identity.custom_roles (custom_role_id, company_id, name, permission_keys)
         VALUES ($1, $2, 'Gate everything', '{ceo,users_manage,users_view,configuration_update,configuration_view,sessions_revoke}')`,
        [role, worker.companyId]);
      await h.ownerQuery('INSERT INTO identity.user_custom_roles (company_id, user_id, custom_role_id) VALUES ($1, $2, $3)', [worker.companyId, worker.userId, role]);
      expect(await answers()).toEqual(before);
    } finally {
      await h.close();
    }
  });
});
