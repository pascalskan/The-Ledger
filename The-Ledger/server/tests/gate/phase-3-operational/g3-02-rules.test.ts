/**
 * The database rules of part 3.1 with rows in the tables: G3-02 to 05, 07, 28, 33, 92 (refusals), 93, 102 (inserts)
 * and 103. Spec: docs/backend/phases/PHASE-3-operational.md 9.2, 9.5, 9.12 and section 3. Every statement is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asOwner, asRole, type Outcome } from '../../support/phase1/db-outcome.ts';
import {
  seedClient, seedContact, seedOperational, seedPreviousAddress, seedSite, seedWorkerProfile, seedWorkerRate, type OperationalSeed,
} from '../../support/phase3/part-1.ts';
import { hasPart2, seedWork, type WorkSeed } from '../../support/phase3/part-2.ts';
import { RATE_TABLES, SCHEMA, TABLE_NAMES } from '../../support/phase3/schema.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;
/** Company A with one row in each table, and company B likewise. */
let a: OperationalSeed;
let b: OperationalSeed;
/** A second client of A: the only other real client a site of A could be moved to (G3-28). */
let otherClient: string;
let archivedSite: string;
/** A client's previous address of A: undefined until M1c-0 makes the table. */
let addressId: string | undefined;
/** A lift of A's worker2: undefined until A6 makes the table. */
let liftId: string | undefined;
/** A's and B's rows of part 3.2: undefined until M2a makes the tables. */
let work: WorkSeed | undefined;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  if (await hasPart2(h)) work = await seedWork(h);
  a = work ?? (await seedOperational(h));
  b = await seedOperational(h);
  // Not in the seed: without the table only the rows about it may fail.
  if ((await h.ownerQuery("SELECT to_regclass('operational.previous_addresses') AS found")).rows[0]!.found !== null) {
    addressId = await seedPreviousAddress(h, a.companyId, a.ceo.userId, { clientId: a.clientId });
  }
  if ((await h.ownerQuery("SELECT to_regclass('operational.limit_lifts') AS found")).rows[0]!.found !== null) {
    liftId = randomUUID();
    await h.ownerQuery('INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by) VALUES ($1, $2, $3, $4)', [
      a.companyId, liftId, a.worker2.userId, a.ceo.userId,
    ]);
  }
  otherClient = await seedClient(h, a.companyId, a.ceo.userId);
  archivedSite = await seedSite(h, a.companyId, a.clientId, a.ceo.userId);
  await h.ownerQuery(`UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2 WHERE site_id = $1`, [
    archivedSite, a.ceo.userId,
  ]);
});
afterAll(async () => {
  await h?.close();
});

type Values = Record<string, unknown>;

const statement = (table: string, values: Values): [string, unknown[]] => [
  `INSERT INTO operational.${table} (${Object.keys(values).join(', ')}) VALUES (${Object.keys(values).map((_, i) => `$${i + 1}`).join(', ')})`,
  Object.values(values),
];
const insert = (table: string, values: Values): Promise<Outcome> => asOwner(h, ...statement(table, values));

