/**
 * G3-156, the database half: every text column of part 3.1 in its CHECK; the four e-mail and phone columns carry
 * Phase 1's rule (length and pattern) and no more. Spec:
 * docs/backend/phases/PHASE-3-operational.md 3.1 item 5, 3.2 to 3.4, 9.12; Phase 1 3.1.9 (forbidden characters) and 3.4
 * (e-mail and phone CHECKs). Lengths are code points, so the values at the limit are made of characters outside the
 * basic plane. Every insert is as owner and is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asOwner, type Outcome } from '../../support/phase1/db-outcome.ts';
import { seedOperational, type OperationalSeed } from '../../support/phase3/part-1.ts';

let h: Harness;
let a: OperationalSeed;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  a = await seedOperational(h);
});
afterAll(async () => {
  await h?.close();
});

type Values = Record<string, unknown>;

/** A row of each table that satisfies every rule; `previous_addresses` as a client's row and as a site's. */
const ROWS: Record<string, { table: string; values: () => Values }> = {
  clients: { table: 'clients', values: () => ({ company_id: a.companyId, client_id: randomUUID(), name: 'Gate client', created_by: a.ceo.userId }) },
  sites: {
    table: 'sites',
    values: () => ({
      company_id: a.companyId, site_id: randomUUID(), client_id: a.clientId, name: 'Gate site', address_street: 'Gate Street 2',
      address_city: 'Gateford', address_postcode: 'GA1 2TE', address_country: 'GB', site_type: 'office', created_by: a.ceo.userId,
    }),
  },
  site_contacts: {
    table: 'site_contacts',
    values: () => ({ company_id: a.companyId, contact_id: randomUUID(), site_id: a.siteId, kind: 'site', name: 'Gate contact', created_by: a.ceo.userId }),
  },
  worker_profiles: {
    table: 'worker_profiles',
    values: () => ({ company_id: a.companyId, user_id: a.worker2.userId, classification: 'contractor', created_by: a.ceo.userId }),
  },
  pm_profiles: { table: 'pm_profiles', values: () => ({ company_id: a.companyId, user_id: a.pm2.userId, created_by: a.ceo.userId }) },
  'previous_addresses of a client': {
    table: 'previous_addresses',
    values: () => ({ company_id: a.companyId, address_id: randomUUID(), client_id: a.clientId, billing_address: 'Gate Old 1', replaced_by: a.ceo.userId }),
  },
  'previous_addresses of a site': {
    table: 'previous_addresses',
    values: () => ({
      company_id: a.companyId, address_id: randomUUID(), site_id: a.siteId, address_street: 'Gate Old 2', address_city: 'Gateford',
      address_postcode: 'GA1 0LD', address_country: 'GB', replaced_by: a.ceo.userId,
    }),
  },
};

interface TextColumn {
  readonly row: string;
  readonly column: string;
  readonly max: number;
  readonly check: string;
  readonly multiline?: true;
  /** Phase 1's `ContactEmail` or `ContactPhone` CHECK: length and pattern only (3.2). */
  readonly pattern?: true;
  /** A value of exactly n code points that fits the column's format. */
  readonly of: (n: number) => string;
}

/** Two UTF-16 units, one code point. */
const wide = (n: number): string => '𝒜'.repeat(n);
const DOMAIN = '@gate.example.invalid';
const email = (n: number): string => wide(n - DOMAIN.length) + DOMAIN;
const digits = (n: number): string => '1'.repeat(n);

const column = (row: string, name: string, max: number, check: string, more: Partial<TextColumn> = {}): TextColumn => ({
  row, column: name, max, check, of: wide, ...more,
});

const TEXT: readonly TextColumn[] = [
  column('clients', 'name', 200, 'clients_name_check'),
  column('clients', 'email', 254, 'clients_email_check', { of: email, pattern: true }),
  column('clients', 'phone', 40, 'clients_phone_check', { of: digits, pattern: true }),
  column('clients', 'billing_address', 500, 'clients_billing_address_check'),
  column('sites', 'name', 200, 'sites_name_check'),
  column('sites', 'address_street', 200, 'sites_address_check'),
  column('sites', 'address_city', 100, 'sites_address_check'),
  column('sites', 'address_postcode', 20, 'sites_address_check'),
  column('sites', 'access_notes', 4000, 'sites_access_notes_check', { multiline: true }),
  column('site_contacts', 'name', 200, 'site_contacts_name_check'),
  column('site_contacts', 'role', 100, 'site_contacts_role_check'),
  column('site_contacts', 'phone', 40, 'site_contacts_phone_check', { of: digits, pattern: true }),
  column('site_contacts', 'email', 254, 'site_contacts_email_check', { of: email, pattern: true }),
  column('worker_profiles', 'profile_label', 50, 'worker_profiles_profile_label_check'),
  column('pm_profiles', 'profile_label', 50, 'pm_profiles_profile_label_check'),
  column('previous_addresses of a client', 'billing_address', 500, 'previous_addresses_address_check'),
  column('previous_addresses of a site', 'address_street', 200, 'previous_addresses_address_check'),
  column('previous_addresses of a site', 'address_city', 100, 'previous_addresses_address_check'),
  column('previous_addresses of a site', 'address_postcode', 20, 'previous_addresses_address_check'),
];

