/** PHASE-6a-client-portal.md §9, G6a-24: schema `portal` and its grants against §3, typed here from the plan. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { asOwner, asRole } from '../../support/phase1/db-outcome.ts';
import { seedRequest } from '../../support/phase6a/requests.ts';
import { seedWorld, worldGate, type World, type WorldGate } from '../../support/phase6a/world.ts';

/** `name:kind`, a `?` for a nullable column. u uuid, t timestamptz, s text, i integer, b bytea, f boolean. */
const TABLES: Readonly<Record<string, { columns: string; update: string }>> = {
  accounts: {
    columns: 'company_id:u account_id:u client_id:u email:s contact_name:s status:s all_sites:f last_login_at:t? deactivated_at:t? deactivated_by:u? created_by:u created_at:t updated_at:t',
    update: 'email contact_name status all_sites last_login_at deactivated_at deactivated_by updated_at',
  },
  account_sites: { columns: 'company_id:u account_id:u site_id:u added_by:u added_at:t removed_at:t? removed_by:u?', update: 'removed_at removed_by' },
  credentials: { columns: 'company_id:u account_id:u password_hash:s? changed_at:t', update: 'password_hash changed_at' },
  password_tokens: {
    columns: 'company_id:u token_id:u account_id:u purpose:s token_hash:b address_hash:b created_at:t expires_at:t used_at:t? superseded_at:t?',
    update: 'used_at superseded_at',
  },
  sessions: {
    columns: 'company_id:u session_id:u account_id:u created_at:t absolute_expires_at:t lifecycle_version:i client_switch_offs:i revoked_at:t? revoked_reason:s?',
    update: 'revoked_at revoked_reason',
  },
  refresh_tokens: { columns: 'company_id:u token_id:u session_id:u token_hash:b issued_at:t expires_at:t rotated_at:t?', update: 'rotated_at' },
  sign_in_attempts: { columns: 'address_hash:b purpose:s failure_count:i window_started_at:t blocked_until:t?', update: 'failure_count window_started_at blocked_until' },
  job_summaries: { columns: 'company_id:u job_id:u summary:s written_by:u updated_at:t', update: 'summary written_by updated_at' },
  staff_client_names: { columns: 'company_id:u user_id:u first_name:s role_label:s set_by:u updated_at:t', update: 'first_name role_label set_by updated_at' },
  // The size is that of the kept copy, known when it is named: the plan names only the key.
  uploads: { columns: 'company_id:u upload_id:u site_id:u job_id:u? content_type:s size_bytes:i declared_size_bytes:i storage_key:s? uploaded_by:u created_at:t', update: 'storage_key size_bytes' },
  document_shares: {
    columns: 'company_id:u share_id:u client_id:u site_id:u job_id:u? kind:s category:s title:s report_submission_id:u? source_file_id:u? upload_id:u? correction_no:i? work_summary:s? storage_key:s? content_type:s? size_bytes:i? status:s shared_by:u shared_at:t revoked_by:u? revoked_at:t?',
    update: 'status revoked_by revoked_at title work_summary',
  },
  share_observations: { columns: 'company_id:u share_id:u line_no:i type:s description:s', update: 'description' },
  client_requests: {
    columns: 'company_id:u request_id:u request_key:u client_id:u account_id:u type:s subject:s details:s site_id:u? job_id:u? status:s submitted_at:t acknowledged_by:u? acknowledged_at:t? started_by:u? started_at:t? resolved_by:u? resolved_at:t? resolution_note:s? declined_by:u? declined_at:t? decline_reason:s? closed_by:u? closed_at:t? resulting_job_id:u? linked_by:u? linked_at:t?',
    update: 'status subject details acknowledged_by acknowledged_at started_by started_at resolved_by resolved_at resolution_note declined_by declined_at decline_reason closed_by closed_at resulting_job_id linked_by linked_at',
  },
};
const KINDS: Record<string, string> = { u: 'uuid', t: 'timestamp with time zone', s: 'text', i: 'integer', b: 'bytea', f: 'boolean' };
/** The worker: what it reads, what it adds and what it changes (§3.5). */
const WORKER_READS = ['accounts', 'password_tokens', 'sessions'];
const WORKER_UPDATES: Record<string, string> = { password_tokens: 'superseded_at', sessions: 'revoked_at revoked_reason' };
const WORKER_INSERTS = ['password_tokens'];

