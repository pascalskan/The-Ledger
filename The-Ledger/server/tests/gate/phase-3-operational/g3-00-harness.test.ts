/**
 * G3-00: the Phase 3 harness itself (support/phase3/part-1.ts), so that a later row's "S" or audit assertion rests on
 * readers that have been seen to read. Spec: docs/backend/phases/PHASE-3-operational.md 9.1.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { auditEntries, operationalApp, operationalState, recordedEvents, seedClient, seedOperational } from '../../support/phase3/part-1.ts';
import { seedAuditRow, seedOutboxRow } from '../../support/role-sql.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

describe('G3-00 harness', () => {
  it('G3-00: the audit and event readers return a written row, by company and object', async () => {
    const source = await seedAuditRow(h);
    const entries = await auditEntries(h, h.ids.companyA, { sourceObjectId: source });
    expect(entries.map((e) => [e.entry_type, e.actor_role])).toEqual([['gate_test_probe', 'pm']]);
    expect(await auditEntries(h, h.ids.companyB, { sourceObjectId: source })).toEqual([]);
    const before = (await recordedEvents(h, h.ids.companyA, { type: 'GateProbeRecorded' })).length;
    await seedOutboxRow(h);
    expect(await recordedEvents(h, h.ids.companyA, { type: 'GateProbeRecorded' })).toHaveLength(before + 1);
    expect(await recordedEvents(h, h.ids.companyB, { type: 'GateProbeRecorded' })).toEqual([]);
  });

  it('G3-00: the seed fills every part 3.1 table, and S sees one write', async () => {
    const seed = await seedOperational(h);
    const before = await operationalState(h, seed.companyId);
    // `previous_addresses` is not seeded: only an edit writes to it. Tables of later parts are not asked about.
    const seeded = ['clients', 'sites', 'site_contacts', 'worker_profiles', 'pm_profiles', 'worker_rates'];
    expect(seeded.filter((table) => (before.rows[table]?.length ?? 0) === 0)).toEqual([]);
    expect(await operationalState(h, seed.companyId)).toEqual(before);
    await seedClient(h, seed.companyId, seed.ceo.userId);
    const after = await operationalState(h, seed.companyId);
    expect(after.rows.clients).toHaveLength(before.rows.clients!.length + 1);
  });

  it('G3-00: the app builds with the real tenant, identity and Operational modules', async () => {
    const { app } = await operationalApp(h);
    expect(app).toBeDefined();
  });
});
