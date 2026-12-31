/**
 * The real chain of Phase 5 (spec 9.1 "Seams"): tenant, identity, Operational, Review Centre, Inventory (taking approved
 * usage) and Financial, with no fake port and no fake catalogue. Records are made through the approve routes. The same
 * modules run the real outbox worker.
 */
import { createFinancialNormalizationModule } from '../../../modules/financial_normalization/index.ts';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import type { Harness, TestWorker } from '../harness.ts';
import { runUntilIdle } from '../outbox-helpers.ts';
import { intakeGate, post, realModules, report, sent, tokenFor, type Body, type IntakeGate } from '../phase4/intake.ts';
import { open, type Bench, type Kind } from '../phase4/review.ts';
import { endedShift, type SeededShift } from '../phase4/seeds.ts';
import { seedMovement } from '../phase4a/seeds.ts';
import { seedWorld, type World } from './world.ts';

/** The catalogue is Inventory's: no test catalogue is injected. */
// `requireApprovalEffects: undefined` leaves the factory's own default: `realModules` would otherwise set `false`.
const REVIEW = { usageCatalogue: undefined, requireApprovalEffects: undefined, requireUnfinishedAssets: true, requireUnfinishedCorrections: true };
const BESIDE = (): ModuleRegistration[] => [createInventoryModule({ consumeUsage: true }), createFinancialNormalizationModule()];

export const appModules = async (): Promise<ModuleRegistration[]> => [...(await realModules(REVIEW, () => new Date(), true)), ...BESIDE()];

export interface Gate5 extends IntakeGate {
  readonly worker: TestWorker;
}
export async function gate5(h: Harness, more: readonly ModuleRegistration[] = []): Promise<Gate5> {
  const made = await intakeGate(h, { review: REVIEW, extraModules: [...BESIDE(), ...more], requireArchivedEquipment: true });
  const worker = await h.createTestWorker({ modules: await appModules(), settings: { maxAttempts: 1 } });
  return { ...made, worker };
}

export interface Tokens {
  c1: string;
  c2: string;
  p1: string;
  p2: string;
  w1: string;
  w2: string;
}
/** A company of 9.1 with ten of each item in the depot, and everyone signed in. */
export async function company5(h: Harness): Promise<{ w: World; t: Tokens }> {
  const w = await seedWorld(h);
  for (const itemId of w.items) await seedMovement(h, w as never, { itemId, locationId: w.depot, quantity: '10' });
  const [c1, c2, p1, p2, w1, w2] = await Promise.all(
    [w.ceo, w.ceo2, w.pm1, w.pm2, w.worker1, w.worker2].map((user) => tokenFor(h, user)),
  );
  return { w, t: { c1: c1!, c2: c2!, p1: p1!, p2: p2!, w1: w1!, w2: w2! } };
}

const asBench = (g: Gate5) => g as unknown as Bench;
export async function approval(g: Gate5, token: string, kind: Kind, id: string, more: Body = {}) {
  const opened = sent(await open(asBench(g), token, kind, id), 200);
  return post(g.gate, token, `/${kind}/${id}/approve`, { reviewToken: opened.reviewToken, ...more });
}
export const approved = async (g: Gate5, token: string, kind: Kind, id: string, more: Body = {}) =>
  sent(await approval(g, token, kind, id, more), 200, `${kind} approval`);

export async function reportSent(h: Harness, g: Gate5, w: World, token: string, lines: Body, shift?: SeededShift): Promise<string> {
  const on = shift ?? (await endedShift(h, w));
  const body = report(on.shiftId, lines);
  sent(await post(g.gate, token, '/me/reports', body));
  return body.submissionId as string;
}

export interface Row5 {
  [column: string]: any;
}
/** The records of a submission with their kind's columns, header first in name. */
export async function recordsOf(h: Harness, submissionId: string): Promise<Row5[]> {
  const found = await h.ownerQuery<Row5>(
    `SELECT r.*, r.approved_at = s.decided_at AS at_decision, to_jsonb(t) AS entry, to_jsonb(e) AS cost, to_jsonb(m) AS stock,
            to_jsonb(u) AS equipment, to_jsonb(l) AS line
       FROM financial.records r
       JOIN review.submissions s USING (company_id, submission_id)
       LEFT JOIN financial.timesheet_entries t USING (company_id, record_id)
       LEFT JOIN financial.expense_entries e USING (company_id, record_id)
       LEFT JOIN financial.inventory_mutations m USING (company_id, record_id)
       LEFT JOIN financial.equipment_usage_records u USING (company_id, record_id)
       LEFT JOIN financial.invoice_line_items l USING (company_id, record_id)
      WHERE r.submission_id = $1 ORDER BY r.record_type, r.line_no`,
    [submissionId],
  );
  return found.rows;
}

export const eventsOf = async (h: Harness, companyId: string, type?: string) =>
  (
    await h.ownerQuery<Row5>(
      `SELECT event_id, event_type, source_module, job_id, payload FROM intelligence.event_outbox
        WHERE company_id = $1 AND ($2::text IS NULL OR event_type = $2) ORDER BY created_at, outbox_id`,
      [companyId, type ?? null],
    )
  ).rows;

/** Runs the worker over every event of the company that still waits. */
export async function deliver5(h: Harness, g: Gate5, companyId: string): Promise<void> {
  const waiting = await h.ownerQuery<{ event_id: string }>(
    `SELECT event_id FROM intelligence.event_outbox WHERE company_id = $1 AND status <> 'delivered'`,
    [companyId],
  );
  await runUntilIdle([g.worker], h, waiting.rows.map((row) => row.event_id), 60);
}

/** Every row the approval of a submission could leave: decision, records, audit, events, levels. */
export async function footprint(h: Harness, companyId: string): Promise<unknown> {
  const one = async (sql: string) => (await h.ownerQuery(sql, [companyId])).rows;
  return {
    decided: await one(`SELECT submission_id, status FROM review.submissions WHERE company_id = $1 ORDER BY submission_id`),
    records: await one(`SELECT record_id FROM financial.records WHERE company_id = $1 ORDER BY record_id`),
    audit: await one(`SELECT count(*)::int AS n FROM audit.audit_entries WHERE company_id = $1`),
    events: await one(`SELECT count(*)::int AS n FROM intelligence.event_outbox WHERE company_id = $1`),
    levels: await one(`SELECT stock_item_id, location_id, quantity_available FROM inventory.stock_levels WHERE company_id = $1 ORDER BY 1, 2`),
  };
}

/** Makes one insert fail, by an owner's trigger, until `restore`. */
export async function failingInsert(h: Harness, table: string, when = 'true'): Promise<() => Promise<void>> {
  const [schema] = table.split('.');
  await h.ownerQuery(
    `CREATE OR REPLACE FUNCTION ${schema}.gate_fail() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
     BEGIN RAISE EXCEPTION 'gate: this write fails'; END $$`,
  );
  await h.ownerQuery(`CREATE TRIGGER aaa_gate_fail BEFORE INSERT ON ${table} FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION ${schema}.gate_fail()`);
  return async () => {
    await h.ownerQuery(`DROP TRIGGER aaa_gate_fail ON ${table}`);
    await h.ownerQuery(`DROP FUNCTION ${schema}.gate_fail()`);
  };
}
