/**
 * A fresh company for the tests that change one (spec 9.1: a test that changes a lifecycle never uses a shared
 * company): `seedCompany`, then the transition to the asked-for state, so a suspended or terminated company has
 * `lifecycle_version` 2 as a real one would. Test set-up only: no audit entry, no event.
 */
import { randomUUID } from 'node:crypto';
import { seedCompany } from '../companies.ts';
import type { Harness } from '../harness.ts';

interface FreshCompanyOptions {
  readonly status?: 'active' | 'suspended' | 'terminated';
  /** Also a subscription to `standard` and a configuration. Default true. */
  readonly complete?: boolean;
  /** With `complete`: the three seeded users. Default true. */
  readonly users?: boolean;
}

export async function freshCompany(h: Harness, options: FreshCompanyOptions = {}): Promise<string> {
  const id = randomUUID();
  const name = `Gate company ${id.slice(0, 8)}`;
  if (options.complete ?? true) await seedCompany(h, { id, name, users: options.users ?? true });
  else await h.ownerQuery('INSERT INTO tenant.companies (company_id, name) VALUES ($1, $2)', [id, name]);
  const status = options.status ?? 'active';
  if (status !== 'active') {
    await h.ownerQuery(
      `UPDATE tenant.companies SET status = $2, lifecycle_version = 2, status_changed_at = clock_timestamp(),
              terminated_at = CASE WHEN $3::boolean THEN clock_timestamp() END
        WHERE company_id = $1`,
      [id, status, status === 'terminated'],
    );
  }
  return id;
}
