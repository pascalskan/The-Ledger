/**
 * Replit's environment shape for the configuration tests (G0-46(c), G0-51): the libpq variables, a DATABASE_URL and a
 * password file all set, as Replit injects them for the superuser.
 *
 * The credentials are those of a THROWAWAY role, never the owner's. On Replit the owner password belongs to the
 * superuser of the server that also holds the development database, and a killed run would leave a password file
 * behind, so no real owner password is ever put on disk or in the environment by the suite. The throwaway role is
 * created with `VALID UNTIL` two minutes ahead and `CONNECTION LIMIT 2`, and dropped afterwards.
 */
import { join } from 'node:path';
import type { Harness } from './harness.ts';
import { withThrowawayRoles, type ThrowawayRoles } from './role-sql.ts';
import { withTempAppDir } from './temp-app.ts';
import { testUrls, urlParts, withDatabase, withProcessEnv } from './test-env.ts';

const escapeField = (v: string): string => v.replace(/\\/g, '\\\\').replace(/:/g, '\\:');

export interface ReplitShape {
  readonly roles: ThrowawayRoles;
  /** The password file, valid only inside `fn`. */
  readonly passFile: string;
}

/**
 * Runs `fn` with PGHOST/PGPORT/PGUSER/PGPASSWORD (the throwaway role), PGDATABASE=heliumdb, a DATABASE_URL naming
 * heliumdb with the throwaway credentials, and PGPASSFILE pointing at a file that holds the throwaway role's line.
 */
export async function asReplitShape<T>(h: Harness, fn: (shape: ReplitShape) => Promise<T>, options: { includePassFile?: boolean; includePassword?: boolean } = {}): Promise<T> {
  const base = urlParts(testUrls().owner);
  return withThrowawayRoles(h, async (roles) => {
    await roles.enableLogin();
    const line = [base.host, String(base.port), base.database, roles.login, roles.loginPassword].map(escapeField).join(':');
    return withTempAppDir({ 'pgpass.gate': `${line}\n` }, (dir) => {
      const passFile = join(dir, 'pgpass.gate');
      const url = withDatabase(`postgresql://${encodeURIComponent(roles.login)}:${encodeURIComponent(roles.loginPassword)}@${base.host}:${base.port}/x`, 'heliumdb');
      return withProcessEnv(
        {
          DATABASE_URL: url,
          PGHOST: base.host,
          PGPORT: String(base.port),
          PGUSER: roles.login,
          PGPASSWORD: options.includePassword === false ? undefined : roles.loginPassword,
          PGDATABASE: 'heliumdb',
          PGPASSFILE: options.includePassFile === false ? undefined : passFile,
        },
        () => fn({ roles, passFile }),
      );
    });
  });
}
