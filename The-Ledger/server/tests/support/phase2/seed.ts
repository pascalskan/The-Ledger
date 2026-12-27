/**
 * Owner-inserted challenges, links and aged tokens (9.1: "past times are inserted, not updated"), the reading of
 * audit and event rows, and a lock that commits a change on release.
 */
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import { TEST_TWO_FACTOR_KEY } from '../keys.ts';
import { bounded, deferred } from '../latch.ts';
import { freshCompany } from '../phase1/companies.ts';
import { forbidInLogs } from '../log-capture.ts';
import { seedUser, type SeededUser, type SeedUserOptions, type SessionOptions, signInAs, type SignedIn } from '../users.ts';
import { addressHash, identityState } from './state.ts';

/** A company of its own with one user. */
export async function newUser(h: Harness, role: SeededUser['role'], options: Partial<SeedUserOptions> = {}): Promise<SeededUser> {
  const companyId = options.companyId ?? (await freshCompany(h, { users: false }));
  return seedUser(h, { ...options, companyId, role });
}

const sha256 = (input: Buffer): Buffer => createHash('sha256').update(input).digest();

/** A `SecretToken` (4.1) and the hash that is stored. */
export function secretToken(companyId: string): { token: string; hash: Buffer } {
  const random = randomBytes(32);
  forbidInLogs(random.toString('base64url'));
  return { token: `${companyId}.${random.toString('base64url')}`, hash: sha256(random) };
}

export interface ChallengeOptions {
  readonly method?: 'app' | 'email';
  /** Seconds since the password was compared, and so since the challenge was made. Default 0. */
  readonly ageSeconds?: number;
  /** Seconds from now to `expires_at`, negative for past. Default 300. */
  readonly expiresInSeconds?: number;
  /** For `email`: the code to seal. Default `123456`. */
  readonly code?: string;
  readonly keyId?: string;
}

export interface SeededChallenge {
  readonly challengeId: string;
  readonly token: string;
  readonly code: string;
}

/**
 * A live challenge as a right password makes one. `password_set_at` and the authenticator's `confirmed_at` are copied
 * inside SQL: a JavaScript date drops the microseconds, and the challenge would then be refused for that.
 */
