/** What the race rows share: the locks a request is held on, and two requests queued on one in a chosen order. */
import type { Response, Test } from 'supertest';
import type { Harness } from '../harness.ts';
import { holdRowLock, waitForLockWaiters } from '../phase1/race.ts';
import { start } from './http.ts';

export const LOCK_GUARD = 'SELECT 1 FROM identity.company_guards WHERE company_id = $1 FOR NO KEY UPDATE';
export const LOCK_SESSION = 'SELECT 1 FROM identity.sessions WHERE session_id = $1 FOR NO KEY UPDATE';

export type Act = () => Test;

/** Both requests queued on the row, the first first: a row lock is granted in the order it was asked for. */
export async function queued(h: Harness, lockSql: string, id: string, first: Act, second: Act): Promise<[Response, Response]> {
  const lock = await holdRowLock(h, lockSql, [id]);
  const sent: Array<Promise<Response>> = [];
  try {
    sent.push(start(first()));
    await waitForLockWaiters(h, 1);
    sent.push(start(second()));
    await waitForLockWaiters(h, 2);
  } finally {
    await lock.release();
  }
  return (await Promise.all(sent)) as [Response, Response];
}
