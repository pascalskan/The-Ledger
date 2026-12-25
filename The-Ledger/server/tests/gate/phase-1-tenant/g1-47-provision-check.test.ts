/** G1-47: `checkProvisionInput` accepts exactly what the text rule accepts (spec 4.1, 4.5). */
import '../../support/phase1/sweep.ts';
import { describe, expect, it } from 'vitest';
import { checkProvisionInput } from '../../../modules/tenant/admin.ts';
import { describeInput, edgeInputs, verdict } from '../../support/phase1/edge-inputs.ts';
import { errorName, operator } from '../../support/phase1/tenant-db.ts';

describe('G1-47 the provisioning check', () => {
  it('G1-47: the provisioning check accepts exactly the legal names PATCH accepts', () => {
    const problems = edgeInputs('legalName').flatMap((input) => {
      let outcome = 'accepted';
      try {
        checkProvisionInput({ operator: operator('provision'), name: input, planCode: 'standard', defaultCurrency: 'GBP' });
      } catch (error) {
        outcome = errorName(error);
      }
      const expected = verdict('legalName', input).accepted ? 'accepted' : 'InvalidValueError';
      return outcome === expected ? [] : [`${describeInput('legalName', input)}: ${outcome}`];
    });
    expect(problems).toEqual([]);
  });
});