export async function seedChallenge(h: Harness, user: SeededUser, options: ChallengeOptions = {}): Promise<SeededChallenge> {
  const method = options.method ?? (user.role === 'worker' ? 'email' : 'app');
  const challengeId = randomUUID();
  const { token, hash } = secretToken(user.companyId);
  const code = options.code ?? '123456';
  let box: Buffer | null = null;
  let nonce: Buffer | null = null;
  if (method === 'email') {
    nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(TEST_TWO_FACTOR_KEY.text, 'base64url'), nonce);
    cipher.setAAD(Buffer.from(`email-code:${challengeId}:${user.userId}`, 'utf8'));
    box = Buffer.concat([cipher.update(code, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  }
  const made = await h.ownerQuery(
    `INSERT INTO identity.sign_in_challenges
       (challenge_id, company_id, user_id, token_hash, method, password_set_at, enrolled_at, password_checked_at, code_box, code_nonce, code_key_id, created_at, expires_at)
     SELECT $1::uuid, c.company_id, c.user_id, $3::bytea, $4::text, c.password_set_at, CASE WHEN $4::text = 'app' THEN a.confirmed_at END,
            now() - make_interval(secs => $5), $6::bytea, $7::bytea, $8::text, now() - make_interval(secs => $5), now() + make_interval(secs => $9)
       FROM identity.credentials c LEFT JOIN identity.authenticators a USING (user_id) WHERE c.user_id = $2::uuid`,
    [challengeId, user.userId, hash, method, options.ageSeconds ?? 0, box, nonce, method === 'email' ? (options.keyId ?? TEST_TWO_FACTOR_KEY.id) : null, options.expiresInSeconds ?? 300],
  );
  expect(made.rowCount).toBe(1);
  return { challengeId, token, code };
}

export interface LinkOptions {
  readonly purpose?: 'invitation' | 'reset' | 'two_factor';
  readonly ageSeconds?: number;
  readonly expiresInSeconds?: number;
  /** The address the link was made for. Default: the user's. */
  readonly address?: string;
}

/** A link as the worker stores one: only the hashes. Returns the token. */
export async function seedLinkToken(h: Harness, user: SeededUser, options: LinkOptions = {}): Promise<string> {
  const { token, hash } = secretToken(user.companyId);
  const age = options.ageSeconds ?? 0;
  await h.ownerQuery(
    `INSERT INTO identity.password_tokens (company_id, user_id, purpose, token_hash, address_hash, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() - make_interval(secs => $6), now() + make_interval(secs => $7))`,
    [user.companyId, user.userId, options.purpose ?? 'two_factor', hash, addressHash(options.address ?? user.email), age, options.expiresInSeconds ?? 3600],
  );
  return token;
}

/** A session whose first token was rotated `seconds` ago, with its successor. `old` and `refreshToken` are cookie values. */
export async function rotatedAgo(h: Harness, user: SeededUser, seconds: number, options: SessionOptions = {}): Promise<SignedIn & { old: string }> {
  const session = await signInAs(h, user, { ...options, ageSeconds: seconds + 1 });
  const next = secretToken(user.companyId);
  await h.ownerQuery('UPDATE identity.refresh_tokens SET rotated_at = now() - make_interval(secs => $2) WHERE session_id = $1', [session.sessionId, seconds]);
  await h.ownerQuery(
    `INSERT INTO identity.refresh_tokens (company_id, session_id, token_hash, issued_at, expires_at)
     VALUES ($1, $2, $3, now() - make_interval(secs => $4), now() + interval '7 days')`,
    [user.companyId, session.sessionId, next.hash, seconds],
  );
  return { ...session, old: session.refreshToken, refreshToken: next.token };
}

export interface SessionRow {
  session_id: string;
  revoked: boolean;
  revoke_reason: string | null;
  may_replace_authenticator: boolean;
  tokens: number;
  unrotated: number;
}

export async function sessionsOf(h: Harness, userId: string): Promise<SessionRow[]> {
  const found = await h.ownerQuery<SessionRow>(
    `SELECT s.session_id, s.revoked_at IS NOT NULL AS revoked, s.revoke_reason, s.may_replace_authenticator,
            count(t.token_id)::int AS tokens, count(t.token_id) FILTER (WHERE t.rotated_at IS NULL)::int AS unrotated
       FROM identity.sessions s LEFT JOIN identity.refresh_tokens t USING (session_id) WHERE s.user_id = $1
      GROUP BY s.session_id ORDER BY s.created_at, s.session_id`,
    [userId],
  );
  return found.rows;
}

export const liveSessions = async (h: Harness, userId: string): Promise<string[]> =>
  (await sessionsOf(h, userId)).filter((s) => !s.revoked).map((s) => s.session_id);

export interface AuditRow {
  entry_type: string;
  actor_id: string | null;
  actor_role: string;
  source_object_type: string;
  source_object_id: string;
  previous_value: unknown;
  new_value: unknown;
  metadata: Record<string, unknown>;
}

export const auditOf = async (h: Harness, companyId: string): Promise<AuditRow[]> =>
  (await h.ownerQuery<AuditRow>(
    `SELECT entry_type, actor_id, actor_role, source_object_type, source_object_id, previous_value, new_value, metadata
       FROM audit.audit_entries WHERE company_id = $1 ORDER BY sequence_no`,
    [companyId],
  )).rows;

export interface EventRow {
  event_type: string;
  actor_id: string | null;
  source_object_type: string;
  source_object_id: string;
  payload: Record<string, unknown>;
}

export const eventsOf = async (h: Harness, companyId: string): Promise<EventRow[]> =>
  (await h.ownerQuery<EventRow>(
    `SELECT event_type, actor_id, source_object_type, source_object_id, payload FROM intelligence.event_outbox
      WHERE company_id = $1 ORDER BY created_at, event_type`,
    [companyId],
  )).rows;

export const entriesOf = async (h: Harness, companyId: string, type: string): Promise<AuditRow[]> =>
  (await auditOf(h, companyId)).filter((e) => e.entry_type === type);
export const eventsOfType = async (h: Harness, companyId: string, type: string): Promise<EventRow[]> =>
  (await eventsOf(h, companyId)).filter((e) => e.event_type === type);

/**
 * Locks with `lockSql` on one owner connection. `commit()` then runs the changes on it and commits, so that a request
 * seen waiting on the lock reads what was changed. `release()` rolls back. The owner pool has one connection left.
 */
export async function holdThenCommit(h: Harness, lockSql: string, values: unknown[]) {
  const held = deferred<void>();
  const decided = deferred<Array<[string, unknown[]]> | undefined>();
  const done = h.pools.owner.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      if ((await client.query(lockSql, values)).rowCount === 0) throw new Error('gate: the lock statement matched no row');
      held.resolve();
      const changes = await decided.promise;
      if (changes === undefined) return;
      for (const [sql, params] of changes) await client.query(sql, params);
      await client.query('COMMIT');
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
  });
  done.catch((error: unknown) => held.reject(error));
  await bounded(held.promise, undefined, 'taking the row lock');
  const end = async (changes?: Array<[string, unknown[]]>): Promise<void> => {
    if (!decided.settled) decided.resolve(changes);
    await done;
  };
  return { commit: (...changes: Array<[string, unknown[]]>) => end(changes), release: () => end() };
}

