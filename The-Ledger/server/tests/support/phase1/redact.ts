/**
 * Takes secrets out of text a test is about to assert on, so that a failing assertion cannot print one, and counts
 * how often they occurred, so that the test can still assert there were none (spec 5.4 item 6, INV-13).
 */
import { testUrls } from '../test-env.ts';

const SECRET_NAME = /URL|KEY|SECRET|PASSWORD/i;

/** Every whole secret value in `env`, the password inside each URL, and the three test databases' own. */
function secretsIn(env: Record<string, string | undefined>): string[] {
  const values = [...Object.entries(env).flatMap(([name, value]) => (SECRET_NAME.test(name) && value ? [value] : [])), ...Object.values(testUrls())];
  const passwords = values.flatMap((value) => {
    try {
      const password = new URL(value).password;
      return [password, decodeURIComponent(password)];
    } catch {
      return [];
    }
  });
  // Longest first, so that a URL is replaced before the password inside it.
  return [...new Set([...values, ...passwords])].filter((v) => v.length >= 6).sort((a, b) => b.length - a.length);
}

export function redact(env: Record<string, string | undefined>, ...texts: readonly string[]): { texts: string[]; hits: number } {
  let hits = 0;
  const out = texts.map((text) =>
    secretsIn(env).reduce((t, secret) => {
      const parts = t.split(secret);
      hits += parts.length - 1;
      return parts.join('<secret>');
    }, text),
  );
  return { texts: out, hits };
}
