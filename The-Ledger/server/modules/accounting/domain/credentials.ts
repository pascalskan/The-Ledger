// The field names no route accepts (Phase 6 specification §4.10), compared ignoring case and `_`.

export const CREDENTIAL_FIELDS = [
  "apiKey",
  "apiSecret",
  "clientId",
  "clientSecret",
  "accessToken",
  "refreshToken",
  "token",
  "secret",
  "password",
  "credentials",
] as const;

const bare = (name: string): string => name.replaceAll("_", "").toLowerCase();
const FORBIDDEN = new Set(CREDENTIAL_FIELDS.map(bare));

/** Whether a body holds such a field at any depth. The value is never read further than to look. */
export function holdsCredentialField(body: unknown): boolean {
  const waiting: unknown[] = [body];
  while (waiting.length > 0) {
    const value = waiting.pop();
    if (typeof value !== "object" || value === null) continue;
    for (const [name, inner] of Object.entries(value)) {
      if (FORBIDDEN.has(bare(name))) return true;
      waiting.push(inner);
    }
  }
  return false;
}
