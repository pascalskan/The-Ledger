import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type TestPools } from "../../../platform/testing/index";

// The portal tables, their keys, checks, triggers and grants (Phase 6a spec §3.1, §3.2, §3.5),
// asked of the database itself. The staff, clients and sites the keys point at are made with
// triggers off: their own rules are not under test.

let pools: TestPools;
let company: Company;
beforeAll(async () => {
  pools = createTestPools();
  company = await seedCompany();
});
afterAll(async () => {
  await pools.end();
});

type Role = "app" | "worker" | "owner";

async function rows<T = Record<string, unknown>>(text: string, values: unknown[] = [], role: Role = "owner"): Promise<T[]> {
  return pools[role].withClient(async (client) => (await client.query(text, values)).rows as T[]);
}

/** "accepted", or the SQLSTATE and the constraint that refused. */
async function attempt(text: string, values: unknown[] = [], role: Role = "owner"): Promise<string> {
  try {
    await rows(text, values, role);
    return "accepted";
  } catch (error) {
    const found = ((error as { cause?: unknown }).cause ?? error) as { code?: string; constraint?: string };
    return found.constraint === undefined ? String(found.code) : `${found.code} ${found.constraint}`;
  }
}

interface Company {
  readonly id: string;
  readonly userId: string;
  readonly clientId: string;
  readonly siteId: string;
  readonly otherSiteId: string;
}

async function seeded(text: string, values: unknown[]): Promise<void> {
  await pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });
}

