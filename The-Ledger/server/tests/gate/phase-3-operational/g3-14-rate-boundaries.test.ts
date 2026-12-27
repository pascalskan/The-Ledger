/**
 * G3-14: the rate boundary rules of 4.4 on planted trees and on the real tree. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.4 item 2 and 9.3. The rules are support/phase3/rate-boundaries.ts.
 */
import { describe, expect, it } from 'vitest';
import { readBoundaryInputs } from '../../support/boundary-scanner.ts';
import { BASE_TREE, RATE_FIXTURES, rateTree } from '../../support/phase3/rate-boundary-fixtures.ts';
import { analyseRateBoundaries, RATE_FILES, rateTableObjects } from '../../support/phase3/rate-boundaries.ts';

describe('G3-14 the rate rules on planted trees', () => {
  it('G3-14: control, the tree the fixtures are planted in breaks nothing', () => {
    expect(analyseRateBoundaries(BASE_TREE)).toEqual([]);
    expect(rateTableObjects(BASE_TREE)).toEqual(['workerRates', 'jobWorkerRates', 'rateRequests']);
  });

  it.each(RATE_FIXTURES.map((fixture) => [fixture.name, fixture] as const))('G3-14: %s', (_name, fixture) => {
    const found = analyseRateBoundaries(rateTree(fixture));
    expect(found.filter((v) => v.file !== fixture.path)).toEqual([]);
    expect([...new Set(found.map((v) => v.rule))]).toEqual(fixture.rule === undefined ? [] : [fixture.rule]);
  });
});

describe('G3-14 the real tree', () => {
  it('G3-14: the rate files are there, and no file breaks a rate rule', () => {
    const { sources } = readBoundaryInputs();
    const paths = sources.map((s) => s.path);
    // Without the files every rule would hold of nothing.
    expect(Object.values(RATE_FILES).filter((file) => !paths.includes(file)), 'missing').toEqual([]);
    // `job_worker_rates` and `rate_requests` arrive with part 3.2.
    expect(rateTableObjects(sources).length).toBeGreaterThan(0);
    expect(analyseRateBoundaries(sources)).toEqual([]);
  });
});
