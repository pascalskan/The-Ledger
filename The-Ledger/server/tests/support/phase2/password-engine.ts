/**
 * The `passwordEngine` of a gate app (9.1, "Test seams"): in-process, behind the real queue. It does no bcrypt work,
 * so a file stays fast: a "hash" is a string of cost-12 shape that only this engine can match. It records what it was
 * asked, so a row can count comparisons and hashes and see the hash it was given.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { PasswordEngine } from '../../../platform/testing/index.ts';
import { Latch } from '../latch.ts';
import { FIXTURE_PASSWORD, FIXTURE_PASSWORD_HASH } from '../users.ts';

export interface GatePasswordEngine extends PasswordEngine {
  /** The hash given to each comparison, in order. */
  readonly compared: string[];
  /** How many hashes were made. */
  hashed(): number;
  /**
   * The next jobs wait at the returned latch. A held job fails after `boundMs`, which by default is longer than the
   * queue's own 10 s wait (G2-33).
   */
  hold(boundMs?: number): Latch;
  clear(): void;
}

export function passwordEngine(options: { threads?: number; hashMs?: number } = {}): GatePasswordEngine {
  const made = new Map<string, string>();
  const compared: string[] = [];
  let hashes = 0;
  let held: Latch | undefined;
  return {
    threads: options.threads ?? 4,
    hashMs: options.hashMs ?? 50,
    compared,
    hashed: () => hashes,
    async hash(password) {
      hashes += 1;
      if (held !== undefined) await held.wait();
      // base64url has `-` and `_`; bcrypt's alphabet has `.` and `/` in their place.
      const body = createHash('sha512').update(randomBytes(16)).update(password).digest('base64url').replaceAll('-', '.').replaceAll('_', '/');
      const hash = `$2b$12$${body.slice(0, 53)}`;
      made.set(hash, password);
      return hash;
    },
    async compare(password, hash) {
      compared.push(hash);
      if (held !== undefined) await held.wait();
      return hash === FIXTURE_PASSWORD_HASH ? password === FIXTURE_PASSWORD : made.get(hash) === password;
    },
    hold(boundMs = 30_000) {
      held = new Latch({ label: 'password engine', boundMs });
      return held;
    },
    clear() {
      compared.length = 0;
      hashes = 0;
      held = undefined;
    },
  };
}
