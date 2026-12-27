/**
 * Users for the gate (Phase 2 specification 9.1, "Fixtures"; job H2). Written through the OWNER client: test set-up,
 * not a use case, so no audit entry and no event. Rows are never deleted. All data is synthetic.
 *
 * The authenticator secret is sealed here with `node:crypto`, as 4.13 describes it, and not with the platform's box:
 * the gate must not depend on what it tests.
 */
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Harness } from './harness.ts';
import { seededUserId } from './ids.ts';
import { platformToken, TEST_TWO_FACTOR_KEY, type PlatformRole } from './keys.ts';
import { forbidInLogs } from './log-capture.ts';

/** The password of every seeded user that has one. */
export const FIXTURE_PASSWORD = 'gate fixture password only';
/** bcrypt, cost 12, of `FIXTURE_PASSWORD`, computed once: the column's CHECK refuses a cheaper one. */
export const FIXTURE_PASSWORD_HASH = '$2b$12$9WvWRqxYe5i./Q1cYmKCXOq.qHLFYteKNeiCvRJCRlaKwGJSOaVw2';

/** The secret of every seeded authenticator: 20 bytes, made up, derived from a fixed label. */
export const fixtureTotpSecret = (): Buffer =>
  createHash('sha256').update('ledger gate authenticator secret: test value only').digest().subarray(0, 20);

export type UserStatus = 'invited' | 'active' | 'deactivated';

export interface SeedUserOptions {
  readonly companyId: string;
  readonly role: PlatformRole;
  /** Default `active`. */
  readonly status?: UserStatus;
  /** Default: a new UUID. */
  readonly userId?: string;
  /** Default: an address made from the user id, unique across the instance. */
  readonly email?: string;
  readonly displayName?: string;
  /** A usable password (`FIXTURE_PASSWORD`). Default: `active` users only. */
  readonly password?: boolean;
  /** A confirmed authenticator. Default: an `active` CEO or project manager (4.13). */
  readonly authenticator?: boolean;
  /**
   * For a `deactivated` user: `false` is a cancelled invitation (never activated). Default `true`, an archived
   * account. `active` users are always activated and `invited` ones never.
   */
  readonly everActivated?: boolean;
}

export interface SeededUser {
  readonly userId: string;
  readonly companyId: string;
  readonly role: PlatformRole;
  readonly status: UserStatus;
  readonly email: string;
  readonly displayName: string;
}

