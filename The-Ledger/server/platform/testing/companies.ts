import type { DbPool } from "../db/client";

// Tests only. A row on the platform tables names a company that must exist in tenant.companies
// (PA-04), so a database test creates the companies it writes for, in its set-up.

/**
 * Inserts a company row for each ID, as the owner (no runtime role is involved). An ID that is
 * already there is left alone. Only the company row: no configuration or subscription.
 */
export async function seedCompanies(owner: DbPool, ...companyIds: string[]): Promise<void> {
  await owner.withClient((client) =>
    client.query(
      `INSERT INTO tenant.companies (company_id, name)
       SELECT id, 'Platform test company' FROM unnest($1::uuid[]) AS id
       ON CONFLICT (company_id) DO NOTHING`,
      [companyIds],
    ),
  );
}
