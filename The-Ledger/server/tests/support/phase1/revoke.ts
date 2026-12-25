/**
 * Fault injection (spec 9.1): the owner revokes one privilege on one table from the runtime roles for the length of
 * `fn`, then restores exactly what was there, table-level and column by column. `REVOKE INSERT ON t` also removes
 * column grants, so a plain `GRANT INSERT ON t` afterwards would widen them.
 */
import type { Harness } from '../harness.ts';

const ROLES = ['ledger_app', 'ledger_worker', 'ledger_runtime'];

interface Grant {
  readonly role: string;
  /** null for a table-level grant. */
  readonly column: string | null;
}

export async function grantsOn(h: Harness, table: string, privilege: 'SELECT' | 'INSERT' | 'UPDATE'): Promise<Grant[]> {
  const found = await h.ownerQuery<{ role: string; column: string | null }>(
    `SELECT r.rolname AS role, NULL::text AS "column"
       FROM pg_class c, aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
      WHERE c.oid = $1::regclass AND a.privilege_type = $2 AND r.rolname = ANY($3)
     UNION ALL
     SELECT r.rolname, t.attname::text
       FROM pg_attribute t, aclexplode(t.attacl) a JOIN pg_roles r ON r.oid = a.grantee
      WHERE t.attrelid = $1::regclass AND a.privilege_type = $2 AND r.rolname = ANY($3)
      ORDER BY 1, 2`,
    [table, privilege, ROLES],
  );
  return found.rows.map((r) => ({ role: r.role, column: r.column }));
}

export async function withRevoked<T>(h: Harness, table: string, privilege: 'SELECT' | 'INSERT' | 'UPDATE', fn: () => Promise<T>): Promise<T> {
  if (!/^[a-z_]+\.[a-z_]+$/.test(table)) throw new Error('gate: withRevoked takes schema.table');
  const before = await grantsOn(h, table, privilege);
  if (before.length === 0) throw new Error(`gate: no runtime role holds ${privilege} on ${table}, so nothing would be revoked`);
  const roles = [...new Set(before.map((g) => g.role))];
  try {
    for (const role of roles) await h.ownerQuery(`REVOKE ${privilege} ON ${table} FROM ${role}`);
    return await fn();
  } finally {
    for (const role of roles) {
      const mine = before.filter((g) => g.role === role);
      if (mine.some((g) => g.column === null)) await h.ownerQuery(`GRANT ${privilege} ON ${table} TO ${role}`);
      const columns = mine.flatMap((g) => (g.column === null ? [] : [`"${g.column}"`]));
      if (columns.length > 0) await h.ownerQuery(`GRANT ${privilege} (${columns.join(', ')}) ON ${table} TO ${role}`);
    }
    const after = await grantsOn(h, table, privilege);
    if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error(`gate: the grants on ${table} were not restored exactly`);
  }
}