/** The user, role, address and guard row, and on request a credential and an authenticator, in one transaction. */
export async function seedUser(h: Harness, options: SeedUserOptions): Promise<SeededUser> {
  const { companyId, role, status = 'active' } = options;
  const userId = (options.userId ?? randomUUID()).toLowerCase();
  const email = options.email ?? `${role}.${userId.replaceAll('-', '')}@gate.example.invalid`;
  const displayName = options.displayName ?? `Gate ${role} ${userId.slice(0, 8)}`;
  const password = options.password ?? status === 'active';
  const authenticator = options.authenticator ?? (status === 'active' && role !== 'worker');
  const activated = status === 'active' || (status === 'deactivated' && (options.everActivated ?? true));
  for (const value of [email, displayName, FIXTURE_PASSWORD, FIXTURE_PASSWORD_HASH]) forbidInLogs(value);

  await h.pools.owner.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      await client.query(
        `INSERT INTO identity.users (user_id, company_id, display_name, status, activated_at, deactivated_at)
         VALUES ($1, $2, $3, $4::text, CASE WHEN $5::boolean THEN now() END, CASE WHEN $4::text = 'deactivated' THEN now() END)`,
        [userId, companyId, displayName, status, activated],
      );
      await client.query('INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)', [companyId, userId, role]);
      await client.query('INSERT INTO identity.sign_in_addresses (user_id, company_id, email) VALUES ($1, $2, $3)', [userId, companyId, email]);
      await client.query('INSERT INTO identity.company_guards (company_id) VALUES ($1) ON CONFLICT (company_id) DO NOTHING', [companyId]);
      if (password) {
        await client.query(
          'INSERT INTO identity.credentials (user_id, company_id, password_hash, password_set_at) VALUES ($1, $2, $3, now())',
          [userId, companyId, FIXTURE_PASSWORD_HASH],
        );
      }
      if (authenticator) {
        const sealed = sealForUser(userId, fixtureTotpSecret());
        await client.query(
          `INSERT INTO identity.authenticators (user_id, company_id, secret_box, secret_nonce, key_id, confirmed_at)
           VALUES ($1, $2, $3, $4, $5, now())`,
          [userId, companyId, sealed.box, sealed.nonce, TEST_TWO_FACTOR_KEY.id],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
  return { userId, companyId, role, status, email, displayName };
}

/** AES-256-GCM under the test key; `aad` is the user id in lower case; the box is the ciphertext, then the tag (4.13). */
function sealForUser(userId: string, secret: Buffer): { box: Buffer; nonce: Buffer } {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(TEST_TWO_FACTOR_KEY.text, 'base64url'), nonce);
  cipher.setAAD(Buffer.from(userId.toLowerCase(), 'utf8'));
  const box = Buffer.concat([cipher.update(secret), cipher.final(), cipher.getAuthTag()]);
  return { box, nonce };
}

/**
 * One active CEO, project manager and worker of the company, with the ids the token factories sign for
 * (`seededUserId`). A role that is already there is left as it is, so this is safe to run again.
 */
export async function seedCompanyUsers(h: Harness, companyId: string): Promise<void> {
  for (const role of ['ceo', 'pm', 'worker'] as const) {
    const userId = seededUserId(companyId, role);
    const found = await h.ownerQuery('SELECT 1 FROM identity.users WHERE user_id = $1', [userId]);
    if (found.rowCount === 0) await seedUser(h, { companyId, role, userId });
  }
}

export interface SignedIn {
  readonly sessionId: string;
  /** `<company id>.<32 random bytes>` (4.1); the database holds the SHA-256 of the bytes. */
  readonly refreshToken: string;
  readonly accessToken: string;
}

/** Past times are inserted, not updated (9.1). All in seconds from the database's now. */
export interface SessionOptions {
  /** How long ago the session and its token were made. Default 0. */
  readonly ageSeconds?: number;
  /** Default: 30 days less the age. */
  readonly sessionExpiresInSeconds?: number;
  /** Default: 7 days. */
  readonly tokenExpiresInSeconds?: number;
  /** Default: the company's. */
  readonly lifecycleVersion?: number;
  readonly mayReplaceAuthenticator?: boolean;
}

/**
 * A live session with its first refresh token, and an access token whose `sid` names it (9.1: a row about sessions
 * inserts one; no route gives a session from a password alone). The company's lifecycle version is copied. The times
 * are whole milliseconds, as the sessions the module makes are.
 */
export async function signInAs(h: Harness, user: SeededUser, options: SessionOptions = {}): Promise<SignedIn> {
  const age = options.ageSeconds ?? 0;
  const sessionLeft = options.sessionExpiresInSeconds ?? 30 * 86_400 - age;
  const sessionId = randomUUID();
  const random = randomBytes(32);
  const refreshToken = `${user.companyId}.${random.toString('base64url')}`;
  forbidInLogs(random.toString('base64url'));
  await h.pools.owner.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      const session = await client.query(
        `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, created_at, absolute_expires_at, may_replace_authenticator)
         SELECT $1::uuid, c.company_id, $3::uuid, coalesce($4::int, c.lifecycle_version), date_trunc('milliseconds', now()) - make_interval(secs => $5),
                date_trunc('milliseconds', now()) + make_interval(secs => $6), $7::boolean FROM tenant.companies c WHERE c.company_id = $2::uuid`,
        [sessionId, user.companyId, user.userId, options.lifecycleVersion ?? null, age, sessionLeft, options.mayReplaceAuthenticator ?? false],
      );
      if (session.rowCount !== 1) throw new Error(`gate: signInAs found no company ${user.companyId}`);
      await client.query(
        `INSERT INTO identity.refresh_tokens (company_id, session_id, token_hash, issued_at, expires_at)
         VALUES ($1, $2, $3, now() - make_interval(secs => $4), now() + make_interval(secs => $5))`,
        [user.companyId, sessionId, createHash('sha256').update(random).digest(), age, options.tokenExpiresInSeconds ?? 7 * 86_400],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
  const accessToken = platformToken(
    { userId: user.userId, companyId: user.companyId, role: user.role, email: user.email },
    { set: { sid: sessionId } },
  );
  return { sessionId, refreshToken, accessToken };
}
