/**
 * G3-182: the grace given to rows removed before the column was there. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.5 and 9.12. Job A4.
 *
 * This file drops and rebuilds the test database, as G2-03 does; `afterAll` restores the whole schema.
 * Red under: no backfill, a backfill of 3 calendar days, or one that writes current rows.
 */
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, runMigrations } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { journal, migrationsUpTo, rebuild } from '../../support/phase2/migrations.ts';
import { seedOperational, seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { seedAssignment, seedJob } from '../../support/phase3/part-2.ts';

let h: Harness;
let partial: string | undefined;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  if (partial !== undefined) rmSync(partial, { recursive: true, force: true });
  try {
    await rebuild(h);
  } finally {
    await h?.close();
  }
}, 120_000);

describe('G3-182 the upgrade', () => {
  it('G3-182: a removed assignment gets removed_at plus 72 hours across a clock change; a current one gets none', async () => {
    const adds = journal().findIndex((e) => readFileSync(join(MIGRATIONS_FOLDER, `${e.tag}.sql`), 'utf8').includes('items_until'));
    expect(adds, 'needs A4: a migration that names items_until').toBeGreaterThan(0);
    partial = migrationsUpTo(adds);
    await rebuild(h, partial);

    const a = await seedOperational(h);
    await seedWorkerProfile(h, a.companyId, a.worker2.userId, a.ceo.userId);
    const jobId = await seedJob(h, a.companyId, { siteId: a.siteId, clientId: a.clientId, createdBy: a.ceo.userId, assignedPmId: a.pm1.userId });
    const assignedAt = '2026-03-20T12:00:00.000Z';
    const gone = await seedAssignment(h, a.companyId, jobId, a.worker1.userId, a.ceo.userId, { assignedAt });
    const current = await seedAssignment(h, a.companyId, jobId, a.worker2.userId, a.ceo.userId, { assignedAt });
    // The clocks of London move on 29 March 2026, inside the 72 hours that follow.
    await h.ownerQuery(
      `UPDATE operational.job_assignments SET removed_at = '2026-03-28T12:00:00Z', removed_by = $2 WHERE assignment_id = $1`,
      [gone, a.ceo.userId],
    );

    await h.pools.owner.withClient(async (client) => {
      await client.query(`SET TIME ZONE 'Europe/London'`);
      try {
        await runMigrations(client);
      } finally {
        await client.query('RESET TIME ZONE');
      }
    });

    const found = await h.ownerQuery<{ assignment_id: string; items_until: Date | null }>(
      'SELECT assignment_id, items_until FROM operational.job_assignments WHERE job_id = $1', [jobId],
    );
    expect(Object.fromEntries(found.rows.map((r) => [r.assignment_id, r.items_until?.toISOString() ?? null]))).toEqual({
      [gone]: '2026-03-31T12:00:00.000Z',
      [current]: null,
    });
  }, 120_000);
});
