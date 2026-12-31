/**
 * G6-62 and the volume of G6-43 (PHASE-6 9.2): 100,000 entries. In a file of its own, last: the rows stay. The entries
 * and their rows are copied by the owner from one that went the real way.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { acct } from '../../support/phase6/app.ts';
import { at, manyCosts } from '../../support/phase6/expenses.ts';
import { entryOf, Stage, type Company } from '../../support/phase6/send.ts';

const MANY = 100_000;
let h: Harness;
let s: Stage;
let c: Company;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await Stage.open(h);
  c = await s.company();
  // approved long ago, so that they are not the sweep's recent page
  await manyCosts(h, { w: c.w, direct: { recordId: c.record } } as never, MANY, at(-60));
  const [columns] = await s.rows(`SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) AS names
    FROM information_schema.columns WHERE table_schema = 'accounting' AND table_name = 'sync_records' AND is_generated = 'NEVER'`);
  const client = await s.holdingOpen();
  await client.query('SET LOCAL session_replication_role = replica');
  await client.query(
    `INSERT INTO accounting.sync_records (${columns!.names})
     SELECT ${columns!.names} FROM (
       SELECT (jsonb_populate_record(r, jsonb_build_object('sync_id', gen_random_uuid(), 'record_id', e.record_id,
                'reference', 'ledger:' || e.record_id, 'queued_at', clock_timestamp() - interval '1 day',
                'created_at', clock_timestamp() - interval '1 day' + (random() * interval '1 hour')))).*
         FROM accounting.sync_records r, financial.expense_entries e
        WHERE r.company_id = $1 AND r.record_id = $2 AND e.company_id = $1 AND e.record_id <> $2) AS copy`,
    [c.id, c.record],
  );
  await client.query('COMMIT');
  await client.end();
  await s.rows('ANALYZE accounting.sync_records');
  await s.rows('ANALYZE financial.records');
  await s.rows('ANALYZE financial.expense_entries');
  await s.rows('ANALYZE financial.correction_records');
}, 600_000);
afterAll(async () => {
  await s?.close();
  await h?.close();
});

interface Sent {
  readonly text: string;
  readonly values: unknown[];
}
/** The statements the work sends, with their values: the plan is that of these values. */
async function captured(work: () => Promise<unknown>): Promise<Sent[]> {
  const proto = (pg as unknown as { Query: { prototype: { submit: (connection: object) => unknown } } }).Query.prototype;
  const original = proto.submit;
  const sent: Sent[] = [];
  proto.submit = function (this: { text?: string; values?: unknown[] }, connection: object) {
    sent.push({ text: String(this.text ?? ''), values: [...(this.values ?? [])] });
    return original.call(this, connection);
  };
  try {
    await work();
  } finally {
    proto.submit = original;
  }
  return sent;
}
/** As the worker, rolled back. */
async function explain(q: Sent, analyze = false): Promise<string> {
  const client = await s.holdingOpen();
  try {
    await client.query('SET LOCAL ROLE ledger_worker');
    const res = await client.query(`EXPLAIN ${analyze ? '(ANALYZE) ' : ''}${q.text}`, q.values);
    return res.rows.map((r) => r['QUERY PLAN']).join('\n');
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
}
const seqScan = /Seq Scan on (sync_records|sync_attempts|records|expense_entries)\b/;
const claimsOf = (sent: Sent[]) => sent.filter((q) => /SKIP LOCKED/i.test(q.text) && /sync_records/.test(q.text) && /queued_at/i.test(q.text));
async function claimsUseIndexes(sent: Sent[]) {
  const claims = claimsOf(sent);
  expect(claims.length).toBeGreaterThan(0);
  expect(await explain(claims[0]!)).not.toMatch(seqScan);
}

describe('G6-43 volume', () => {
  it('G6-43: 100,000 unrequested rows older than the requested one: that one goes, alone', async () => {
    await s.ask(c, { recordIds: [c.record] });
    const sent = await captured(() => s.a.send());
    await s.booksHold(c, entryOf(c.w), ['create']);
    expect(s.books.calls).toHaveLength(1);
    await claimsUseIndexes(sent);
  }, 120_000);
});

describe('G6-62 at 100,000 entries', () => {
  it('G6-62: the record list pages through all of them, each once', async () => {
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const res = await acct(s.g, 'get', `/records?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, c.t.c1);
      expect(res.status).toBe(200);
      for (const row of res.body.data) seen.add(row.recordId);
      cursor = res.body.pagination.hasMore ? res.body.pagination.nextCursor : undefined;
    } while (cursor);
    expect(seen.size).toBe(MANY + 1);
    expect((await acct(s.g, 'get', '/summary', c.t.c1)).status).toBe(200);
  }, 300_000);

  it('G6-62: a send request for all is one insert and writes no row', async () => {
    const asked = (await captured(() => s.ask(c, { requestId: randomUUID(), all: true }))).map((q) => q.text);
    expect(asked.filter((t) => /insert into "?accounting"?\."?send_requests/i.test(t))).toHaveLength(1);
    expect(asked.filter((t) => /(update|insert into) "?accounting"?\."?sync_records/i.test(t))).toEqual([]);
    await claimsUseIndexes(await captured(() => s.a.send()));
  }, 120_000);

  it('G6-62: the automatic claim uses the indexes', async () => {
    await s.rows(`UPDATE accounting.settings SET sync_mode = 'automatic', version = version + 1 WHERE company_id = $1`, [c.id]);
    await claimsUseIndexes(await captured(() => s.a.send()));
  }, 120_000);

  it('G6-62: a sweep’s reads of the views: by index, or (a full-pass page) inside 2 s', async () => {
    const reads = (await captured(() => s.a.sweep())).filter((q) => /^\s*(select|with)/i.test(q.text) && /"?financial"?\./i.test(q.text));
    expect(reads.length).toBeGreaterThan(0);
    for (const q of reads) {
      const made = await explain(q, true);
      if (seqScan.test(made)) expect([q.text, Number(/Execution Time: ([\d.]+)/.exec(made)![1]) < 2_000]).toEqual([q.text, true]);
    }
  }, 120_000);
});
