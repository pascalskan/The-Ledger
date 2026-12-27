/**
 * G2-07, G2-08, G2-197: the database rules. Spec: docs/backend/phases/PHASE-2-identity.md 3.12, and the "never" and
 * "once" marks of 3.2 to 3.7. Each rule is provoked as the OWNER, so that no grant answers first.
 */
import type pg from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded } from '../../support/latch.ts';
import { asOwner } from '../../support/phase1/db-outcome.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { identityRows, type IdentityRows } from '../../support/phase2/rows.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;
let rows: IdentityRows;
/** A cancelled invitation (never activated, its address released) and an archived account. */
let cancelled: string;
let archived: string;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  rows = await identityRows(h);
  cancelled = (await seedUser(h, { companyId: rows.companyId, role: 'pm', status: 'deactivated', everActivated: false })).userId;
  await h.ownerQuery('UPDATE identity.sign_in_addresses SET released_at = now() WHERE user_id = $1', [cancelled]);
  archived = (await seedUser(h, { companyId: rows.companyId, role: 'pm', status: 'deactivated' })).userId;
});
afterAll(async () => {
  await h?.close();
});

type Step = [sql: string, values?: unknown[]];

/** Runs the steps in one owner transaction that is rolled back; the answer of the last. Earlier steps must succeed. */
async function last(...steps: Step[]): Promise<{ ok: boolean; code?: string; constraint?: string }> {
  return h.ownerTransaction(async (client) => {
    for (const [sql, values] of steps.slice(0, -1)) await client.query(sql, values ?? []);
    const [sql, values] = steps.at(-1)!;
    try {
      await client.query(sql, values ?? []);
      return { ok: true };
    } catch (error) {
      const e = error as { code?: string; constraint?: string };
      return { ok: false, code: e.code, constraint: e.constraint };
    }
  });
}

const refusedBy = (constraint: string) => ({ ok: false, code: '23514', constraint });

/** The row each table's cases use. */
function target(table: string): [where: string, value: string] {
  const targets: Record<string, [string, string]> = {
    users: ['user_id', rows.pm.userId], sign_in_addresses: ['user_id', rows.pm.userId], address_history: ['change_id', rows.changeId],
    credentials: ['user_id', rows.ceo.userId], authenticators: ['user_id', rows.ceo.userId], recovery_codes: ['code_id', rows.codeId],
    sign_in_challenges: ['challenge_id', rows.challengeId], user_roles: ['user_id', rows.pm.userId], sessions: ['session_id', rows.sessionId],
    refresh_tokens: ['session_id', rows.sessionId], password_tokens: ['token_id', rows.tokenId],
  };
  return targets[table]!;
}

const ANOTHER_UUID = 'gen_random_uuid()';
const ANOTHER_TIME = "now() - interval '1 day'";
const ANOTHER_BYTES = "decode(md5(random()::text) || md5(random()::text), 'hex')";

