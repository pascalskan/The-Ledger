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
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Creates a temp dir holding `files` (relative path -> contents), runs `fn(dir)`, then removes it. */
export async function withTempAppDir<T>(files: Readonly<Record<string, string>>, fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-gate-'));
  try {
    for (const [relative, contents] of Object.entries(files)) {
      const target = join(dir, relative);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents, { encoding: 'utf8', mode: 0o600 });
    }
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Names of the entries directly inside `dir` (for asserting cleanup in tests). */
export const listDir = (dir: string): string[] => readdirSync(dir).sort();
