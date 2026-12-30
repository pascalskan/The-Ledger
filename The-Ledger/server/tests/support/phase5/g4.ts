/** What several of the corrections' rows read back (spec 9.5): the "S" of 9.1, and the records as stored. */
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import { footprint, type Gate5 } from './app.ts';
import { ask, askBody, type Asking, type Values } from './corrections.ts';

/** Everything a refused or repeated correction must leave alone. */
export async function written(h: Harness, companyId: string): Promise<unknown> {
  const rows = async (sql: string) => (await h.ownerQuery(sql, [companyId])).rows;
  return {
    ...((await footprint(h, companyId)) as object),
    status: await rows('SELECT record_id, status FROM financial.records WHERE company_id = $1 ORDER BY record_id'),
    requests: await rows('SELECT to_jsonb(q)::text AS q FROM financial.correction_requests q WHERE company_id = $1 ORDER BY 1'),
    corrections: await rows('SELECT to_jsonb(c)::text AS c FROM financial.correction_records c WHERE company_id = $1 ORDER BY 1'),
  };
}

/** `work` writes nothing in this company. */
export async function untouched5<T>(h: Harness, companyId: string, work: () => Promise<T>): Promise<T> {
  const before = await written(h, companyId);
  const made = await work();
  expect(await written(h, companyId)).toEqual(before);
  return made;
}

/** A request refused with this status and code, with nothing written. Its error's details. */
export async function refusedAsk(
  h: Harness, g: Gate5, companyId: string, token: string, recordId: string, values: Values,
  status: number, code: string, more: Asking & { label?: string } = {},
): Promise<unknown> {
  const { label, ...asking } = more;
  const body = await askBody(g, token, recordId, values, asking);
  return untouched5(h, companyId, async () => {
    const res = await ask(g, token, recordId, body);
    expect([label ?? values, res.status, res.body?.error?.code]).toEqual([label ?? values, status, code]);
    expect(res.body.data).toBeUndefined();
    return res.body.error.details;
  });
}

/** The record's header, but its status, and its kind's row: what no correction may change. */
export async function original(h: Harness, recordId: string): Promise<string> {
  const found = await h.ownerQuery<{ row: string }>(
    `SELECT jsonb_build_object('header', to_jsonb(r) - 'status', 'entry', to_jsonb(t), 'cost', to_jsonb(e), 'stock', to_jsonb(m),
              'equipment', to_jsonb(u), 'line', to_jsonb(l))::text AS row
       FROM financial.records r
       LEFT JOIN financial.timesheet_entries t USING (company_id, record_id)
       LEFT JOIN financial.expense_entries e USING (company_id, record_id)
       LEFT JOIN financial.inventory_mutations m USING (company_id, record_id)
       LEFT JOIN financial.equipment_usage_records u USING (company_id, record_id)
       LEFT JOIN financial.invoice_line_items l USING (company_id, record_id)
      WHERE r.record_id = $1`, [recordId]);
  return found.rows[0]!.row;
}