/** A new row of each table in company A, naming exactly columns that `ledger_app` may insert. */
const good: Record<string, () => Values> = {
  clients: () => ({ company_id: a.companyId, client_id: randomUUID(), name: 'Gate client', created_by: a.ceo.userId }),
  sites: () => ({
    company_id: a.companyId, site_id: randomUUID(), client_id: a.clientId, name: 'Gate site', address_street: 'Gate Street 2',
    address_city: 'Gateford', address_postcode: 'GA1 2TE', address_country: 'GB', site_type: 'office', created_by: a.ceo.userId,
  }),
  site_contacts: () => ({ company_id: a.companyId, contact_id: randomUUID(), site_id: a.siteId, kind: 'site', name: 'Gate contact', created_by: a.ceo.userId }),
  // worker2 and pm2 are seeded with no profile.
  worker_profiles: () => ({ company_id: a.companyId, user_id: a.worker2.userId, classification: 'contractor', created_by: a.ceo.userId }),
  pm_profiles: () => ({ company_id: a.companyId, user_id: a.pm2.userId, created_by: a.ceo.userId }),
  worker_rates: () => ({ company_id: a.companyId, rate_id: randomUUID(), worker_id: a.worker1.userId, rate: '10.00', rate_currency: 'GBP', set_by: a.ceo.userId }),
  previous_addresses: () => ({
    company_id: a.companyId, address_id: randomUUID(), client_id: a.clientId, billing_address: 'Gate Old Billing 2', replaced_by: a.ceo.userId,
  }),
  limit_lifts: () => ({ company_id: a.companyId, lift_id: randomUUID(), user_id: a.worker1.userId, lifted_by: a.ceo.userId }),
  jobs: () => ({
    company_id: a.companyId, job_id: randomUUID(), client_id: a.clientId, site_id: a.siteId, title: 'Gate job', assigned_pm_id: a.pm1.userId,
    scheduled_date: '2026-03-01', created_by: a.ceo.userId,
  }),
  // The spare job: the seeded one holds worker1's current assignment.
  job_assignments: () => ({
    company_id: a.companyId, assignment_id: randomUUID(), job_id: work?.spareJobId ?? randomUUID(), worker_id: a.worker1.userId, assigned_by: a.ceo.userId,
  }),
  job_worker_rates: () => ({
    company_id: a.companyId, job_rate_id: randomUUID(), job_id: work?.jobId ?? randomUUID(), worker_id: a.worker1.userId, rate: '12.00',
    rate_currency: 'GBP', set_by: a.ceo.userId,
  }),
  // PM2: PM1 holds the seeded pending requests.
  rate_requests: () => ({
    company_id: a.companyId, request_id: randomUUID(), kind: 'normal', job_id: work?.jobId ?? randomUUID(), worker_id: a.worker1.userId,
    amount: '12.00', currency: 'GBP', requested_by: a.pm2.userId,
  }),
  cancellation_requests: () => ({
    company_id: a.companyId, request_id: randomUUID(), job_id: work?.jobId ?? randomUUID(), reason: 'Gate reason', requested_by: a.pm2.userId,
  }),
};

/** A site's row of T3-13: `good.previous_addresses` is a client's. */
const siteAddress = (): Values => ({
  company_id: a.companyId, address_id: randomUUID(), site_id: a.siteId, address_street: 'Gate Old Street 2', address_city: 'Gateford',
  address_postcode: 'GA1 0LD', address_country: 'GB', replaced_by: a.ceo.userId,
});

/** The seeded row of each table in company A. */
const row = (table: string): string => {
  const [column, value] = {
    clients: ['client_id', a.clientId],
    sites: ['site_id', a.siteId],
    site_contacts: ['contact_id', a.contactId],
    worker_profiles: ['user_id', a.worker1.userId],
    pm_profiles: ['user_id', a.pm1.userId],
    worker_rates: ['rate_id', a.rateId],
    previous_addresses: ['address_id', addressId ?? randomUUID()],
    limit_lifts: ['lift_id', liftId ?? randomUUID()],
    jobs: ['job_id', work?.jobId ?? randomUUID()],
    job_assignments: ['assignment_id', work?.assignmentId ?? randomUUID()],
    job_worker_rates: ['job_rate_id', work?.jobRateId ?? randomUUID()],
    rate_requests: ['request_id', work?.rateRequestId ?? randomUUID()],
    cancellation_requests: ['request_id', work?.cancellationRequestId ?? randomUUID()],
  }[table] as [string, string];
  return `company_id = '${a.companyId}' AND ${column} = '${value}'`;
};

