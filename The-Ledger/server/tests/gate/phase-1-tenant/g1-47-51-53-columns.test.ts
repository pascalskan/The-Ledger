/**
 * The database's side of G1-47, G1-51 and G1-53 (spec 4.1, 3.4, 9.8), which needs no tenant module: everything the
 * text rule accepts satisfies the column's CHECK, and the currency and the demo flag cannot be changed by SQL. The
 * API, script and value-object sides are separate tests.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { asOwner, asRole } from '../../support/phase1/db-outcome.ts';
import { describeInput, edgeInputs, TEXT_FIELDS, verdict, type TextField } from '../../support/phase1/edge-inputs.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});

afterAll(async () => {
  await h?.close();
});

const COLUMN: Readonly<Record<TextField, string>> = {
  legalName: 'legal_name',
  address: 'address',
  contactEmail: 'contact_email',
  contactPhone: 'contact_phone',
  website: 'website',
};

describe('G1-47 no accepted input can fail a CHECK (the columns)', () => {
  it.each(TEXT_FIELDS)('G1-47: every %s the text rule accepts, trimmed, satisfies the column', async (field) => {
    const id = await freshCompany(h);
    const update = `UPDATE tenant.configurations SET ${COLUMN[field]} = $2, updated_at = clock_timestamp() WHERE company_id = $1`;
    const accepted = edgeInputs(field, 200).filter((input) => verdict(field, input).accepted === true);
    expect(accepted.length).toBeGreaterThan(10);
    const refused: string[] = [];
    for (const input of accepted) {
      const outcome = await asOwner(h, update, [id, verdict(field, input).stored]);
      if (!outcome.ok) refused.push(`${describeInput(field, input)}: ${outcome.code}`);
    }
    expect(refused).toEqual([]);
    // Control: the same statement does fail for a value no column takes.
    expect((await asOwner(h, update, [id, ' x '])).code).toBe('23514');
  });

  it('G1-47: every company name the text rule accepts satisfies companies.name', async () => {
    const insert = 'INSERT INTO tenant.companies (company_id, name) VALUES ($1, $2)';
    const refused: string[] = [];
    for (const input of edgeInputs('legalName', 200).filter((i) => verdict('legalName', i).accepted === true)) {
      const outcome = await asOwner(h, insert, [randomUUID(), verdict('legalName', input).stored]);
      if (!outcome.ok) refused.push(`${describeInput('legalName', input)}: ${outcome.code}`);
    }
    expect(refused).toEqual([]);
    expect((await asOwner(h, insert, [randomUUID(), 'a\u0085b'])).code).toBe('23514');
  });
});

/** The same refusal for both roles, the row unchanged, and a control that the role can update the row at all. */
async function frozen(id: string, statement: string, read: string, control: string): Promise<void> {
  const before = (await h.ownerQuery(read, [id])).rows;
  expect((await asRole(h, 'ledger_app', control, [id])).ok).toBe(true);
  expect((await asOwner(h, control, [id])).ok).toBe(true);
  expect((await asRole(h, 'ledger_app', statement, [id])).code).toBe('42501');
  expect((await asOwner(h, statement, [id])).code).toBe('42501');
  expect((await h.ownerQuery(read, [id])).rows).toEqual(before);
}

describe('G1-51 and G1-53 by SQL', () => {
  it('G1-51: the default currency cannot be changed, by ledger_app or by the owner', async () => {
    await frozen(
      await freshCompany(h),
      `UPDATE tenant.configurations SET default_currency = 'USD', updated_at = clock_timestamp() WHERE company_id = $1`,
      'SELECT default_currency, updated_at::text FROM tenant.configurations WHERE company_id = $1',
      `UPDATE tenant.configurations SET address = 'x', updated_at = clock_timestamp() WHERE company_id = $1`,
    );
  });

  it.each([false, true])('G1-53: is_demo = %s cannot be flipped, by ledger_app or by the owner', async (demo) => {
    const id = demo ? randomUUID() : await freshCompany(h);
    if (demo) await h.ownerQuery(`INSERT INTO tenant.companies (company_id, name, is_demo) VALUES ($1, 'Gate Demo', true)`, [id]);
    await frozen(
      id,
      // the control's legal transition with the flag flipped: only a rule about the flag can refuse it
      `UPDATE tenant.companies SET is_demo = NOT is_demo, status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp() WHERE company_id = $1`,
      'SELECT is_demo, status, lifecycle_version FROM tenant.companies WHERE company_id = $1',
      `UPDATE tenant.companies SET status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp() WHERE company_id = $1`,
    );
  });
});
