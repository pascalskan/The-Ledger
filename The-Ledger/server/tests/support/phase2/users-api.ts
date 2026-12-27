/**
 * What the user-management, link and archive rows share: a CEO who can pass §4.12, the worker, and the rows read back.
 */
import { expect } from 'vitest';
import type { Harness, TestWorker } from '../harness.ts';
import { runUntilIdle } from '../outbox-helpers.ts';
import { signInAs, FIXTURE_PASSWORD, type SeededUser } from '../users.ts';
import type { Gate } from './http.ts';
import { newUser } from './seed.ts';
import { addressHash } from './state.ts';

export interface Ceo {
  readonly user: SeededUser;
  readonly companyId: string;
  readonly token: string;
  readonly sessionId: string;
}

/** An active, enrolled CEO with a session: of a new company, or of the given one. */
export async function aCeo(h: Harness, companyId?: string): Promise<Ceo> {
  const user = await newUser(h, 'ceo', companyId === undefined ? {} : { companyId });
  const { accessToken, sessionId } = await signInAs(h, user);
  return { user, companyId: user.companyId, token: accessToken, sessionId };
}

/** The password and current code of §4.12. A code works once: move the clock on after each action that used one. */
export const again = (gate: Gate, password: string = FIXTURE_PASSWORD): { currentPassword: string; code: string } => ({
  currentPassword: password,
  code: gate.code(),
});

/** Runs the worker until none of the company's events is waiting. */
export async function deliver(h: Harness, w: TestWorker, companyId: string): Promise<void> {
  const open = await h.ownerQuery<{ event_id: string }>(
    `SELECT event_id FROM intelligence.event_outbox WHERE company_id = $1 AND status IN ('pending','failed')`,
    [companyId],
  );
  await runUntilIdle([w], h, open.rows.map((r) => r.event_id));
}

export async function userRow(h: Harness, userId: string) {
  const found = await h.ownerQuery<{
    status: string; role: string; display_name: string; activated_at: Date | null; deactivated_at: Date | null;
    released: boolean; email: string; password_hash: string | null; password_set_at: Date | null;
  }>(
    `SELECT u.status, r.role, u.display_name, u.activated_at, u.deactivated_at, a.released_at IS NOT NULL AS released, a.email,
            c.password_hash, c.password_set_at
       FROM identity.users u JOIN identity.user_roles r USING (user_id) JOIN identity.sign_in_addresses a USING (user_id)
       LEFT JOIN identity.credentials c USING (user_id) WHERE u.user_id = $1`,
    [userId],
  );
  return found.rows[0]!;
}

export interface TokenRow {
  purpose: string;
  used: boolean;
  superseded: boolean;
  /** Whole hours between the token's making and its expiry. */
  hours: number;
}

export const tokensOf = async (h: Harness, userId: string): Promise<TokenRow[]> =>
  (await h.ownerQuery<TokenRow>(
    `SELECT purpose, used_at IS NOT NULL AS used, superseded_at IS NOT NULL AS superseded,
            round(extract(epoch FROM expires_at - created_at) / 3600)::int AS hours
       FROM identity.password_tokens WHERE user_id = $1 ORDER BY created_at, token_id`,
    [userId],
  )).rows;

/** The user row of a newly created or listed user, as 6.2 shows it: exactly these keys. */
export const USER_KEYS = [
  'activatedAt', 'canReactivate', 'createdAt', 'deactivatedAt', 'displayName', 'email', 'role', 'status', 'twoFactorEnabled', 'userId',
] as const;

export const expectUserShape = (data: object): void => expect(Object.keys(data).sort()).toEqual([...USER_KEYS]);

export const resetBlockSeconds = async (h: Harness, email: string): Promise<void> => {
  await h.ownerQuery(
    `UPDATE identity.sign_in_attempts SET blocked_until = clock_timestamp() - interval '1 second' WHERE address_hash = $1 AND purpose = 'reset'`,
    [addressHash(email)],
  );
};
