/** What the database said to one statement: run inside BEGIN ... ROLLBACK, so nothing it allows survives. */
import type pg from 'pg';
import type { Harness } from '../harness.ts';

export interface Outcome {
  readonly ok: boolean;
  readonly code?: string;
  readonly constraint?: string;
  readonly message?: string;
}

async function on(client: pg.PoolClient, text: string, values: unknown[]): Promise<Outcome> {
  try {
    await client.query(text, values);
    return { ok: true };
  } catch (error) {
    const e = error as { code?: string; constraint?: string; message?: string };
    return { ok: false, code: e.code, constraint: e.constraint, message: e.message };
  }
}

export function asOwner(h: Harness, text: string, values: unknown[] = []): Promise<Outcome> {
  return h.ownerTransaction((client) => on(client, text, values));
}

export function asRole(h: Harness, role: 'ledger_app' | 'ledger_worker', text: string, values: unknown[] = []): Promise<Outcome> {
  const pool = role === 'ledger_app' ? h.pools.app : h.pools.worker;
  return pool.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      return await on(client, text, values);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
  });
}

/** The SQLSTATE of an error or of anything it wraps. */
export function codeOf(error: unknown): string | undefined {
  for (let e = error as { code?: unknown; cause?: unknown } | undefined; e !== undefined && e !== null; e = e.cause as typeof e) {
    if (typeof e.code === 'string') return e.code;
  }
  return undefined;
}
