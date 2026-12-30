/** Trials on the database: one transaction that is rolled back, with what the database said. */
import type pg from 'pg';
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import type { Outcome } from '../phase1/db-outcome.ts';

export const trial = (h: Harness, work: (client: pg.PoolClient) => Promise<unknown>): Promise<Outcome> =>
  h.ownerTransaction(async (client) => {
    try {
      await work(client);
      return { ok: true };
    } catch (error) {
      const e = error as { code?: string; constraint?: string; message?: string };
      return { ok: false, code: e.code, constraint: e.constraint, message: e.message };
    }
  });

/** As `trial`, with the deferred rules asked at the end, as a commit would ask them. Nothing stays. */
export const atEnd = (h: Harness, work: (client: pg.PoolClient) => Promise<unknown>): Promise<Outcome> =>
  trial(h, async (client) => {
    await work(client);
    await client.query('SET CONSTRAINTS ALL IMMEDIATE');
  });

export const asRuntime = (h: Harness, sql: string) =>
  trial(h, async (client) => {
    await client.query('SET LOCAL ROLE ledger_runtime');
    await client.query(sql);
  });

export const broke = (o: Outcome, code: string, constraint: string, label: string = constraint) =>
  expect([label, o.ok, o.code, o.constraint]).toEqual([label, false, code, constraint]);
/** `42501` from a trigger: a fixed message of our own. */
export const byTrigger = (o: Outcome, constraint: string, label: string = constraint) =>
  expect([label, o.code, o.constraint, /permission denied/.test(o.message ?? '')]).toEqual([label, '42501', constraint, false]);
/** `42501` from the grants: the database's own "permission denied". */
export const byGrant = (o: Outcome, label: string) =>
  expect([label, o.code, /permission denied/.test(o.message ?? '')]).toEqual([label, '42501', true]);