export const LOCK_USER = 'SELECT 1 FROM identity.users WHERE user_id = $1 FOR NO KEY UPDATE';
/**
 * The company guard and a user row together: for a hold under which the owner demotes a CEO. The routes that take the
 * guard would otherwise hold it while they wait for the user, and the owner's commit (`users_last_active_ceo` wants
 * the guard) would deadlock.
 */
export const LOCK_GUARD_AND_USER =
  'SELECT 1 FROM identity.company_guards g JOIN identity.users u USING (company_id) WHERE u.user_id = $1 FOR NO KEY UPDATE OF g, u';

/**
 * The "S" rule of 9.1: `work` writes nothing in these companies, and no audit, outbox or event row anywhere. With
 * `counted`, for a refusal that stays counted (4.5) or whose count is taken back, the address counters are left out.
 */
export async function writesNothing(
  h: Harness,
  companyIds: string[],
  work: () => Promise<void>,
  options: { counted?: boolean; actor?: string } = {},
): Promise<void> {
  const read = async () => {
    const state = await identityState(h, ...companyIds);
    if (options.counted) delete state.rows.sign_in_attempts;
    // 4.12: a password or code check may change the acting user's own counts and last step, and nothing else.
    for (const table of options.actor === undefined ? [] : ['credentials', 'authenticators']) {
      state.rows[table] = state.rows[table]!.filter((row) => !row.includes(options.actor!));
    }
    return state;
  };
  const before = await read();
  await work();
  expect(await read()).toEqual(before);
}

/** Another enrolled CEO's session, and the password and code of §4.12 for it. */
export async function ceoActor(h: Harness, companyId?: string) {
  const user = await newUser(h, 'ceo', companyId === undefined ? {} : { companyId });
  const { accessToken, sessionId } = await signInAs(h, user);
  return { user, token: accessToken, sessionId };
}

/** Recovery codes as they are stored (4.13): SHA-256 of the 16 base32 characters, without hyphens, upper-cased. */
export async function seedRecoveryCodes(h: Harness, user: SeededUser, count = 1): Promise<string[]> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const plain = Array.from(randomBytes(16), (byte) => alphabet[byte % 32]).join('');
    codes.push(plain.replace(/(.{4})(?=.)/g, '$1-'));
    await h.ownerQuery('INSERT INTO identity.recovery_codes (company_id, user_id, code_hash) VALUES ($1, $2, $3)', [
      user.companyId, user.userId, sha256(Buffer.from(plain, 'utf8')),
    ]);
  }
  return codes;
}

