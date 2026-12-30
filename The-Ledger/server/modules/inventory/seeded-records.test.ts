import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// The approved record behind a usage row (Phase 5 spec §3.7, §11.2): from part 5.2 a movement of usage
// and an equipment's history name a financial record by a key. Made as the owner, a submission with its
// line, its approval and the record in one transaction, which the triggers ask of anyone.

interface Client {
  query(text: string, values?: unknown[]): Promise<unknown>;
}
interface Owner {
  inTransaction<T>(work: (client: Client) => Promise<T>): Promise<T>;
}

export interface UsageOf {
  readonly companyId: string;
  readonly jobId: string;
}

type Line =
  | { readonly itemId: string; readonly locationId: string; readonly quantity: string }
  | { readonly assetId: string; readonly durationMinutes: number };

export async function seedUsageRecord(
  owner: Owner,
  of: UsageOf,
  line: Line,
  /** The id an event already carries; a new one without it. */
  id: string = randomUUID(),
): Promise<{ recordId: string; submissionId: string }> {
  // A report is of a shift of its author on that job: an author and an approver of the helper's own, so
  // that no test's person gains a shift or an assignment.
  const recordId = id;
  const [submissionId, shiftId, assignmentId, authorId, approverId] = Array.from({ length: 5 }, () => randomUUID()) as [
    string, string, string, string, string,
  ];
  const stock = "itemId" in line;
  await owner.inTransaction(async (client) => {
    const run = (text: string, ...values: unknown[]) => client.query(text, [of.companyId, ...values]);
    await run(
      "INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Author'), ($1, $3, 'Approver')",
      authorId, approverId,
    );
    await run(
      `INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by)
       VALUES ($1, $2, 'employee', $3)`,
      authorId, approverId,
    );
    await run(
      `INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by)
       VALUES ($1, $2, $3, $4, $5)`,
      assignmentId, of.jobId, authorId, approverId,
    );
    await run("INSERT INTO operational.shift_keys (company_id, shift_id) VALUES ($1, $2)", shiftId);
    await run(
      `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at,
         ended_at, break_minutes, recorded_by, start_received_at, end_received_at, offline_queued)
       VALUES ($1, $2, $3, $4, $5, 'ended', now() - interval '3 hours', now() - interval '2 hours', 0, $5, now(), now(),
         false)`,
      shiftId, assignmentId, of.jobId, authorId,
    );
    await run(
      `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id,
         requires_ceo) VALUES ($1, $2, 'report', $3, $4, $5, false)`,
      submissionId, of.jobId, authorId, shiftId,
    );
    await run(
      "INSERT INTO review.report_submissions (company_id, submission_id, work_summary) VALUES ($1, $2, 'Done')",
      submissionId,
    );
    if (stock) {
      await run(
        `INSERT INTO review.report_stock_lines (company_id, submission_id, line_no, stock_item_id, quantity, unit)
         VALUES ($1, $2, 1, $3, $4, 'l')`,
        submissionId, line.itemId, line.quantity,
      );
    } else {
      await run(
        `INSERT INTO review.report_equipment_lines (company_id, submission_id, line_no, asset_id, duration_minutes)
         VALUES ($1, $2, 1, $3, $4)`,
        submissionId, line.assetId, line.durationMinutes,
      );
    }
    await run(
      `UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $3
        WHERE company_id = $1 AND submission_id = $2`,
      submissionId, approverId,
    );
    await run(
      `UPDATE review.submissions SET status = 'approved', decided_by = $3, decided_at = clock_timestamp()
        WHERE company_id = $1 AND submission_id = $2`,
      submissionId, approverId,
    );
    // At a cost of 1 a unit, and 1 a use: the amount the database works out.
    await run(
      `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
         amount, currency, approved_by, approved_at)
       SELECT company_id, $3, $4, job_id, submission_id, 1, submitter_id, $5::numeric, 'GBP', decided_by, decided_at
         FROM review.submissions WHERE company_id = $1 AND submission_id = $2`,
      submissionId, recordId, stock ? "inventory_mutation" : "equipment_usage_record", stock ? line.quantity : "1.00",
    );
    if (stock) {
      await run(
        `INSERT INTO financial.inventory_mutations (company_id, record_id, stock_item_id, quantity, unit, location_id,
           unit_cost) VALUES ($1, $2, $3, $4, 'l', $5, 1)`,
        recordId, line.itemId, line.quantity, line.locationId,
      );
    } else {
      await run(
        `INSERT INTO financial.equipment_usage_records (company_id, record_id, asset_id, duration_minutes, cost_model,
           cost_rate) VALUES ($1, $2, $3, $4, 'per_use', 1)`,
        recordId, line.assetId, line.durationMinutes,
      );
    }
  });
  return { recordId, submissionId };
}

describe("the seeding helper of approved usage", () => {
  it("is a helper for the module's database tests", () => {
    expect(typeof seedUsageRecord).toBe("function");
  });
});

/**
 * A void or adjustment of a stock record that `seedUsageRecord` made, as an approval writes it: the
 * request, the correction record and the record's status in one transaction. A movement of correction
 * names it by a key (4a §4.16). The record's unit cost is 1, so its amount is its quantity.
 */
export async function seedCorrectionRecord(
  owner: Owner,
  companyId: string,
  recordId: string,
  by: string,
  /** The quantity an adjustment records; `null` for a void. */
  quantity: string | null,
): Promise<string> {
  const [requestId, correctionId] = [randomUUID(), randomUUID()];
  await owner.inTransaction(async (client) => {
    const run = (text: string, ...values: unknown[]) => client.query(text, [companyId, ...values]);
    const kind = quantity === null ? "void" : "adjustment";
    await run(
      `INSERT INTO financial.correction_requests (company_id, request_id, record_id, kind, reason, new_quantity,
         base_sequence, requested_by)
       SELECT $1, $2, $3, $4, 'Entered on the wrong job', $5::numeric, count(*), $6
         FROM financial.correction_records WHERE company_id = $1 AND record_id = $3`,
      requestId, recordId, kind, quantity, by,
    );
    await run(
      `UPDATE financial.correction_requests SET status = 'approved', decided_by = $3, decided_at = clock_timestamp()
        WHERE company_id = $1 AND request_id = $2`,
      requestId, by,
    );
    await run(
      `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind, job_id,
         currency, previous_amount, corrected_amount, corrected_quantity, corrected_unit_value, approved_by, approved_at)
       SELECT q.company_id, $2, q.request_id, r.record_id, q.base_sequence + 1, q.kind, r.job_id, r.currency,
              coalesce((SELECT corrected_amount FROM financial.correction_records AS c
                         WHERE c.company_id = $1 AND c.record_id = r.record_id ORDER BY sequence DESC LIMIT 1), r.amount),
              coalesce(q.new_quantity, 0), coalesce(q.new_quantity, 0), 1, q.decided_by, q.decided_at
         FROM financial.correction_requests AS q
         JOIN financial.records AS r ON r.company_id = q.company_id AND r.record_id = q.record_id
        WHERE q.company_id = $1 AND q.request_id = $3`,
      correctionId, requestId,
    );
    await run(
      `UPDATE financial.records SET status = CASE $3 WHEN 'void' THEN 'voided' ELSE 'adjusted' END
        WHERE company_id = $1 AND record_id = $2`,
      recordId, kind,
    );
  });
  return correctionId;
}
