/**
 * What the rows of identity hold, for the "S" rule of 9.1 (read before and after, with the event, outbox and audit
 * counts), and the ageing of the counters, which a test does as the owner.
 */
import { createHash } from 'node:crypto';
import type { Harness } from '../harness.ts';

/** Every identity table with a `company_id`. */
export const COMPANY_TABLES = [
  'users', 'sign_in_addresses', 'address_history', 'credentials', 'authenticators', 'recovery_codes', 'sign_in_challenges',
  'user_roles', 'sessions', 'refresh_tokens', 'password_tokens', 'company_guards', 'custom_roles', 'user_custom_roles',
] as const;

export async function identityState(h: Harness, ...companyIds: string[]) {
  const rows: Record<string, string[]> = {};
  for (const table of COMPANY_TABLES) {
    const found = await h.ownerQuery<{ row: string }>(`SELECT t::text AS row FROM identity.${table} t WHERE company_id = ANY($1::uuid[]) ORDER BY 1`, [companyIds]);
    rows[table] = found.rows.map((r) => r.row);
  }
  // no company: the whole table
  rows.sign_in_attempts = (await h.ownerQuery<{ row: string }>('SELECT t::text AS row FROM identity.sign_in_attempts t ORDER BY 1')).rows.map((r) => r.row);
  const counts = await h.ownerQuery<{ audit: number; outbox: number; events: number }>(
    `SELECT (SELECT count(*) FROM audit.audit_entries)::int AS audit, (SELECT count(*) FROM intelligence.event_outbox)::int AS outbox,
            (SELECT count(*) FROM intelligence.event_log)::int AS events`,
  );
  return { rows, counts: counts.rows[0]! };
}

export type AttemptPurpose = 'sign_in' | 'reset' | 'invitation' | 'two_factor';

/** SHA-256 of the normalised address (3.9). The caller passes it normalised. */
export const addressHash = (email: string): Buffer => createHash('sha256').update(email, 'utf8').digest();

export async function attemptRow(h: Harness, email: string, purpose: AttemptPurpose = 'sign_in') {
  const found = await h.ownerQuery<{ failure_count: number; window_started_at: Date; blocked_until: Date | null }>(
    'SELECT failure_count, window_started_at, blocked_until FROM identity.sign_in_attempts WHERE address_hash = $1 AND purpose = $2',
    [addressHash(email), purpose],
  );
  return found.rows[0];
}

/** Writes a counter as it would stand with its window begun, and its block ending, so many seconds from the database's now. */
export async function setAttemptRow(
  h: Harness,
  email: string,
  purpose: AttemptPurpose,
  row: { count: number; windowStartedSecondsAgo: number; blockedForSeconds?: number },
): Promise<void> {
  await h.ownerQuery(
    `INSERT INTO identity.sign_in_attempts (address_hash, purpose, failure_count, window_started_at, blocked_until)
     VALUES ($1, $2, $3, clock_timestamp() - make_interval(secs => $4), clock_timestamp() + make_interval(secs => $5))
     ON CONFLICT (address_hash, purpose) DO UPDATE SET failure_count = excluded.failure_count,
       window_started_at = excluded.window_started_at, blocked_until = excluded.blocked_until`,
    [addressHash(email), purpose, row.count, row.windowStartedSecondsAgo, row.blockedForSeconds ?? null],
  );
}

/** A worker who signs in by the routes again has the last send aged (9.1). */
export async function ageEmailCodeSend(h: Harness, userId: string, seconds = 61): Promise<void> {
  await h.ownerQuery('UPDATE identity.credentials SET email_code_last_send_at = email_code_last_send_at - make_interval(secs => $2) WHERE user_id = $1', [userId, seconds]);
}
