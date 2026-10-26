/**
 * Helpers for the role, grant and trigger gate tests (G0-20 to G0-26, G0-45, G0-46).
 *
 * `attempt()` runs ONE statement as a runtime role inside BEGIN ... ROLLBACK, so a statement that is wrongly
 * allowed (a TRUNCATE, a DROP, a SET session_replication_role) is undone and can never damage the test database
 * or leak into the next test. It reports whether the statement succeeded, or the SQLSTATE and message.
 */
import { randomBytes } from 'node:crypto';
import type { Harness } from './harness.ts';

export type RuntimeRole = 'ledger_app' | 'ledger_worker';

export interface Attempt {
  readonly ok: boolean;
  readonly code?: string;
  readonly message?: string;
  readonly rowCount?: number | null;
}

export async function attempt(h: Harness, role: RuntimeRole, text: string, values: unknown[] = []): Promise<Attempt> {
  const pool = role === 'ledger_app' ? h.pools.app : h.pools.worker;
  return pool.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      const result = await client.query(text, values);
      return { ok: true, rowCount: result.rowCount };
    } catch (error) {
      const e = error as { code?: string; message?: string };
      return { ok: false, code: e.code, message: e.message };
    } finally {
      await client.query('ROLLBACK');
    }
  });
}

/** Evaluates a boolean SQL expression as the owner; `$1` is the role name. */
export async function privilege(h: Harness, role: string, expression: string): Promise<boolean> {
  const r = await h.ownerQuery<{ v: boolean }>(`SELECT (${expression}) AS v`, [role]);
  return r.rows[0]!.v;
}

// ---- seeds (owner) -------------------------------------------------------------------------------------------

export async function seedAuditRow(h: Harness): Promise<string> {
  const id = crypto.randomUUID();
  await h.ownerQuery(
    `INSERT INTO audit.audit_entries (company_id, entry_type, actor_id, actor_role, source_object_type, source_object_id)
     VALUES ($1, 'gate_test_probe', $2, 'pm', 'probe', $3)`,
    [h.ids.companyA, h.ids.userU1, id],
  );
  return id;
}

export async function seedOutboxRow(h: Harness): Promise<string> {
  const eventId = crypto.randomUUID();
  await h.ownerQuery(
    `INSERT INTO intelligence.event_outbox (event_id, event_type, source_module, company_id, source_object_type, source_object_id, payload)
     VALUES ($1, 'GateProbeRecorded', 'gate_alpha', $2, 'probe', $3, '{}'::jsonb)`,
    [eventId, h.ids.companyA, crypto.randomUUID()],
  );
  return eventId;
}

export async function seedEventLogRow(h: Harness): Promise<string> {
  const eventId = crypto.randomUUID();
  await h.ownerQuery(
    `INSERT INTO intelligence.event_log (event_id, event_type, event_version, source_module, company_id, source_object_type, source_object_id, payload, occurred_at)
     VALUES ($1, 'GateProbeRecorded', '1.0', 'gate_alpha', $2, 'probe', $3, '{}'::jsonb, now())`,
    [eventId, h.ids.companyA, crypto.randomUUID()],
  );
  return eventId;
}

// ---- throwaway roles (G0-46(d)-(f)) --------------------------------------------------------------------------

export interface ThrowawayRoles {
  /** A LOGIN role `gate_probe_<random>`, member of ledger_runtime, with CONNECT on the test database. */
  readonly login: string;
  readonly loginPassword: string;
  /** A NOLOGIN group role `gate_extra_<random>`. */
  readonly extra: string;
}

const hex = (n: number): string => randomBytes(n).toString('hex');

/**
 * Creates the throwaway roles, runs `fn`, and drops them in `finally` (DROP OWNED BY, then DROP ROLE). Both match
 * the global setup's leftover cleanup patterns (`gate_probe_%`, `gate_extra_%`), which is the backstop if this
 * process dies first. Each is created with `VALID UNTIL` 15 minutes ahead and `CONNECTION LIMIT 2` (RB2-06).
 * No existing role's attributes are touched; `ledger_runtime` only gains the throwaway role as a member.
 */
export async function withThrowawayRoles<T>(h: Harness, fn: (roles: ThrowawayRoles) => Promise<T>): Promise<T> {
  const roles: ThrowawayRoles = { login: `gate_probe_${hex(6)}`, loginPassword: hex(16), extra: `gate_extra_${hex(6)}` };
  const validUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const db = (await h.ownerQuery<{ db: string }>('SELECT current_database()::text AS db')).rows[0]!.db;
  try {
    await h.ownerQuery(
      `CREATE ROLE ${roles.login} LOGIN PASSWORD '${roles.loginPassword}' VALID UNTIL '${validUntil}' CONNECTION LIMIT 2
         NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
    );
    await h.ownerQuery(
      `CREATE ROLE ${roles.extra} NOLOGIN VALID UNTIL '${validUntil}' CONNECTION LIMIT 2 NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
    );
    await h.ownerQuery(`GRANT ledger_runtime TO ${roles.login}`);
    await h.ownerQuery(`GRANT CONNECT ON DATABASE ${db} TO ${roles.login}`);
    return await fn(roles);
  } finally {
    for (const name of [roles.login, roles.extra]) {
      await h.ownerQuery(`DROP OWNED BY ${name}`).catch(() => undefined);
      await h.ownerQuery(`DROP ROLE IF EXISTS ${name}`).catch(() => undefined);
    }
  }
}
