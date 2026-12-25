/**
 * A fresh company written by the OWNER, for the database-rule tests (spec 9.1: a test that changes a lifecycle
 * never uses a shared company). Test set-up only: no audit entry, no event. Job D1's `seedCompany` replaces it.
 */
import { randomUUID } from 'node:crypto';
import type { Harness } from '../harness.ts';

export interface FreshCompanyOptions {
  readonly status?: 'active' | 'suspended' | 'terminated';
  readonly isDemo?: boolean;
  /** Also a subscription to `standard` and a configuration. Default true. */
  readonly complete?: boolean;
}

export async function freshCompany(h: Harness, options: FreshCompanyOptions = {}): Promise<string> {
  const id = randomUUID();
  const status = options.status ?? 'active';
  await h.ownerQuery(
    `INSERT INTO tenant.companies (company_id, name, is_demo, status, terminated_at)
     VALUES ($1, $2, $3, $4, CASE WHEN $5::boolean THEN now() END)`,
    [id, `Gate company ${id.slice(0, 8)}`, options.isDemo ?? false, status, status === 'terminated'],
  );
  if (options.complete ?? true) {
    const sub = await h.ownerQuery(
      `INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1::uuid, plan_id FROM tenant.plans WHERE code = 'standard'`,
      [id],
    );
    if (sub.rowCount !== 1) throw new Error('gate: the seeded plan "standard" is missing');
    await h.ownerQuery(`INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, 'Gate Ltd', 'GBP')`, [id]);
  }
  return id;
}
