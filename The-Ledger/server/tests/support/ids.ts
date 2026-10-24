/**
 * Synthetic identifiers for the Phase 0 gate (spec §9.1, "Rules").
 *
 * Two companies (A and B) and a probe human actor (`ceo` user U1) are used
 * throughout. The test database is rebuilt once per run, not per file, and
 * audit / event-log rows can never be removed (§3.5). Every gate file
 * therefore takes its own fresh set of IDs, so a count "for company A" in one
 * file can never see rows written by another file. All data is synthetic.
 */
import { randomBytes, randomUUID } from 'node:crypto';

export interface GateIds {
  /** Company A. */
  readonly companyA: string;
  /** Company B. */
  readonly companyB: string;
  /** Probe human actor U1 (role `ceo` unless a test says otherwise). */
  readonly userU1: string;
  /** A second platform user, for role cases (`pm`, `worker`). */
  readonly userU2: string;
  /** A portal account and its client, for portal-token cases. */
  readonly portalAccount: string;
  readonly clientId: string;
  /** A job, for `jobRequired` catalogue cases. */
  readonly jobJ: string;
}

/** Fresh synthetic IDs. Call once per gate file (or per test, where isolation needs it). */
export function gateIds(): GateIds {
  return Object.freeze({
    companyA: randomUUID(),
    companyB: randomUUID(),
    userU1: randomUUID(),
    userU2: randomUUID(),
    portalAccount: randomUUID(),
    clientId: randomUUID(),
    jobJ: randomUUID(),
  });
}

export const uuid = (): string => randomUUID();

/**
 * A unique marker string for log-leak tests (spec §9.8): `MARK-<test>-<random>`.
 * The random part is hex, so a marker is safe in a URL path segment, a header
 * value, a JSON string and a SQL parameter without escaping.
 */
export function marker(test: string): string {
  if (!/^[A-Za-z0-9-]+$/.test(test)) throw new Error(`marker(): test label must be [A-Za-z0-9-], got ${test}`);
  return `MARK-${test}-${randomBytes(8).toString('hex')}`;
}

/** Synthetic e-mail address for token claims; never a real domain. */
export function syntheticEmail(label: string): string {
  return `${label}.${randomBytes(4).toString('hex')}@gate.example.invalid`;
}
