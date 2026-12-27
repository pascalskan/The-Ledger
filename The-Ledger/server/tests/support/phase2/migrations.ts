/**
 * Rebuilds the test database, to the whole schema or to an earlier point (G2-03, later G2-152 to G2-153). The guard of
 * the platform's rebuild applies. A file that uses this restores the whole schema in `afterAll`, so that the other
 * files find what they expect; a process that is killed cannot, and the next run's global setup rebuilds anyway.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIGRATIONS_FOLDER, readTestDatabaseInputs, rebuildTestDatabase, runMigrations } from '../../../platform/testing/index.ts';
import type { Harness } from '../harness.ts';

export interface JournalEntry {
  readonly idx: number;
  readonly when: number;
  readonly tag: string;
}

export const journal = (): JournalEntry[] =>
  (JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as { entries: JournalEntry[] }).entries;

/** A copy of `migrations/` that stops after the first `count` entries. */
export function migrationsUpTo(count: number): string {
  const folder = mkdtempSync(join(tmpdir(), 'gate-migrations-'));
  mkdirSync(join(folder, 'meta'));
  const whole = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as { entries: JournalEntry[] };
  const entries = whole.entries.slice(0, count);
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...whole, entries }));
  for (const { tag } of entries) copyFileSync(join(MIGRATIONS_FOLDER, `${tag}.sql`), join(folder, `${tag}.sql`));
  return folder;
}

export async function rebuild(h: Harness, folder?: string): Promise<void> {
  await h.pools.owner.withClient((client) =>
    rebuildTestDatabase(
      readTestDatabaseInputs(),
      client,
      folder === undefined ? {} : { migrate: (owner) => runMigrations(owner as Parameters<typeof runMigrations>[0], folder) },
    ),
  );
}

/** Applies what `migrations/` holds beyond what the database has: an upgrade. */
export const upgrade = (h: Harness): Promise<void> => h.pools.owner.withClient((client) => runMigrations(client));