const count = async (table: string): Promise<number> =>
  (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM operational.${table} WHERE ${row(table)}`)).rows[0]!.n;

const denied = (outcome: Outcome): [boolean, string | undefined] => [outcome.ok, outcome.code];
const REFUSED: [boolean, string] = [false, '42501'];

describe('G3-02 nothing is deleted', () => {
  it.each(TABLE_NAMES)('G3-02: DELETE and TRUNCATE on operational.%s are refused to app, worker and owner', async (table) => {
    // A row trigger does not fire on no rows: the target must be there.
    expect(await count(table)).toBe(1);
    const remove = `DELETE FROM operational.${table} WHERE ${row(table)}`;
    const truncate = `TRUNCATE operational.${table} CASCADE`;
    for (const role of ['ledger_app', 'ledger_worker'] as const) {
      expect([role, denied(await asRole(h, role, remove))]).toEqual([role, REFUSED]);
      expect([role, denied(await asRole(h, role, truncate))]).toEqual([role, REFUSED]);
    }
    expect(denied(await asOwner(h, remove))).toEqual(REFUSED);
    expect(denied(await asOwner(h, truncate))).toEqual(REFUSED);
  });
});

/** Another value for each immutable column: a real change, not the value held. */
const another = (table: string, column: string): string => {
  if (table === 'sites' && column === 'client_id') return `'${otherClient}'`;
  if (column === 'seq') return 'DEFAULT';
  if (['created_at', 'set_at', 'replaced_at', 'assigned_at', 'requested_at', 'lifted_at'].includes(column)) return "now() - interval '1 day'";
  if (column === 'rate' || column === 'amount') return `${column} + 1`;
  if (column === 'rate_currency' || column === 'currency') return "'EUR'";
  if (column === 'kind') return "'special'";
  if (column === 'note' || column === 'reason') return "'Gate other'";
  return 'gen_random_uuid()';
};

const immutable = TABLE_NAMES.flatMap((table) => SCHEMA[table]!.immutable.map((column): [string, string] => [table, column]));

describe('G3-03 immutable columns, rate rows and previous addresses', () => {
  it.each(immutable)('G3-03: %s.%s cannot be changed by app or owner', async (table, column) => {
    expect(await count(table)).toBe(1);
    const update = `UPDATE operational.${table} SET ${column} = ${another(table, column)} WHERE ${row(table)}`;
    expect(denied(await asRole(h, 'ledger_app', update))).toEqual(REFUSED);
    expect(denied(await asOwner(h, update))).toEqual(REFUSED);
  });

  // The append-only tables have no mutable column.
  it.each(TABLE_NAMES.filter((t) => SCHEMA[t]!.update.length > 0))('G3-03: twin, a mutable column of operational.%s can be changed', async (table) => {
    const change = `UPDATE operational.${table} SET updated_at = clock_timestamp() WHERE ${row(table)}`;
    expect(await asRole(h, 'ledger_app', change)).toEqual({ ok: true });
    expect(await asOwner(h, change)).toEqual({ ok: true });
  });
});

describe('G3-04 ledger_worker', () => {
  it.each(TABLE_NAMES)('G3-04: ledger_worker can neither read nor write operational.%s', async (table) => {
    for (const sql of [
      `SELECT * FROM operational.${table}`,
      `SELECT company_id FROM operational.${table}`,
      `UPDATE operational.${table} SET company_id = company_id`,
      `SELECT * FROM operational.${table} FOR SHARE`,
    ]) {
      expect([sql, denied(await asRole(h, 'ledger_worker', sql))]).toEqual([sql, REFUSED]);
    }
    expect(denied(await asRole(h, 'ledger_worker', ...statement(table, good[table]!())))).toEqual(REFUSED);
  });
});

const foreign = (constraint: string) => ({ ok: false, code: '23503', constraint });

/** [constraint, table, the column that names B's row, B's id]. */
const CROSS: Array<[string, string, string, () => string]> = [
  ['clients_created_by_fkey', 'clients', 'created_by', () => b.ceo.userId],
  ['sites_client_id_fkey', 'sites', 'client_id', () => b.clientId],
  ['sites_created_by_fkey', 'sites', 'created_by', () => b.ceo.userId],
  ['sites_assigned_pm_id_fkey', 'sites', 'assigned_pm_id', () => b.pm1.userId],
  ['site_contacts_site_id_fkey', 'site_contacts', 'site_id', () => b.siteId],
  ['site_contacts_created_by_fkey', 'site_contacts', 'created_by', () => b.ceo.userId],
  ['worker_profiles_user_id_fkey', 'worker_profiles', 'user_id', () => b.worker2.userId],
  ['worker_profiles_created_by_fkey', 'worker_profiles', 'created_by', () => b.ceo.userId],
  ['pm_profiles_user_id_fkey', 'pm_profiles', 'user_id', () => b.pm2.userId],
  ['pm_profiles_created_by_fkey', 'pm_profiles', 'created_by', () => b.ceo.userId],
  // B's worker has a profile in B, so only the company half of the key refuses it.
  ['worker_rates_worker_id_fkey', 'worker_rates', 'worker_id', () => b.worker1.userId],
  ['worker_rates_set_by_fkey', 'worker_rates', 'set_by', () => b.ceo.userId],
  ['previous_addresses_client_id_fkey', 'previous_addresses', 'client_id', () => b.clientId],
  ['previous_addresses_replaced_by_fkey', 'previous_addresses', 'replaced_by', () => b.ceo.userId],
  ['limit_lifts_user_id_fkey', 'limit_lifts', 'user_id', () => b.worker1.userId],
  ['limit_lifts_lifted_by_fkey', 'limit_lifts', 'lifted_by', () => b.ceo.userId],
];

describe('G3-05 a row of A cannot name a row of B', () => {
  it.each(CROSS)('G3-05: %s', async (constraint, table, column, id) => {
    expect(await insert(table, good[table]!())).toEqual({ ok: true });
    expect(await insert(table, { ...good[table]!(), [column]: id() })).toMatchObject(foreign(constraint));
  });

  it('G3-05: previous_addresses_site_id_fkey', async () => {
    expect(await insert('previous_addresses', siteAddress())).toEqual({ ok: true });
    expect(await insert('previous_addresses', { ...siteAddress(), site_id: b.siteId })).toMatchObject(foreign('previous_addresses_site_id_fkey'));
  });

  it('G3-05: sites_archived_by_fkey and site_contacts_removed_by_fkey', async () => {
    const archive = `UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $1 WHERE ${row('sites')}`;
    expect(await asOwner(h, archive, [a.ceo.userId])).toEqual({ ok: true });
    expect(await asOwner(h, archive, [b.ceo.userId])).toMatchObject(foreign('sites_archived_by_fkey'));
    const remove = `UPDATE operational.site_contacts SET removed_at = now(), removed_by = $1 WHERE ${row('site_contacts')}`;
    expect(await asOwner(h, remove, [a.ceo.userId])).toEqual({ ok: true });
    expect(await asOwner(h, remove, [b.ceo.userId])).toMatchObject(foreign('site_contacts_removed_by_fkey'));
  });
});

describe('G3-07 the same caller-made id in two companies', () => {
  it('G3-07: company B inserts a client, a site, a contact and a rate under the ids A used', async () => {
    const clientId = randomUUID();
    const siteId = randomUUID();
    const contactId = randomUUID();
    const rateId = randomUUID();
    for (const company of [a, b]) {
      await seedClient(h, company.companyId, company.ceo.userId, clientId);
      await seedSite(h, company.companyId, clientId, company.ceo.userId, { siteId });
      await seedContact(h, company.companyId, siteId, company.ceo.userId, contactId);
    }
    await seedWorkerRate(h, a.companyId, a.worker1.userId, a.ceo.userId, { rateId });
    // A `rate_id` key without the company is allowed by 3.5: the server makes that id, not a caller.
    const key = await h.ownerQuery<{ def: string }>(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'worker_rates_pkey'`);
    if (key.rows[0]!.def.includes('company_id')) await seedWorkerRate(h, b.companyId, b.worker1.userId, b.ceo.userId, { rateId });
    const both = await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM operational.sites WHERE site_id = $1', [siteId]);
    expect(both.rows[0]!.n).toBe(2);
  });

  it('G3-07: company B inserts a limit lift under the id A used', async () => {
    const id = randomUUID();
    for (const company of [a, b]) {
      expect(await insert('limit_lifts', { company_id: company.companyId, lift_id: id, user_id: company.worker1.userId, lifted_by: company.ceo.userId })).toEqual({ ok: true });
    }
  });

  it('G3-07: no unique index over a caller-made id leaves the company out', async () => {
    const found = await h.ownerQuery<{ table: string; name: string }>(`
      SELECT t.relname AS table, i.relname AS name FROM pg_index x
        JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class t ON t.oid = x.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = 'operational' AND x.indisunique AND i.relname <> ALL($1::text[])
         AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attname = 'company_id' AND a.attnum = ANY(x.indkey::int2[]))`,
      // 3.5: the server makes a rate's id, in both rate tables.
      [RATE_TABLES.map((t) => `${t}_pkey`)],
    );
    expect(found.rows).toEqual([]);
    const tables = await h.ownerQuery(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'operational' AND c.relkind = 'r'`);
    expect(tables.rows.length).toBeGreaterThan(0);
  });
});

const check = (constraint: string) => ({ ok: false, code: '23514', constraint });
const archivedValues = (): Values => ({ status: 'archived', archived_at: new Date(), archived_by: a.ceo.userId });
const removedValues = (): Values => ({ removed_at: new Date(), removed_by: a.ceo.userId });
const long = (n: number): string => 'a'.repeat(n);
const SEPARATOR = 'a\u2028b';

/** [table, what is wrong, the change to a good row, constraint]. Only rules section 3 states. */
const BAD: Array<[string, string, () => Values, string]> = [
  ['clients', 'an empty name', () => ({ name: '' }), 'clients_name_check'],
  ['clients', 'a name of 201 characters', () => ({ name: long(201) }), 'clients_name_check'],
  ['clients', 'a name with a line separator', () => ({ name: 'a\u2028b' }), 'clients_name_check'],
  // 3.1 item 5: the text rule, on the name and address columns (Phase 1 3.1.9 names those for the CHECK).
  ['clients', 'a billing address with a line separator', () => ({ billing_address: SEPARATOR }), 'clients_billing_address_check'],
  ...['name', 'address_street', 'address_city', 'address_postcode'].map(
    (column): [string, string, () => Values, string] => [
      'sites', `${column} with a line separator`, () => ({ [column]: SEPARATOR }), column === 'name' ? 'sites_name_check' : 'sites_address_check',
    ],
  ),
  ['site_contacts', 'a name with a line separator', () => ({ name: SEPARATOR }), 'site_contacts_name_check'],
  ['clients', 'an unknown status', () => ({ status: 'archived' }), 'clients_status_check'],
  ['clients', 'payment terms of -1 days', () => ({ payment_terms_days: -1 }), 'clients_payment_terms_days_check'],
  ['clients', 'payment terms of 366 days', () => ({ payment_terms_days: 366 }), 'clients_payment_terms_days_check'],
  ['sites', 'an empty name', () => ({ name: '' }), 'sites_name_check'],
  ['sites', 'a name of 201 characters', () => ({ name: long(201) }), 'sites_name_check'],
  ['sites', 'a country in lower case', () => ({ address_country: 'gb' }), 'sites_address_check'],
  ['sites', 'a country of three letters', () => ({ address_country: 'GBR' }), 'sites_address_check'],
  ['sites', 'an unknown site type', () => ({ site_type: 'garage' }), 'sites_site_type_check'],
  ['sites', 'an unknown status', () => ({ status: 'closed' }), 'sites_status_check'],
  ['sites', 'access notes of 4001 characters', () => ({ access_notes: long(4001) }), 'sites_access_notes_check'],
  ['sites', 'a latitude alone', () => ({ latitude: 51.5 }), 'sites_coordinates_check'],
  ['sites', 'a longitude alone', () => ({ longitude: 0 }), 'sites_coordinates_check'],
  ['sites', 'a latitude of 90.1', () => ({ latitude: 90.1, longitude: 0 }), 'sites_coordinates_check'],
  ['sites', 'a longitude of -180.1', () => ({ latitude: 0, longitude: -180.1 }), 'sites_coordinates_check'],
  ['sites', 'archived with no time or person', () => ({ status: 'archived' }), 'sites_archived_check'],
  ['sites', 'archived with no person', () => ({ ...archivedValues(), archived_by: null }), 'sites_archived_check'],
  ['sites', 'an archive time on an active site', () => ({ ...archivedValues(), status: 'active' }), 'sites_archived_check'],
  ['site_contacts', 'an unknown kind', () => ({ kind: 'billing' }), 'site_contacts_kind_check'],
  ['site_contacts', 'an empty name', () => ({ name: '' }), 'site_contacts_name_check'],
  ['site_contacts', 'a name of 201 characters', () => ({ name: long(201) }), 'site_contacts_name_check'],
  ['site_contacts', 'removed with no person', () => ({ removed_at: new Date() }), 'site_contacts_removed_check'],
  ['site_contacts', 'a remover with no time', () => ({ removed_by: a.ceo.userId }), 'site_contacts_removed_check'],
  ['worker_profiles', 'the classification subcontractor', () => ({ classification: 'subcontractor' }), 'worker_profiles_classification_check'],
  ['worker_profiles', 'a label of 51 characters', () => ({ profile_label: long(51) }), 'worker_profiles_profile_label_check'],
  ['pm_profiles', 'a label of 51 characters', () => ({ profile_label: long(51) }), 'pm_profiles_profile_label_check'],
  ['worker_rates', 'a rate of 0', () => ({ rate: '0.00' }), 'worker_rates_rate_check'],
  ['worker_rates', 'a negative rate', () => ({ rate: '-1.00' }), 'worker_rates_rate_check'],
  ['worker_rates', 'another currency', () => ({ rate_currency: 'EUR' }), 'worker_rates_rate_currency_check'],
];

const SITE_TYPES = ['office', 'retail', 'industrial', 'residential', 'healthcare', 'educational', 'hospitality', 'outdoor', 'mixed_use', 'other'];
/** [table, what, change]: the twins at the edge of each rule. */
const ACCEPTED: Array<[string, string, () => Values]> = [
  ['clients', 'a name of 200 characters and no optional value', () => ({ name: long(200) })],
  ['clients', 'status inactive and payment terms of 0', () => ({ status: 'inactive', payment_terms_days: 0 })],
  ['clients', 'payment terms of 365', () => ({ payment_terms_days: 365 })],
  ['clients', 'an ordinary address, phone and e-mail', () => ({ billing_address: '1 Gate Street, Gateford GA1 1TE', phone: '+44 0000 000333', email: 'c@gate.example.invalid' })],
  ['sites', 'access notes of 4000 characters', () => ({ access_notes: long(4000) })],
  ['sites', 'access notes of two lines', () => ({ access_notes: 'gate\ncode' })],
  ['sites', 'coordinates at one corner', () => ({ latitude: 90, longitude: 180 })],
  ['sites', 'coordinates at the other', () => ({ latitude: -90, longitude: -180 })],
  ['sites', 'status inactive', () => ({ status: 'inactive' })],
  ['sites', 'archived with time and person', archivedValues],
  ...SITE_TYPES.map((type): [string, string, () => Values] => ['sites', `the type ${type}`, () => ({ site_type: type })]),
  ['site_contacts', 'an emergency contact with a role, phone and address', () => ({ kind: 'emergency', role: 'Warden', phone: '+44 0000 000222', email: 'w@gate.example.invalid' })],
  ['site_contacts', 'removed with time and person', removedValues],
  ['worker_profiles', 'an employee with a label of 50 characters', () => ({ classification: 'employee', profile_label: long(50) })],
  ['pm_profiles', 'a label of 50 characters', () => ({ profile_label: long(50) })],
  ['worker_rates', 'a rate of one penny', () => ({ rate: '0.01' })],
];

describe('G3-92 each CHECK refuses, under its name', () => {
  it.each(BAD)('G3-92: %s refuses %s', async (table, _what, change, constraint) => {
    expect(await insert(table, { ...good[table]!(), ...change() })).toMatchObject(check(constraint));
  });

  it.each(ACCEPTED)('G3-92: twin, %s accepts %s', async (table, _what, change) => {
    expect(await insert(table, { ...good[table]!(), ...change() })).toEqual({ ok: true });
  });

  it('G3-92: sites_enforce_rules refuses every update of an archived site, by app and owner', async () => {
    for (const change of ["name = 'other'", "status = 'active', archived_at = NULL, archived_by = NULL", 'updated_at = clock_timestamp()']) {
      const update = `UPDATE operational.sites SET ${change} WHERE site_id = '${archivedSite}'`;
      expect([change, denied(await asRole(h, 'ledger_app', update))]).toEqual([change, REFUSED]);
      expect([change, denied(await asOwner(h, update))]).toEqual([change, REFUSED]);
    }
    expect(await asRole(h, 'ledger_app', `UPDATE operational.sites SET name = 'other' WHERE ${row('sites')}`)).toEqual({ ok: true });
  });
});

/**
 * T3-13. Where `_target_check` and `_address_check` both forbid a row (3.12 gives each the rule of the columns), the
 * database names the first of them, so either is accepted.
 */
describe('G3-92 a previous address is one client or one site, with its own columns', () => {
  const either = { ok: false, code: '23514', constraint: expect.stringMatching(/^previous_addresses_(target|address)_check$/) as unknown as string };
  const client = (): Values => good.previous_addresses!();
  const without = (values: Values, column: string): Values => Object.fromEntries(Object.entries(values).filter(([name]) => name !== column));

  it.each<[string, () => Values]>([
    ['both a client and a site', () => ({ ...client(), site_id: a.siteId })],
    ['neither a client nor a site', () => without(client(), 'client_id')],
    ['a client row with a street', () => ({ ...client(), address_street: 'Gate Old Street 3' })],
    ['a client row with a country', () => ({ ...client(), address_country: 'GB' })],
    ['a site row with a billing address', () => ({ ...siteAddress(), billing_address: 'Gate Old Billing 3' })],
    ['a client row with no billing address', () => without(client(), 'billing_address')],
    ...['address_street', 'address_city', 'address_postcode', 'address_country'].map(
      (column): [string, () => Values] => [`a site row with no ${column}`, () => without(siteAddress(), column)],
    ),
  ])('G3-92: previous_addresses refuses %s', async (_what, values) => {
    expect(await insert('previous_addresses', values())).toMatchObject(either);
  });

  it.each(['gb', 'GBR'])('G3-92: previous_addresses refuses the country %s', async (country) => {
    expect(await insert('previous_addresses', { ...siteAddress(), address_country: country })).toMatchObject(check('previous_addresses_address_check'));
  });

  it('G3-92: twin, a client row and a site row are accepted, by the app too', async () => {
    for (const values of [client(), siteAddress()]) {
      expect(await insert('previous_addresses', values)).toEqual({ ok: true });
      expect(await asRole(h, 'ledger_app', ...statement('previous_addresses', values))).toEqual({ ok: true });
    }
  });
});

describe('G3-28 a site stays with its client', () => {
  it('G3-28: moving a site to another client of the company is refused to the owner and to the app', async () => {
    const move = `UPDATE operational.sites SET client_id = '${otherClient}' WHERE ${row('sites')}`;
    expect(denied(await asOwner(h, move))).toEqual(REFUSED);
    expect(denied(await asRole(h, 'ledger_app', move))).toEqual(REFUSED);
  });
});

describe('G3-33 a worker profile has one of two classifications', () => {
  it('G3-33: no classification is refused; employee is accepted (subcontractor: G3-92)', async () => {
    const { classification: _omitted, ...without } = good.worker_profiles!();
    expect(await insert('worker_profiles', without)).toMatchObject({ ok: false, code: '23502' });
    expect(await insert('worker_profiles', { ...without, classification: null })).toMatchObject({ ok: false, code: '23502' });
    expect(await insert('worker_profiles', { ...without, classification: 'employee' })).toEqual({ ok: true });
  });
});

// Which of the two is in force is asked through the API: g3-28-commands.
describe('G3-93 two rates of one instant', () => {
  it('G3-93: two rows with one set_at are accepted, and the second has the higher seq', async () => {
    // Its own worker: worker2 stays without a profile for the other rows.
    const { userId } = await seedUser(h, { companyId: a.companyId, role: 'worker' });
    await seedWorkerProfile(h, a.companyId, userId, a.ceo.userId);
    const setAt = new Date(Date.now() - 3600_000);
    const first = await seedWorkerRate(h, a.companyId, userId, a.ceo.userId, { setAt, rate: '11.00' });
    const second = await seedWorkerRate(h, a.companyId, userId, a.ceo.userId, { setAt, rate: '12.00' });
    const found = await h.ownerQuery<{ rate_id: string }>('SELECT rate_id FROM operational.worker_rates WHERE worker_id = $1 ORDER BY seq', [userId]);
    expect(found.rows.map((r) => r.rate_id)).toEqual([first, second]);
  });
});

describe('G3-102 the app inserts only the listed columns', () => {
  it.each(TABLE_NAMES)('G3-102: an insert of the listed columns into operational.%s is accepted', async (table) => {
    expect(await asRole(h, 'ledger_app', ...statement(table, good[table]!()))).toEqual({ ok: true });
  });

  const withheld = TABLE_NAMES.flatMap((table) =>
    Object.entries(SCHEMA[table]!.columns)
      .filter(([name, column]) => !SCHEMA[table]!.insert.includes(name) && !column.identity && !column.optional)
      .map(([name]): [string, string] => [table, name]),
  );

  it.each(withheld)('G3-102: an insert naming %s.%s is 42501', async (table, column) => {
    // DEFAULT, so that only the privilege is in question: PostgreSQL checks every column named.
    const values = good[table]!();
    const [sql, parameters] = statement(table, values);
    const named = sql.replace(') VALUES (', `, ${column}) VALUES (`).replace(/\)$/, ', DEFAULT)');
    expect(denied(await asRole(h, 'ledger_app', named, parameters))).toEqual(REFUSED);
  });

  it('G3-102: seq takes no value: 428C9 plain, 42501 with OVERRIDING SYSTEM VALUE', async () => {
    const [sql, parameters] = statement('worker_rates', good.worker_rates!());
    const named = sql.replace(') VALUES (', ', seq) VALUES (').replace(/\)$/, ', 1)');
    expect(denied(await asRole(h, 'ledger_app', named, parameters))).toEqual([false, '428C9']);
    expect(denied(await asRole(h, 'ledger_app', named.replace(' VALUES (', ' OVERRIDING SYSTEM VALUE VALUES ('), parameters))).toEqual(REFUSED);
  });
});

describe('G3-103 removed_at and removed_by are final', () => {
  it('G3-103: once set they cannot be changed or cleared, by app or owner', async () => {
    const contactId = await seedContact(h, a.companyId, a.siteId, a.ceo.userId);
    const where = `company_id = '${a.companyId}' AND contact_id = '${contactId}'`;
    const set = `UPDATE operational.site_contacts SET removed_at = now(), removed_by = '${a.ceo.userId}' WHERE ${where}`;
    // Setting them once is allowed to the app.
    expect(await asRole(h, 'ledger_app', set)).toEqual({ ok: true });
    await h.ownerQuery(set);
    for (const change of [
      "removed_at = now() - interval '1 day'",
      `removed_by = '${a.pm1.userId}'`,
      'removed_at = NULL, removed_by = NULL',
      'removed_at = NULL',
      'removed_by = NULL',
    ]) {
      const update = `UPDATE operational.site_contacts SET ${change} WHERE ${where}`;
      expect([change, denied(await asRole(h, 'ledger_app', update))]).toEqual([change, REFUSED]);
      expect([change, denied(await asOwner(h, update))]).toEqual([change, REFUSED]);
    }
  });
});
