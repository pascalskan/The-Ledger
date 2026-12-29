/** The owner's writes that stand in for Identity's routes, where a row is not about them. */
import type { Harness } from '../harness.ts';

/**
 * An archived account back in use. Migration 0011 lets a `deactivated` user become only `invited`, and an `invited` one
 * become `active`: two statements, never one.
 */
export async function returnUser(h: Harness, userId: string): Promise<void> {
  await h.ownerQuery(`UPDATE identity.users SET status = 'invited', deactivated_at = NULL WHERE user_id = $1`, [userId]);
  await h.ownerQuery(`UPDATE identity.users SET status = 'active' WHERE user_id = $1`, [userId]);
}
