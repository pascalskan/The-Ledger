/**
 * The approved record behind a usage row (Phase 5 spec §3.7, §11.2). From part 5.2 a movement of usage and an
 * asset's history name a financial record by a key: the record is made here by the owner, with its submission, its
 * line and its approval, in one transaction, by the helper of Phase 5 §9.1. Its author and approver are its own, so
 * that no test's person gains a shift or an assignment.
 */
import { randomUUID } from 'node:crypto';
import type { Harness } from '../harness.ts';
import { approveSubmission, committed, equipmentUsage, inventoryMutation, openSubmission, pendingReport } from '../phase5/seeds.ts';

export type Approved = {
  readonly companyId: string;
  readonly jobId: string;
  readonly recordId: string;
  readonly submissionId: string;
} & ({ readonly itemId: string; readonly locationId: string; readonly quantity: string } | { readonly assetId: string; readonly minutes: number });

/** Makes the record, once: a second call for the same id does nothing. */
export async function approved(h: Harness, a: Approved): Promise<void> {
  const there = await h.ownerQuery('SELECT 1 FROM financial.records WHERE company_id = $1 AND record_id = $2', [a.companyId, a.recordId]);
  if (there.rows.length > 0) return;
  const [authorId, approverId, assignmentId, shiftId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const c5 = a.companyId;
  await committed(h, async (c) => {
    await c.query(`INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Author'), ($1, $3, 'Approver')`, [c5, authorId, approverId]);
    await c.query(`INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $3)`, [c5, authorId, approverId]);
    await c.query(
      'INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by) VALUES ($1, $2, $3, $4, $5)',
      [c5, assignmentId, a.jobId, authorId, approverId],
    );
    await c.query('INSERT INTO operational.shift_keys (company_id, shift_id) VALUES ($1, $2)', [c5, shiftId]);
    await c.query(
      `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at,
         break_minutes, recorded_by, start_received_at, end_received_at, offline_queued)
       VALUES ($1, $2, $3, $4, $5, 'ended', now() - interval '3 hours', now() - interval '2 hours', 0, $5, now(), now(), false)`,
      [c5, shiftId, assignmentId, a.jobId, authorId],
    );
    const shift = { shiftId, companyId: c5, jobId: a.jobId, workerId: authorId, assignmentId, startedAt: '', endedAt: '' };
    await pendingReport(c, shift, {
      id: a.submissionId,
      ...('itemId' in a ? { stock: [{ itemId: a.itemId, quantity: a.quantity }] } : { equipment: [{ assetId: a.assetId, minutes: a.minutes }] }),
    });
    await openSubmission(c, c5, a.submissionId, approverId);
    await approveSubmission(c, c5, a.submissionId, approverId);
    const over = { recordId: a.recordId };
    if ('itemId' in a) await inventoryMutation(c, c5, a.submissionId, { lineNo: 1, locationId: a.locationId, unitCost: '1' }, over);
    else await equipmentUsage(c, c5, a.submissionId, { lineNo: 1, costModel: 'per_use', costRate: '1' }, over);
  });
}

/**
 * The record behind a row about to be put into `inventory`: a usage movement or an asset's usage. `honest` takes the
 * place of what the row says where the row is forged on purpose.
 */
export async function approvedFor(h: Harness, row: Record<string, unknown>, honest: Record<string, unknown> = {}): Promise<void> {
  const r = { ...row, ...honest } as Record<string, any>;
  const common = { companyId: r.company_id, jobId: r.job_id, submissionId: r.submission_id };
  if (r.source_mutation_id !== undefined) {
    await approved(h, { ...common, recordId: r.source_mutation_id, itemId: r.stock_item_id, locationId: r.location_id, quantity: String(r.quantity).replace('-', '') });
  } else {
    await approved(h, { ...common, recordId: r.equipment_record_id, assetId: r.asset_id, minutes: r.duration_minutes });
  }
}