/** Every "never" column of section 3, with an expression for another value. */
const NEVER: Array<[table: string, column: string, value: string]> = [
  ['users', 'user_id', ANOTHER_UUID], ['users', 'company_id', ANOTHER_UUID], ['users', 'created_by', ANOTHER_UUID], ['users', 'created_at', ANOTHER_TIME],
  ['sign_in_addresses', 'user_id', ANOTHER_UUID], ['sign_in_addresses', 'company_id', ANOTHER_UUID],
  ['address_history', 'change_id', ANOTHER_UUID], ['address_history', 'company_id', ANOTHER_UUID], ['address_history', 'user_id', ANOTHER_UUID],
  ['address_history', 'previous_email', "'x' || previous_email"], ['address_history', 'new_email', "'x' || new_email"],
  ['address_history', 'changed_by', ANOTHER_UUID], ['address_history', 'changed_at', ANOTHER_TIME],
  ['credentials', 'user_id', ANOTHER_UUID], ['credentials', 'company_id', ANOTHER_UUID],
  ['authenticators', 'user_id', ANOTHER_UUID], ['authenticators', 'company_id', ANOTHER_UUID],
  ['recovery_codes', 'code_id', ANOTHER_UUID], ['recovery_codes', 'company_id', ANOTHER_UUID], ['recovery_codes', 'user_id', ANOTHER_UUID],
  ['recovery_codes', 'code_hash', ANOTHER_BYTES], ['recovery_codes', 'created_at', ANOTHER_TIME],
  ['sign_in_challenges', 'challenge_id', ANOTHER_UUID], ['sign_in_challenges', 'company_id', ANOTHER_UUID], ['sign_in_challenges', 'user_id', ANOTHER_UUID],
  ['sign_in_challenges', 'token_hash', ANOTHER_BYTES], ['sign_in_challenges', 'password_set_at', ANOTHER_TIME], ['sign_in_challenges', 'method', "'email'"],
  ['sign_in_challenges', 'enrolled_at', ANOTHER_TIME], ['sign_in_challenges', 'password_checked_at', ANOTHER_TIME],
  ['sign_in_challenges', 'code_box', ANOTHER_BYTES], ['sign_in_challenges', 'code_nonce', ANOTHER_BYTES], ['sign_in_challenges', 'code_key_id', "'other'"],
  ['sign_in_challenges', 'created_at', ANOTHER_TIME], ['sign_in_challenges', 'expires_at', ANOTHER_TIME],
  ['user_roles', 'company_id', ANOTHER_UUID], ['user_roles', 'user_id', ANOTHER_UUID],
  ['sessions', 'session_id', ANOTHER_UUID], ['sessions', 'company_id', ANOTHER_UUID], ['sessions', 'user_id', ANOTHER_UUID],
  ['sessions', 'tenant_lifecycle_version', 'tenant_lifecycle_version + 1'], ['sessions', 'created_at', ANOTHER_TIME], ['sessions', 'absolute_expires_at', ANOTHER_TIME],
  ['refresh_tokens', 'token_id', ANOTHER_UUID], ['refresh_tokens', 'company_id', ANOTHER_UUID], ['refresh_tokens', 'session_id', ANOTHER_UUID],
  ['refresh_tokens', 'token_hash', ANOTHER_BYTES], ['refresh_tokens', 'issued_at', ANOTHER_TIME], ['refresh_tokens', 'expires_at', ANOTHER_TIME],
  ['password_tokens', 'token_id', ANOTHER_UUID], ['password_tokens', 'company_id', ANOTHER_UUID], ['password_tokens', 'user_id', ANOTHER_UUID],
  ['password_tokens', 'purpose', "'reset'"], ['password_tokens', 'token_hash', ANOTHER_BYTES], ['password_tokens', 'address_hash', ANOTHER_BYTES],
  ['password_tokens', 'created_at', ANOTHER_TIME], ['password_tokens', 'expires_at', ANOTHER_TIME],
];

/** Every "once" column: what gives it its value, and another. `activated_at` of the target already has one. */
const ONCE: Array<[table: string, column: string, first: string]> = [
  ['users', 'activated_at', ''],
  ['recovery_codes', 'used_at', 'used_at = now()'], ['recovery_codes', 'revoked_at', 'revoked_at = now()'],
  ['sign_in_challenges', 'ended_at', 'ended_at = now()'],
  ['sessions', 'revoked_at', "revoked_at = now(), revoke_reason = 'logout'"],
  ['sessions', 'revoke_reason', "revoked_at = now(), revoke_reason = 'logout'"],
  ['refresh_tokens', 'rotated_at', 'rotated_at = now()'],
  ['password_tokens', 'used_at', 'used_at = now()'], ['password_tokens', 'superseded_at', 'superseded_at = now()'],
];

const update = (table: string, set: string): Step => {
  const [where, value] = target(table);
  return [`UPDATE identity.${table} SET ${set} WHERE ${where} = $1`, [value]];
};