let h: Harness;
let gate: WorldGate;
let w: World;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  gate = await worldGate(h);
  w = await seedWorld(h, gate);
}, 120_000);
afterAll(async () => {
  gate?.close();
  await h?.close();
});

const sorted = (list: string) => list.split(' ').sort();
const columns = async (table: string) =>
  (await h.ownerQuery<{ column_name: string; data_type: string; is_nullable: string }>(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'portal' AND table_name = $1`, [table])).rows;
// From pg_attribute: the privilege functions fail on a column that is not of the table they are asked about.
const holds = async (role: string, table: string, privilege: string): Promise<string[]> =>
  (await h.ownerQuery<{ name: string }>(
    `SELECT attname AS name FROM pg_attribute WHERE attrelid = ('portal.' || $2)::regclass AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege($1, attrelid, attnum, $3) ORDER BY 1`, [role, table, privilege])).rows.map((r) => r.name);

describe('G6a-24: the tables are those of §3', () => {
  it('no table more and none fewer', async () => {
    const found = (await h.ownerQuery<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'portal'`)).rows.map((r) => r.tablename);
    expect(found.sort()).toEqual(Object.keys(TABLES).sort());
  });

  it.each(Object.entries(TABLES))('%s has these columns, of these types', async (table, expected) => {
    const found = (await columns(table))
      // Set by the database for its own rule that a share starts in the transaction that makes it; §3 does not list it.
      .filter((c) => !(table === 'document_shares' && c.column_name === 'created_xact'))
      .map((c) => `${c.column_name} ${c.data_type}${c.is_nullable === 'YES' ? '?' : ''}`);
    const wanted = expected.columns.split(' ').map((entry) => {
      const [name, kind] = entry.split(':') as [string, string];
      return `${name} ${KINDS[kind[0]!]}${kind.endsWith('?') ? '?' : ''}`;
    });
    expect(found.sort()).toEqual(wanted.sort());
  });
});

describe('G6a-24: the grants', () => {
  it.each(Object.keys(TABLES))('ledger_app on %s: reads, adds, changes only what changes; no DELETE, no TRUNCATE', async (table) => {
    const all = (await columns(table)).map((c) => c.column_name).sort();
    expect(await holds('ledger_app', table, 'SELECT')).toEqual(all);
    // Links are the worker's to add: see the row below.
    if (table !== 'password_tokens') expect((await holds('ledger_app', table, 'INSERT')).length).toBeGreaterThan(0);
    expect(await holds('ledger_app', table, 'UPDATE')).toEqual(sorted(TABLES[table]!.update));
    for (const role of ['ledger_app', 'ledger_worker', 'ledger_runtime', 'public']) {
      const found = await h.ownerQuery<{ d: boolean; t: boolean }>(
        `SELECT has_table_privilege($1, 'portal.' || $2, 'DELETE') AS d, has_table_privilege($1, 'portal.' || $2, 'TRUNCATE') AS t`, [role, table]);
      expect(found.rows[0], role).toEqual({ d: false, t: false });
    }
  });

  // §3.5 says `ledger_app` adds to every table. It may not add a link: narrower than the plan. See the report.
  it.fails('ledger_app may add a link, as §3.5 says', async () => {
    expect((await holds('ledger_app', 'password_tokens', 'INSERT')).length).toBeGreaterThan(0);
  });

  it.each(Object.keys(TABLES))('ledger_worker on %s has only what sending a link and a suspension need', async (table) => {
    if (WORKER_READS.includes(table)) expect((await holds('ledger_worker', table, 'SELECT')).length).toBeGreaterThan(0);
    else expect(await holds('ledger_worker', table, 'SELECT')).toEqual([]);
    expect((await holds('ledger_worker', table, 'INSERT')).length > 0).toBe(WORKER_INSERTS.includes(table));
    expect(await holds('ledger_worker', table, 'UPDATE')).toEqual(WORKER_UPDATES[table] === undefined ? [] : sorted(WORKER_UPDATES[table]));
  });

  it.each(['ledger_runtime', 'public'])('%s has nothing', async (role) => {
    for (const table of Object.keys(TABLES)) {
      for (const privilege of ['SELECT', 'INSERT', 'UPDATE']) expect(await holds(role, table, privilege), `${table} ${privilege}`).toEqual([]);
    }
  });

  it('DELETE is refused as ledger_app and as the worker on every table', async () => {
    for (const table of Object.keys(TABLES)) {
      for (const role of ['ledger_app', 'ledger_worker'] as const) expect((await asRole(h, role, `DELETE FROM portal.${table}`)).code, `${role} ${table}`).toBe('42501');
    }
  });
});