/** Past failure times of the app's code, so many seconds ago each. */
export async function setFailures(h: Harness, userId: string, secondsAgo: number[]): Promise<void> {
  await h.ownerQuery(
    `UPDATE identity.authenticators SET recent_failures = ARRAY(SELECT now() - make_interval(secs => s) FROM unnest($2::int[]) AS s) WHERE user_id = $1`,
    [userId, secondsAgo],
  );
}

export async function authenticatorRow(h: Harness, userId: string) {
  const found = await h.ownerQuery<{
    failures: number; confirmed: boolean; pending: boolean; secret_box: Buffer | null; secret_nonce: Buffer | null; key_id: string | null;
    held_seconds: number | null;
  }>(
    `SELECT cardinality(recent_failures) AS failures, confirmed_at IS NOT NULL AS confirmed, pending_box IS NOT NULL AS pending,
            secret_box, secret_nonce, key_id, extract(epoch FROM changes_held_until - now())::int AS held_seconds
       FROM identity.authenticators WHERE user_id = $1`,
    [userId],
  );
  return found.rows[0];
}

/** The e-mailed code records of 4.15, so many seconds ago each. Only the given ones are written. */
export async function setEmailRecords(
  h: Harness,
  userId: string,
  records: { sends?: number[]; failures?: number[]; refunds?: number[]; lastSend?: number },
): Promise<void> {
  const list = (column: string, ago: number[]) =>
    h.ownerQuery(`UPDATE identity.credentials SET ${column} = ARRAY(SELECT now() - make_interval(secs => s) FROM unnest($2::int[]) AS s) WHERE user_id = $1`, [userId, ago]);
  if (records.sends !== undefined) await list('email_code_sends', records.sends);
  if (records.failures !== undefined) await list('email_code_failures', records.failures);
  if (records.refunds !== undefined) await list('email_code_refunds', records.refunds);
  if (records.lastSend !== undefined) {
    await h.ownerQuery('UPDATE identity.credentials SET email_code_last_send_at = now() - make_interval(secs => $2) WHERE user_id = $1', [userId, records.lastSend]);
  }
}

export async function emailRecords(h: Harness, userId: string) {
  const found = await h.ownerQuery<{ sends: number; failures: number; refunds: number; sent_lately: boolean }>(
    `SELECT cardinality(email_code_sends) AS sends, cardinality(email_code_failures) AS failures, cardinality(email_code_refunds) AS refunds,
            coalesce(email_code_last_send_at > now() - interval '60 seconds', false) AS sent_lately
       FROM identity.credentials WHERE user_id = $1`,
    [userId],
  );
  return found.rows[0]!;
}

export async function challengesOf(h: Harness, userId: string) {
  return (await h.ownerQuery<{ challenge_id: string; ended: boolean }>(
    'SELECT challenge_id, ended_at IS NOT NULL AS ended FROM identity.sign_in_challenges WHERE user_id = $1 ORDER BY created_at, challenge_id',
    [userId],
  )).rows;
}

/** A second challenge for `user` holding the sealed code of `source`: the sealed columns cannot be updated. */
export async function copyChallengeBox(h: Harness, sourceId: string, user: SeededUser): Promise<string> {
  const { token, hash } = secretToken(user.companyId);
  const made = await h.ownerQuery(
    `INSERT INTO identity.sign_in_challenges
       (company_id, user_id, token_hash, method, password_set_at, password_checked_at, code_box, code_nonce, code_key_id, expires_at)
     SELECT c.company_id, c.user_id, $2, 'email', c.password_set_at, now(), s.code_box, s.code_nonce, s.code_key_id, now() + interval '5 minutes'
       FROM identity.sign_in_challenges s, identity.credentials c WHERE s.challenge_id = $1 AND c.user_id = $3`,
    [sourceId, hash, user.userId],
  );
  expect(made.rowCount).toBe(1);
  return token;
}