describe('G2-07 the column rules', () => {
  it.each(NEVER)('G2-07: identity_column_frozen: %s.%s never changes', async (table, column, value) => {
    await expect(last(update(table, `${column} = ${value}`))).resolves.toEqual(refusedBy('identity_column_frozen'));
  });

  it.each(ONCE)('G2-07: identity_column_once: %s.%s goes from NULL to a value and never back', async (table, column, first) => {
    const set = first === '' ? [] : [update(table, first)];
    // the first write is the control: it is accepted
    if (first !== '') await expect(last(update(table, first))).resolves.toEqual({ ok: true });
    const another = column === 'revoke_reason' ? "'revoke_all'" : ANOTHER_TIME;
    await expect(last(...set, update(table, `${column} = ${another}`))).resolves.toEqual(refusedBy('identity_column_once'));
    const cleared = table === 'sessions' ? 'revoked_at = NULL, revoke_reason = NULL' : `${column} = NULL`;
    await expect(last(...set, update(table, cleared))).resolves.toEqual(refusedBy('identity_column_once'));
  });

  it('G2-07: identity_column_once: sign_in_addresses.released_at', async () => {
    const at = (set: string) => asOwner(h, `UPDATE identity.sign_in_addresses SET released_at = ${set} WHERE user_id = $1`, [cancelled]);
    await expect(at(ANOTHER_TIME)).resolves.toMatchObject(refusedBy('identity_column_once'));
    await expect(at('NULL')).resolves.toMatchObject(refusedBy('identity_column_once'));
  });

  it('G2-07: sessions_replacement_right: the right is only ever withdrawn', async () => {
    const set = (value: boolean) => update('sessions', `may_replace_authenticator = ${value}`);
    await expect(last(set(true))).resolves.toEqual(refusedBy('sessions_replacement_right'));
    const companyId = rows.companyId;
    const sessionId = randomUUID();
    await h.ownerQuery(
      `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at, may_replace_authenticator)
       VALUES ($1, $2, $3, 1, now() + interval '1 day', true)`,
      [sessionId, companyId, rows.ceo.userId],
    );
    await expect(asOwner(h, 'UPDATE identity.sessions SET may_replace_authenticator = false WHERE session_id = $1', [sessionId])).resolves.toEqual({ ok: true });
  });
});

describe('G2-07 the user and address rules', () => {
  const user = (id: string, set: string) => asOwner(h, `UPDATE identity.users SET ${set} WHERE user_id = $1`, [id]);

  it.each([
    ["display_name = 'Other name'"], ["status = 'active', deactivated_at = NULL"], ['company_id = gen_random_uuid()'], ['updated_at = now()'], ["status = 'invited'"],
  ])('G2-07: users_deactivated_frozen: an archived user refuses %s', async (set) => {
    await expect(user(archived, set)).resolves.toMatchObject(refusedBy('users_deactivated_frozen'));
  });

  it('G2-07: users_deactivated_frozen: a valid reactivation that also changes another column is refused', async () => {
    const back = "status = 'invited', deactivated_at = NULL, updated_at = now(), display_name = 'Other name'";
    await expect(user(archived, back)).resolves.toMatchObject(refusedBy('users_deactivated_frozen'));
  });

  it('G2-07: deactivated to invited commits with activated_at set, and is refused without it', async () => {
    const back = "status = 'invited', deactivated_at = NULL, updated_at = now()";
    await expect(user(archived, back)).resolves.toEqual({ ok: true });
    await expect(user(cancelled, back)).resolves.toMatchObject(refusedBy('users_deactivated_frozen'));
  });

  it('G2-07: users_status_transition: active never becomes invited; the allowed moves are accepted', async () => {
    await expect(user(rows.pm.userId, "status = 'invited'")).resolves.toMatchObject(refusedBy('users_status_transition'));
    await expect(user(rows.pm.userId, "status = 'deactivated', deactivated_at = now()")).resolves.toEqual({ ok: true });
    await expect(user(rows.invited.userId, "status = 'active', activated_at = now()")).resolves.toEqual({ ok: true });
    await expect(user(rows.invited.userId, "status = 'deactivated', deactivated_at = now()")).resolves.toEqual({ ok: true });
  });

  it('G2-07: sign_in_addresses_email_frozen: the address changes only while the user is invited', async () => {
    const change = (id: string) => asOwner(h, "UPDATE identity.sign_in_addresses SET email = 'x' || email WHERE user_id = $1", [id]);
    await expect(change(rows.pm.userId)).resolves.toMatchObject(refusedBy('sign_in_addresses_email_frozen'));
    await expect(change(rows.invited.userId)).resolves.toEqual({ ok: true });
  });

  it('G2-07: sign_in_addresses_release: only the address of a cancelled invitation is released', async () => {
    const release = (id: string) => asOwner(h, 'UPDATE identity.sign_in_addresses SET released_at = now() WHERE user_id = $1', [id]);
    for (const id of [rows.pm.userId, rows.invited.userId, archived]) await expect(release(id)).resolves.toMatchObject(refusedBy('sign_in_addresses_release'));
    const never = await seedUser(h, { companyId: rows.companyId, role: 'pm', status: 'deactivated', everActivated: false });
    await expect(release(never.userId)).resolves.toEqual({ ok: true });
  });
});