describe('G6a-24: what the database itself holds to (§3.5)', () => {
  const request = async (status: 'open' | 'resolved' | 'declined' | 'closed') =>
    (await seedRequest(h, { companyId: w.f.users.companyId, clientId: w.x.c.clientId, accountId: w.x.account.accountId, by: w.f.users.ceo.userId, status })).requestId;
  const change = (set: string, id: string) => asOwner(h, `UPDATE portal.client_requests SET ${set} WHERE request_id = $1`, [id]);
  const refused = async (set: string, id: string) => expect(['23514', '55000', '23502'], set).toContain((await change(set, id)).code);

  it('the content of a request never changes, but to [erased]', async () => {
    const id = await request('open');
    for (const set of [`subject = 'Another'`, `details = 'Another'`, `type = 'emergency'`, `client_id = '${w.y.c.clientId}'`, `account_id = '${w.y.account.accountId}'`, `request_key = '${randomUUID()}'`, `submitted_at = now()`]) {
      await refused(set, id);
    }
    expect((await change(`subject = '[erased]', details = '[erased]'`, id)).ok).toBe(true);
  });

  it('a status moves only along §5.3, a stamp never changes, and an answer has its staff id', async () => {
    const by = w.f.users.ceo.userId;
    const open = await request('open');
    await refused(`status = 'resolved', resolved_by = '${by}', resolved_at = now(), resolution_note = 'n'`, open);
    await refused(`status = 'closed', closed_by = '${by}', closed_at = now()`, open);
    await refused(`status = 'in_progress', started_by = '${by}', started_at = now()`, open);
    const declined = await request('declined');
    await refused(`status = 'open'`, declined);
    await refused(`status = 'acknowledged', acknowledged_by = '${by}', acknowledged_at = now()`, declined);
    await refused(`declined_at = now()`, declined);
    const closed = await request('closed');
    await refused(`status = 'resolved'`, closed);
    await refused(`resolution_note = 'Another'`, closed);
    await refused(`closed_at = now() + interval '1 day'`, closed);
  });

  it('an account keeps its client and who made it', async () => {
    for (const set of [`client_id = '${w.y.c.clientId}'`, `created_by = '${w.f.users.pm1.userId}'`, `created_at = now()`]) {
      const out = await asOwner(h, `UPDATE portal.accounts SET ${set} WHERE account_id = $1`, [w.x.account.accountId]);
      expect(['23514', '55000'], set).toContain(out.code);
    }
  });

  it('a site of an account is of its client', async () => {
    const out = await asRole(h, 'ledger_app', `INSERT INTO portal.account_sites (company_id, account_id, site_id, added_by) VALUES ($1, $2, $3, $4)`,
      [w.f.users.companyId, w.x.account.accountId, w.y.c.sites[0].siteId, w.f.users.ceo.userId]);
    expect(out.ok).toBe(false);
  });

  it('a share line never changes but to [erased], and an upload is named once', async () => {
    const line = (set: string) => asOwner(h, `UPDATE portal.share_observations SET ${set} WHERE share_id = $1`, [w.x.shares.summary]);
    expect((await line(`description = 'Another'`)).ok).toBe(false);
    expect((await line(`description = '[erased]'`)).ok).toBe(true);
    const uploadId = randomUUID();
    const company = w.f.users.companyId;
    const key = () => `${company}/files/${randomUUID()}`;
    await h.ownerQuery(`INSERT INTO portal.uploads (company_id, upload_id, site_id, content_type, size_bytes, declared_size_bytes, uploaded_by) VALUES ($1, $2, $3, 'application/pdf', 10, 10, $4)`,
      [company, uploadId, w.x.c.sites[0].siteId, w.f.users.ceo.userId]);
    await h.ownerQuery('UPDATE portal.uploads SET storage_key = $2 WHERE upload_id = $1', [uploadId, key()]);
    for (const [set, values] of [['storage_key = $2', [key()]], ['size_bytes = $2', [11]], ['declared_size_bytes = $2', [11]], ['site_id = $2', [w.x.c.sites[1].siteId]]] as const) {
      expect((await asOwner(h, `UPDATE portal.uploads SET ${set} WHERE upload_id = $1`, [uploadId, ...values])).ok, set).toBe(false);
    }
  });
});
