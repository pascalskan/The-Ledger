/**
 * A temporary app folder for the configuration tests (G0-36(k), (n); G0-51's
 * password file).
 *
 * The loaders take the app directory as an option (platform interface note on
 * bf35351: `loadApiConfig(env, { appDir?, loadDotEnv? })`), so the gate writes
 * `client/.env.local`, `.env` and a `~/.pgpass`-style file into a throwaway
 * directory and never touches the real `client/` folder or the real `.env`.
 * The directory is removed in `finally`, even when the callback throws.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Creates a temp dir holding `files` (relative path -> contents), runs `fn(dir)`, then removes it. */
export async function withTempAppDir<T>(files: Readonly<Record<string, string>>, fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-gate-'));
  try {
    for (const [relative, contents] of Object.entries(files)) {
      const target = join(dir, relative);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    }
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Names of the entries directly inside `dir` (for asserting cleanup in tests). */
export const listDir = (dir: string): string[] => readdirSync(dir).sort();

let swept = false;

/**
 * Removes `ledger-gate-*` temp directories left by earlier runs (a killed run skips its `finally`). Only directories
 * older than ten minutes are removed, so a run in progress elsewhere on the machine is never touched. Once per process.
 */
export function sweepStaleTempDirs(maxAgeMs = 10 * 60 * 1000, force = false): number {
  if (swept && !force) return 0;
  swept = true;
  let removed = 0;
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith('ledger-gate-')) continue;
    const path = join(tmpdir(), name);
    try {
      if (Date.now() - statSync(path).mtimeMs > maxAgeMs) {
        rmSync(path, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // another process may have removed it first
    }
  }
  return removed;
}
