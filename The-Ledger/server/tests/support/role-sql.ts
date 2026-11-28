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
      // A failing ROLLBACK must not replace the statement's own SQLSTATE.
      await client.query('ROLLBACK').catch(() => undefined);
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
  /** A role `gate_probe_<random>`, member of ledger_runtime, with CONNECT on the test database. Created NOLOGIN. */
  readonly login: string;
  readonly loginPassword: string;
  /** A NOLOGIN group role `gate_extra_<random>`. */
  readonly extra: string;
  /** `ALTER ROLE ... LOGIN`, to be called immediately before a connect attempt (the role cannot log in until then). */
  enableLogin(): Promise<void>;
}

const hex = (n: number): string => randomBytes(n).toString('hex');
/** A safely quoted SQL identifier. */
export const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/**
 * Creates the throwaway roles, runs `fn`, and drops them in `finally` (DROP OWNED BY, then DROP ROLE). Both match the
 * global setup's leftover cleanup patterns (`gate_probe_%`, `gate_extra_%`), the backstop if this process dies first.
 * Each is created NOLOGIN (the login role is made LOGIN only just before a connect attempt), with `VALID UNTIL` two
 * minutes ahead, `CONNECTION LIMIT 2` and the comment `ledger-gate` (RB2-06). No existing role's attributes are
 * touched; `ledger_runtime` only gains the throwaway role as a member. A cleanup failure is reported with the role
 * name only, never swallowed silently.
 */
export async function withThrowawayRoles<T>(h: Harness, fn: (roles: ThrowawayRoles) => Promise<T>): Promise<T> {
  const login = `gate_probe_${hex(6)}`;
  const extra = `gate_extra_${hex(6)}`;
  const roles: ThrowawayRoles = {
    login,
    loginPassword: hex(16),
    extra,
    enableLogin: async () => {
      await h.ownerQuery(`ALTER ROLE ${login} LOGIN`);
    },
  };
  // The expiry comes from the database clock, in the same query that names the database.
  const info = (await h.ownerQuery<{ db: string; until: string }>(`SELECT current_database()::text AS db, (now() + interval '2 minutes')::text AS until`)).rows[0]!;
  const db = info.db;
  const validUntil = info.until;
  const attributes = 'NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2';
  try {
    await h.ownerQuery(`CREATE ROLE ${login} NOLOGIN PASSWORD '${roles.loginPassword}' VALID UNTIL '${validUntil}' ${attributes}`);
    await h.ownerQuery(`CREATE ROLE ${extra} NOLOGIN VALID UNTIL '${validUntil}' ${attributes}`);
    for (const name of [login, extra]) await h.ownerQuery(`COMMENT ON ROLE ${name} IS 'ledger-gate'`);
    await h.ownerQuery(`GRANT ledger_runtime TO ${login}`);
    await h.ownerQuery(`GRANT CONNECT ON DATABASE ${quoteIdent(db)} TO ${login}`);
    return await fn(roles);
  } finally {
    for (const name of [login, extra]) {
      try {
        await h.ownerQuery(`DROP OWNED BY ${name}`);
        await h.ownerQuery(`DROP ROLE IF EXISTS ${name}`);
      } catch {
        console.warn(`gate: could not drop the throwaway role ${name}; the global-setup cleanup will remove it`);
      }
    }
  }
}