describe('G2-07 identity_no_delete', () => {
  const KEPT = [
    'users', 'sign_in_addresses', 'address_history', 'credentials', 'authenticators', 'recovery_codes', 'sign_in_challenges', 'user_roles',
    'sessions', 'refresh_tokens', 'password_tokens', 'custom_roles', 'user_custom_roles', 'company_guards',
  ];

  // With CASCADE a child's trigger would answer for a missing one, so each table's own triggers are read as well.
  it.each(KEPT)('G2-07: identity.%s has its own BEFORE DELETE and BEFORE TRUNCATE triggers', async (table) => {
    const found = await h.ownerQuery<{ type: number; enabled: string; source: string }>(
      `SELECT t.tgtype::int AS type, t.tgenabled AS enabled, p.prosrc AS source FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
        WHERE t.tgrelid = ('identity.' || $1)::regclass AND NOT t.tgisinternal`,
      [table],
    );
    // tgtype bits: 2 BEFORE, 8 DELETE, 32 TRUNCATE
    const refusing = (event: number) =>
      found.rows.filter((t) => (t.type & 2) !== 0 && (t.type & event) !== 0 && t.enabled === 'O' && t.source.includes('identity_no_delete'));
    expect([refusing(8).length > 0, refusing(32).length > 0]).toEqual([true, true]);
  });

  it.each(KEPT)('G2-07: identity.%s refuses DELETE and TRUNCATE', async (table) => {
    // a row trigger answers only for a row
    expect((await h.ownerQuery(`SELECT 1 FROM identity.${table} LIMIT 1`)).rows).toHaveLength(1);
    await expect(asOwner(h, `DELETE FROM identity.${table}`)).resolves.toMatchObject(refusedBy('identity_no_delete'));
    // CASCADE, or a referenced table answers 0A000 before any trigger
    await expect(asOwner(h, `TRUNCATE identity.${table} CASCADE`)).resolves.toMatchObject(refusedBy('identity_no_delete'));
  });

  it('G2-07: the counters are not records and may be removed by the owner', async () => {
    await expect(asOwner(h, 'DELETE FROM identity.sign_in_attempts')).resolves.toEqual({ ok: true });
    await expect(asOwner(h, 'TRUNCATE identity.sign_in_attempts')).resolves.toEqual({ ok: true });
  });
});

// ---- G2-08, G2-197: the deferred rule, with real commits -----------------------------------------------------------

/** Runs the steps in one transaction of its own and commits. The steps must succeed; the answer is the COMMIT's. */
async function commit(...steps: Step[]): Promise<{ ok: boolean; code?: string; constraint?: string }> {
  return h.pools.owner.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      for (const [sql, values] of steps) await client.query(sql, values ?? []);
      try {
        await client.query('COMMIT');
        return { ok: true };
      } catch (error) {
        const e = error as { code?: string; constraint?: string };
        return { ok: false, code: e.code, constraint: e.constraint };
      }
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
  });
}

