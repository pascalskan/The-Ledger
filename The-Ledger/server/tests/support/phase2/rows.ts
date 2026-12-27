/**
 * Owner-inserted rows for the database-rule tests (G2-07 to G2-10): one row in every identity table of one company,
 * and bare users that have no role, address or credential, so that a test's own insert is the only thing refused.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { Harness } from '../harness.ts';
import { freshCompany } from '../phase1/companies.ts';
import { seedUser, signInAs, type SeededUser } from '../users.ts';

export async function bareUser(h: Harness, companyId: string, status: 'invited' | 'active' = 'invited'): Promise<string> {
  const userId = randomUUID();
  await h.ownerQuery(
    `INSERT INTO identity.users (user_id, company_id, display_name, status, activated_at)
     VALUES ($1, $2, 'Gate bare user', $3::text, CASE WHEN $3::text = 'active' THEN now() END)`,
    [userId, companyId, status],
  );
  return userId;
}

export interface IdentityRows {
  readonly companyId: string;
  /** An active CEO with every dependent row below, and a password and authenticator. */
  readonly ceo: SeededUser;
  readonly pm: SeededUser;
  readonly invited: SeededUser;
  readonly sessionId: string;
  readonly challengeId: string;
  readonly tokenId: string;
  readonly changeId: string;
  readonly codeId: string;
  readonly customRoleId: string;
}

export async function identityRows(h: Harness): Promise<IdentityRows> {
  const companyId = await freshCompany(h, { users: false });
  const ceo = await seedUser(h, { companyId, role: 'ceo' });
  await seedUser(h, { companyId, role: 'ceo' });
  const pm = await seedUser(h, { companyId, role: 'pm' });
  const invited = await seedUser(h, { companyId, role: 'pm', status: 'invited' });
  const { sessionId } = await signInAs(h, ceo);
  const ids = { challengeId: randomUUID(), tokenId: randomUUID(), changeId: randomUUID(), codeId: randomUUID(), customRoleId: randomUUID() };
  await h.ownerQuery(
    `INSERT INTO identity.sign_in_challenges (challenge_id, company_id, user_id, token_hash, password_set_at, method, enrolled_at, password_checked_at, expires_at)
     VALUES ($1, $2, $3, $4, now(), 'app', now(), now(), now() + interval '5 minutes')`,
    [ids.challengeId, companyId, ceo.userId, randomBytes(32)],
  );
  await h.ownerQuery(
    `INSERT INTO identity.password_tokens (token_id, company_id, user_id, purpose, token_hash, address_hash, expires_at)
     VALUES ($1, $2, $3, 'two_factor', $4, $5, now() + interval '1 hour')`,
    [ids.tokenId, companyId, ceo.userId, randomBytes(32), randomBytes(32)],
  );
  await h.ownerQuery('INSERT INTO identity.address_history (change_id, company_id, user_id, previous_email, new_email) VALUES ($1, $2, $3, $4, $5)', [
    ids.changeId, companyId, ceo.userId, 'old.address@gate.example.invalid', 'new.address@gate.example.invalid',
  ]);
  await h.ownerQuery('INSERT INTO identity.recovery_codes (code_id, company_id, user_id, code_hash) VALUES ($1, $2, $3, $4)', [ids.codeId, companyId, ceo.userId, randomBytes(32)]);
  await h.ownerQuery(`INSERT INTO identity.custom_roles (custom_role_id, company_id, name) VALUES ($1, $2, 'Gate role')`, [ids.customRoleId, companyId]);
  await h.ownerQuery('INSERT INTO identity.user_custom_roles (company_id, user_id, custom_role_id) VALUES ($1, $2, $3)', [companyId, pm.userId, ids.customRoleId]);
  await h.ownerQuery(
    `INSERT INTO identity.sign_in_attempts (address_hash, purpose, failure_count, window_started_at) VALUES ($1, 'sign_in', 1, now())`,
    [randomBytes(32)],
  );
  return { companyId, ceo, pm, invited, sessionId, ...ids };
}