async function seedClient(companyId: string, userId: string): Promise<{ clientId: string; siteId: string }> {
  const [clientId, siteId] = [randomUUID(), randomUUID()];
  await seeded("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'Acme', $3)", [
    companyId,
    clientId,
    userId,
  ]);
  await seeded(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city,
       address_postcode, address_country, site_type, created_by)
     VALUES ($1, $2, $3, 'Yard', '1 Road', 'Leeds', 'LS1 1AA', 'GB', 'office', $4)`,
    [companyId, siteId, clientId, userId],
  );
  return { clientId, siteId };
}

async function seedCompany(): Promise<Company> {
  const [id, userId] = [randomUUID(), randomUUID()];
  await seedCompanies(pools.owner, id);
  await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [id, userId]);
  const first = await seedClient(id, userId);
  const second = await seedClient(id, userId);
  return { id, userId, clientId: first.clientId, siteId: first.siteId, otherSiteId: second.siteId };
}

const address = () => `${randomUUID()}@example.com`;

async function account(of: Company, clientId: string, email = address()): Promise<string> {
  const [row] = await rows<{ account_id: string }>(
    `INSERT INTO portal.accounts (company_id, client_id, email, contact_name, created_by)
     VALUES ($1, $2, $3, 'Bea', $4) RETURNING account_id`,
    [of.id, clientId, email, of.userId],
    "app",
  );
  return row.account_id;
}

const NEW_ACCOUNT = `INSERT INTO portal.accounts (company_id, client_id, email, contact_name, created_by)
  VALUES ($1, $2, $3, $4, $5)`;
const NEW_LINK = `INSERT INTO portal.password_tokens (company_id, account_id, purpose, token_hash, address_hash, expires_at)
  VALUES ($1, $2, $3, $4, $5, now() + interval '1 hour')`;
const link = (accountId: string, purpose = "invitation") => [
  company.id,
  accountId,
  purpose,
  randomBytes(32),
  randomBytes(32),
];

describe("accounts and what hangs on them", () => {
  it("takes one account for a client and one live account for an address, across companies", async () => {
    const other = await seedCompany();
    const email = address();
    const accountId = await account(company, company.clientId, email);
    expect(
      await attempt(NEW_ACCOUNT, [company.id, company.clientId, address(), "Cee", company.userId], "app"),
    ).toBe("23505 accounts_client_id_key");
    expect(await attempt(NEW_ACCOUNT, [other.id, other.clientId, email, "Cee", other.userId], "app")).toBe(
      "23505 accounts_email_key",
    );
    await rows(
      "UPDATE portal.accounts SET status = 'deactivated', deactivated_at = now(), deactivated_by = $2 WHERE account_id = $1",
      [accountId, company.userId],
      "app",
    );
    await account(other, other.clientId, email);
  });

  it("refuses another company's client, a site of another client, and a changed client", async () => {
    const other = await seedCompany();
    expect(await attempt(NEW_ACCOUNT, [company.id, other.clientId, address(), "Cee", company.userId], "app")).toBe(
      "23503 accounts_client_id_fkey",
    );
    const { clientId, siteId } = await seedClient(company.id, company.userId);
    const accountId = await account(company, clientId);
    const give = "INSERT INTO portal.account_sites (company_id, account_id, site_id, added_by) VALUES ($1, $2, $3, $4)";
    expect(await attempt(give, [company.id, accountId, siteId, company.userId], "app")).toBe("accepted");
    expect(await attempt(give, [company.id, accountId, company.otherSiteId, company.userId], "app")).toBe(
      "23514 account_sites_client",
    );
    expect(
      await attempt("UPDATE portal.accounts SET client_id = $2 WHERE account_id = $1", [accountId, company.clientId]),
    ).toBe("23514 portal_column_frozen");
    const remove = `UPDATE portal.account_sites SET removed_at = now(), removed_by = $2 WHERE account_id = $1`;
    expect(await attempt(remove, [accountId, company.userId], "app")).toBe("accepted");
    expect(await attempt(remove, [accountId, company.userId], "app")).toBe("23514 portal_column_once");
  });

  it("brings a deactivated account back as invited only", async () => {
    const { clientId } = await seedClient(company.id, company.userId);
    const accountId = await account(company, clientId);
    await rows(
      "UPDATE portal.accounts SET status = 'deactivated', deactivated_at = now(), deactivated_by = $2 WHERE account_id = $1",
      [accountId, company.userId],
      "app",
    );
    const to = (status: string) =>
      attempt(
        "UPDATE portal.accounts SET status = $2, deactivated_at = NULL, deactivated_by = NULL WHERE account_id = $1",
        [accountId, status],
        "app",
      );
    expect(await to("active")).toBe("23514 accounts_status_transition");
    expect(await to("invited")).toBe("accepted");
  });

  it("keeps one live link, ends a link once, and lets the worker write one without reading a hash", async () => {
    const { clientId } = await seedClient(company.id, company.userId);
    const accountId = await account(company, clientId);
    expect(await attempt(NEW_LINK, link(accountId), "worker")).toBe("accepted");
    expect(await attempt(NEW_LINK, link(accountId, "reset"), "worker")).toBe("23505 password_tokens_live_link_key");
    expect(await attempt(NEW_LINK, link(accountId, "two_factor"), "worker")).toBe("23514 password_tokens_purpose_check");
    // Only the worker writes a link.
    expect(await attempt(NEW_LINK, link(accountId), "app")).toBe("42501");
    const end = "UPDATE portal.password_tokens SET superseded_at = now() WHERE account_id = $1";
    expect(await attempt(end, [accountId], "worker")).toBe("accepted");
    expect(await attempt(end, [accountId], "worker")).toBe("23514 portal_column_once");
    expect(await attempt("SELECT token_hash FROM portal.password_tokens", [], "worker")).toBe("42501");
  });

  it("gives the worker nothing but accounts, links and the end of sessions", async () => {
    for (const table of ["credentials", "account_sites", "refresh_tokens", "sign_in_attempts", "job_summaries", "staff_client_names"]) {
      expect(await attempt(`SELECT 1 FROM portal.${table}`, [], "worker"), table).toBe("42501");
    }
    expect(await attempt("UPDATE portal.accounts SET status = 'active'", [], "worker")).toBe("42501");
    expect(await attempt("UPDATE portal.sessions SET revoked_at = now() WHERE false", [], "worker")).toBe("accepted");
    expect(await attempt("UPDATE portal.sessions SET client_switch_offs = 0 WHERE false", [], "app")).toBe("42501");
  });

  it("lets a counter be counted and not moved to another address or purpose", async () => {
    const update = (set: string) => attempt(`UPDATE portal.sign_in_attempts SET ${set} WHERE false`, [], "app");
    expect(await update("failure_count = 0, window_started_at = now(), blocked_until = NULL")).toBe("accepted");
    expect(await update("purpose = 'reset'")).toBe("42501");
    expect(await update("address_hash = address_hash")).toBe("42501");
  });

  it("never removes a row, whoever asks", async () => {
    const tables = [
      "accounts", "account_sites", "credentials", "password_tokens", "sessions", "refresh_tokens",
      "sign_in_attempts", "job_summaries", "staff_client_names",
    ];
    for (const table of tables) {
      expect(await attempt(`DELETE FROM portal.${table} WHERE false`, [], "app"), table).toBe("42501");
      expect(await attempt(`TRUNCATE portal.${table} CASCADE`), table).toBe("23514 portal_no_delete");
    }
  });

  it("refuses text that is not trimmed or holds control characters, and lets a summary have lines", async () => {
    const { clientId } = await seedClient(company.id, company.userId);
    const name = (value: string) =>
      attempt(NEW_ACCOUNT, [company.id, clientId, address(), value, company.userId], "app");
    expect(await name(" Bea")).toBe("23514 accounts_contact_name_check");
    expect(await name("B\u0007a")).toBe("23514 accounts_contact_name_check");
    const job = randomUUID();
    await seeded(
      `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
       VALUES ($1, $2, $3, $4, 'Clean', $5, '2026-03-01', $5)`,
      [company.id, job, company.clientId, company.siteId, company.userId],
    );
    const write = "INSERT INTO portal.job_summaries (company_id, job_id, summary, written_by) VALUES ($1, $2, $3, $4)";
    expect(await attempt(write, [company.id, randomUUID(), "x", company.userId], "app")).toBe("23503 job_summaries_job_id_fkey");
    expect(await attempt(write, [company.id, job, "one\ntwo", company.userId], "app")).toBe("accepted");
  });
});