const demote = (userId: string): Step => ["UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [userId]];
const deactivate = (userId: string): Step => ["UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [userId]];

async function companyWith(...statuses: Array<'active' | 'invited'>): Promise<{ companyId: string; ceos: string[] }> {
  const companyId = await freshCompany(h, { users: false });
  const ceos: string[] = [];
  for (const status of statuses) ceos.push((await seedUser(h, { companyId, role: 'ceo', status })).userId);
  return { companyId, ceos };
}

describe('G2-08 users_last_active_ceo', () => {
  it.each([['demotes', demote], ['deactivates', deactivate]] as const)('G2-08: a transaction that %s the only active CEO fails at commit', async (_what, change) => {
    const alone = await companyWith('active');
    await expect(commit(change(alone.ceos[0]!))).resolves.toEqual(refusedBy('users_last_active_ceo'));
    const two = await companyWith('active', 'active');
    await expect(commit(change(two.ceos[0]!))).resolves.toEqual({ ok: true });
  });

  it('G2-08: an invited CEO does not count', async () => {
    const { ceos } = await companyWith('active', 'invited');
    await expect(commit(demote(ceos[0]!))).resolves.toEqual(refusedBy('users_last_active_ceo'));
  });

  it('G2-08: two transactions that each demote a different CEO, neither taking the guard: the second is refused', async () => {
    const { ceos } = await companyWith('active', 'active');
    // ledger_app's pool: the owner's has two connections, and the observer needs one
    await h.pools.app.withClient(async (first) => {
      await h.pools.app.withClient(async (second) => {
        const demoteOn = (client: pg.PoolClient, userId: string) => client.query(...(demote(userId) as [string, unknown[]]));
        try {
          await first.query('BEGIN');
          await second.query('BEGIN');
          await demoteOn(first, ceos[0]!);
          await demoteOn(second, ceos[1]!);
          // the first runs its deferred check now, and holds what the check locks
          await first.query('SET CONSTRAINTS ALL IMMEDIATE');
          const waiting = second.query('COMMIT').then(() => ({ ok: true as const }), (e: { code?: string; constraint?: string }) => ({ ok: false as const, code: e.code, constraint: e.constraint }));
          await waitForLockWaiters(h, 1);
          await first.query('COMMIT');
          await expect(bounded(waiting)).resolves.toEqual(refusedBy('users_last_active_ceo'));
        } finally {
          await first.query('ROLLBACK').catch(() => undefined);
          await second.query('ROLLBACK').catch(() => undefined);
        }
      });
    });
    const left = await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM identity.user_roles WHERE user_id = ANY($1::uuid[]) AND role = 'ceo'`, [ceos]);
    expect(left.rows[0]!.n).toBe(1);
  });
});

describe('G2-197 the replacement a script makes in one transaction', () => {
  /** A CEO as the script writes one: invited, `created_at` the transaction's time. */
  const newCeo = (companyId: string, createdBy: string | null): Step[] => {
    const id = randomUUID();
    return [
      ['INSERT INTO identity.users (user_id, company_id, display_name, created_by) VALUES ($1, $2, $3, $4)', [id, companyId, 'Gate recovery CEO', createdBy]],
      ["INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, 'ceo')", [companyId, id]],
      ['INSERT INTO identity.sign_in_addresses (user_id, company_id, email) VALUES ($1, $2, $3)', [id, companyId, `recovery.${randomBytes(6).toString('hex')}@gate.example.invalid`]],
    ];
  };

  it.each([['demotes', demote], ['archives', deactivate]] as const)('G2-197: with an invited CEO committed earlier, a unit that %s the last active CEO is still refused', async (_what, change) => {
    const { companyId, ceos } = await companyWith('active');
    await expect(commit(...newCeo(companyId, null))).resolves.toEqual({ ok: true });
    await expect(commit(change(ceos[0]!))).resolves.toEqual(refusedBy('users_last_active_ceo'));
    await expect(commit(...newCeo(companyId, ceos[0]!), change(ceos[0]!))).resolves.toEqual(refusedBy('users_last_active_ceo'));
    await expect(commit(...newCeo(companyId, null), change(ceos[0]!))).resolves.toEqual({ ok: true });
  });
});
