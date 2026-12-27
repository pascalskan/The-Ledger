/**
 * G1-47: the API, the value objects and the script accept and refuse exactly the same inputs (spec 4.1, 9.8). The
 * value objects are reached through UC-06 called directly (no Zod) and `checkProvisionInput`; the spec oracle of
 * support/phase1/edge-inputs.ts is the fourth side. The seed is fixed and is in every failure message. A Zod rule
 * LOOSER than the value object cannot show here: the request is refused either way. NUL and unpaired surrogates are
 * among the generated inputs.
 */
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { updateTenantConfiguration } from '../../../modules/tenant/index.ts';
import type { UnitOfWorkRunner } from '../../../platform/testing/index.ts';
import { seededUserId } from '../../support/ids.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens } from '../../support/companies.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { describeInput, edgeInputs, TEXT_FIELDS, verdict, type TextField } from '../../support/phase1/edge-inputs.ts';
import { patchBody, snapshot, tenantBuilt } from '../../support/phase1/tenant-app.ts';
import { companyState, errorName } from '../../support/phase1/tenant-db.ts';

let h: Harness;
let app: Express;
let runner: UnitOfWorkRunner;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  ({ app, runner } = await tenantBuilt(h));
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

/** Compared without `expect`, so that a difference is reported with its field, input and seed. */
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

describe('G1-47 the API and the value objects agree', () => {
  it.each(TEXT_FIELDS)('G1-47: %s', async (field) => {
    const viaApi = await freshCompany(h);
    const direct = await freshCompany(h);
    const token = companyTokens(viaApi).ceo();
    const column = async (id: string) => (await companyState(h, id)).configuration![COLUMN[field]] as string | null;
    const problems: string[] = [];
    for (const input of edgeInputs(field)) {
      const expected = verdict(field, input);
      const before = await snapshot(h, viaApi);
      const res = await patchBody(app, token, { [field]: input });
      const label = describeInput(field, input);
      // Before the direct call runs, which may write: a refused PATCH left everything as it was.
      if (res.status !== 200 && !same(await snapshot(h, viaApi), before)) problems.push(`${label}: PATCH ${res.status} changed rows`);
      const beforeDirect = await snapshot(h, direct);
      const useCase = await runner
        .run('tenant', h.userContext({ companyId: direct, role: 'ceo', userId: seededUserId(direct, 'ceo') }), (uow) => updateTenantConfiguration(uow, { [field]: input }))
        .then(() => 'accepted', errorName);
      if (useCase !== 'accepted' && !same(await snapshot(h, direct), beforeDirect)) problems.push(`${label}: the refused use case changed rows`);
      if (res.status !== 200 && res.status !== 400) problems.push(`${label}: PATCH ${res.status}`);
      if (useCase !== 'accepted' && useCase !== 'InvalidValueError') problems.push(`${label}: use case ${useCase}`);
      const api = res.status === 200;
      if (api !== (useCase === 'accepted')) problems.push(`${label}: PATCH ${res.status}, use case ${useCase}`);
      if (api !== expected.accepted) problems.push(`${label}: PATCH ${res.status}, spec says ${expected.accepted ? 'accept' : 'refuse'}`);
      if (api) {
        if ((await column(viaApi)) !== expected.stored || (await column(direct)) !== expected.stored) problems.push(`${label}: not stored trimmed`);
      } else {
        if (res.body.error?.code !== 'VALIDATION_ERROR') problems.push(`${label}: ${res.body.error?.code}`);
      }
    }
    expect(problems).toEqual([]);
  }, 120_000);
});