const insert = (row: string, change: Values): Promise<Outcome> => {
  const { table, values } = ROWS[row]!;
  const all = { ...values(), ...change };
  return asOwner(
    h,
    `INSERT INTO operational.${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(all),
  );
};
const refused = (constraint: string) => ({ ok: false, code: '23514', constraint });

/** Phase 1 3.1.9, one of each kind: C0, delete, C1, the two separators. NUL cannot reach a text column. */
const FORBIDDEN: ReadonlyArray<[string, string]> = [
  ['U+0001', '\u0001'], ['a tab', '\t'], ['a carriage return', '\r'], ['U+007F', '\u007f'], ['U+0085', '\u0085'], ['U+2028', '\u2028'], ['U+2029', '\u2029'],
];

describe.each(TEXT.map((c): [string, string, TextColumn] => [c.row, c.column, c]))('G3-156: %s.%s', (_row, _column, text) => {
  /** A short good value with `inside` in place of as many of its code points: never a cut surrogate pair. */
  const spliced = (inside: string): string => {
    const points = [...text.of(Math.min(text.max, 30))];
    return points.slice(0, 2).join('') + inside + points.slice(2 + [...inside].length).join('');
  };

  it(`G3-156: accepts ${text.max} code points and refuses ${text.max + 1}`, async () => {
    expect([...text.of(text.max)]).toHaveLength(text.max);
    expect(await insert(text.row, { [text.column]: text.of(text.max) })).toEqual({ ok: true });
    expect(await insert(text.row, { [text.column]: text.of(text.max + 1) })).toMatchObject(refused(text.check));
  });

  it.skipIf(text.pattern)('G3-156: refuses an empty value, spaces alone, and a space at either end', async () => {
    const value = text.of(Math.min(text.max - 2, 30));
    for (const bad of ['', '   ', ` ${value}`, `${value} `]) {
      expect([bad, await insert(text.row, { [text.column]: bad })]).toEqual([bad, expect.objectContaining(refused(text.check))]);
    }
  });

  it.skipIf(text.pattern)('G3-156: refuses the forbidden characters inside a value', async () => {
    for (const [name, character] of FORBIDDEN) {
      expect([name, await insert(text.row, { [text.column]: spliced(character) })]).toEqual([name, expect.objectContaining(refused(text.check))]);
    }
  });

  it.skipIf(text.pattern)(`G3-156: a line feed inside a value is ${text.multiline ? 'accepted' : 'refused'}`, async () => {
    const outcome = await insert(text.row, { [text.column]: spliced('\n') });
    if (text.multiline) expect(outcome).toEqual({ ok: true });
    else expect(outcome).toMatchObject(refused(text.check));
  });
});

/** Phase 1 3.4: e-mail `^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$`, phone `^[0-9+()./ -]+$`. */
describe('G3-156: e-mail and phone patterns', () => {
  const EMAIL = {
    good: ['a@b.co', 'Office.Desk@Gate.Example.INVALID', '𝒜@𝒜.𝒜'],
    bad: ['', '   ', 'no-at-sign', 'a@b', 'a b@gate.example.invalid', 'a@@gate.example.invalid', ' a@b.co', 'a@b.co ', 'a\t@b.co', 'a\n@b.co'],
  };
  const PHONE = {
    // Spaces are in the pattern, so spaces alone and at an end pass the CHECK; the API refuses them.
    good: ['+44 (0)117 000-00/0.0', '1', '   ', ' 0117 '],
    bad: ['', 'ring me', '0117x000', '1\t2', '1\n2', '１２'],
  };

  it.each([
    ['clients', 'email', EMAIL],
    ['site_contacts', 'email', EMAIL],
    ['clients', 'phone', PHONE],
    ['site_contacts', 'phone', PHONE],
  ] as const)('G3-156: %s.%s takes what the pattern takes and nothing else', async (row, name, values) => {
    for (const value of values.good) expect([value, await insert(row, { [name]: value })]).toEqual([value, { ok: true }]);
    for (const value of values.bad) {
      expect([value, await insert(row, { [name]: value })]).toEqual([value, expect.objectContaining(refused(`${row}_${name}_check`))]);
    }
  });
});
