/**
 * Companies for the gate (spec 9.1, job D1). Written through the OWNER client: test set-up, not a use case, so no
 * audit entry and no event. Rows are never deleted (spec 3.6) and survive from one gate file to the next, so
 * everything here is safe to run again.
 *
 * The shared companies A, B (real) and D (demo) stay `active` for the whole run. A test that changes a lifecycle
 * seeds its own company.
 */
import { randomUUID } from 'node:crypto';
import type { Harness } from './harness.ts';
import { forbidInLogs } from './log-capture.ts';
import { issuedGateIds, seededClientId, seededUserId, syntheticEmail } from './ids.ts';
import { platformToken, portalToken, type PlatformRole } from './keys.ts';
import { seedCompanyUsers } from './users.ts';

interface SeedCompanyOptions {
  /** Default: a new UUID. */
  readonly id?: string;
  readonly name: string;
  readonly isDemo?: boolean;
  /** A plan code. Default `standard`. */
  readonly plan?: string;
  /** The CEO, project manager and worker of `seedCompanyUsers`. Default true. */
  readonly users?: boolean;
}

/**
 * The company with its configuration and subscription, `active`, in one transaction, then its users. If the id already exists its
 * rows are left as they are, and it throws unless the company is `active` and matches `isDemo` (and `plan`, if given).
 */
export async function seedCompany(h: Harness, options: SeedCompanyOptions): Promise<string> {
  forbidInLogs(options.name);
  const id = options.id ?? randomUUID();
  const isDemo = options.isDemo ?? false;
  const plan = options.plan ?? 'standard';
  await h.pools.owner.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      await client.query(
        'INSERT INTO tenant.companies (company_id, name, is_demo) VALUES ($1, $2, $3) ON CONFLICT (company_id) DO NOTHING',
        [id, options.name, isDemo],
      );
      const company = (await client.query<{ status: string; is_demo: boolean }>('SELECT status, is_demo FROM tenant.companies WHERE company_id = $1', [id])).rows[0]!;
      if (company.status !== 'active') throw new Error(`gate: seedCompany found company ${id} ${company.status}, not active; an earlier test changed a shared company`);
      if (company.is_demo !== isDemo) throw new Error(`gate: seedCompany found company ${id} with is_demo = ${company.is_demo}`);
      await client.query(
        'INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1::uuid, plan_id FROM tenant.plans WHERE code = $2 ON CONFLICT (company_id) DO NOTHING',
        [id, plan],
      );
      const found = (await client.query<{ code: string }>(
        'SELECT p.code FROM tenant.subscriptions s JOIN tenant.plans p USING (plan_id) WHERE s.company_id = $1',
        [id],
      )).rows[0];
      if (found === undefined) throw new Error(`gate: seedCompany found no plan "${plan}"`);
      if (options.plan !== undefined && found.code !== options.plan) throw new Error(`gate: seedCompany found company ${id} on plan "${found.code}", not "${options.plan}"`);
      await client.query(
        `INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, $2, 'GBP') ON CONFLICT (company_id) DO NOTHING`,
        [id, options.name],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
  if (options.users ?? true) await seedCompanyUsers(h, id);
  return id;
}

/**
 * The fixture step every gate file runs (registered in `harness.ts`): A, B and D of the harness, and of every other
 * set the file took with `gateIds()` before `fixtures()` ran (G0-20 to G0-26 does).
 */
export async function seedSharedCompanies(h: Harness): Promise<void> {
  for (const ids of issuedGateIds()) {
    await seedCompany(h, { id: ids.companyA, name: 'Gate Company A' });
    await seedCompany(h, { id: ids.companyB, name: 'Gate Company B' });
    await seedCompany(h, { id: ids.companyD, name: 'Gate Demo Company D', isDemo: true });
  }
}

/** The extra plans of spec 9.1. Not part of the fixture step: a test that needs them calls this. */
export async function ensureGatePlans(h: Harness): Promise<void> {
  await h.ownerQuery(
    `INSERT INTO tenant.plans (code, name, is_active) VALUES ('gate_plan_alt', 'Gate alternative', true), ('gate_plan_inactive', 'Gate inactive', false)
     ON CONFLICT (code) DO NOTHING`,
  );
}

export interface CompanyTokens {
  ceo(): string;
  pm(): string;
  worker(): string;
  portal(): string;
}

/**
 * Token factories for one company (spec 9.1). Every call signs a new token for the same user of that role: the seeded
 * one (`seededUserId`), with the role's fixed `sid` of the authority stub.
 */
export function companyTokens(companyId: string): CompanyTokens {
  const platform = (role: PlatformRole): (() => string) => {
    const userId = seededUserId(companyId, role);
    const email = syntheticEmail(role);
    return () => platformToken({ userId, companyId, role, email });
  };
  const portalAccountId = randomUUID();
  const clientId = seededClientId(portalAccountId);
  return {
    ceo: platform('ceo'),
    pm: platform('pm'),
    worker: platform('worker'),
    portal: () => portalToken({ portalAccountId, companyId, clientId }),
  };
}
