/**
 * Synthetic identifiers for the gate (spec §9.1, "Rules").
 *
 * Two real companies (A and B), a demo company (D) and a probe human actor (`ceo` user U1) are used
 * throughout. The test database is rebuilt once per run, not per file, and
 * audit / event-log rows can never be removed (§3.5). Every gate file
 * therefore takes its own fresh set of IDs, so a count "for company A" in one
 * file can never see rows written by another file. All data is synthetic.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

/**
 * One fixed session id for each role (Phase 2 §11.2): the token factories put it in `sid`, and the authority stub,
 * which cannot see the token, knows the role from it. Here because this file imports nothing from Vitest: the stub
 * is also loaded by the spawned process of G0-36(o).
 */
export const GATE_SESSION_IDS = Object.freeze({
  ceo: '5e550000-0000-4000-8000-00000000000c',
  pm: '5e550000-0000-4000-8000-00000000000a',
  worker: '5e550000-0000-4000-8000-00000000000b',
});

/**
 * The session every portal test token names (PA6a-02: `sid` is required). The portal authority stub knows this one
 * and no other.
 */
export const GATE_PORTAL_SESSION_ID = '5e550000-0000-4000-8000-0000000000d1';

/**
 * The client of a portal test account. The portal authority stub sees the account and not the token (PA6a-03), so the
 * token factories take the client from here too, and a token that names another client is refused as it would be.
 */
export function seededClientId(portalAccountId: string): string {
  const hex = createHash('sha256').update(`ledger gate portal client|${portalAccountId.toLowerCase()}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * The id of the seeded user of one company and role (Phase 2 §11.2). A user belongs to one company, so each company
 * has its own; derived, so that a token factory needs no database. `seedCompanyUsers` writes the rows.
 */
export function seededUserId(companyId: string, role: 'ceo' | 'pm' | 'worker'): string {
  const hex = createHash('sha256').update(`ledger gate user|${companyId.toLowerCase()}|${role}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export interface GateIds {
  /** Company A. */
  readonly companyA: string;
  /** Company B. */
  readonly companyB: string;
  /** The demo company D (Phase 1). */
  readonly companyD: string;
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

const issued: GateIds[] = [];

/**
 * Every set handed out in this gate file so far (Vitest isolates files). The company fixtures seed them all, because
 * some files take their own set with `gateIds()` and write rows for it.
 */
export function issuedGateIds(): readonly GateIds[] {
  return issued;
}

/**
 * Fresh synthetic IDs. Call once per gate file, before `fixtures()` runs: a set taken later has no company rows, and
 * a write for one of its companies ends in 23503. A test that needs a company of its own uses `seedCompany` or
 * `freshCompany`.
 */
export function gateIds(): GateIds {
  const portalAccount = randomUUID();
  const ids: GateIds = Object.freeze({
    companyA: randomUUID(),
    companyB: randomUUID(),
    companyD: randomUUID(),
    userU1: randomUUID(),
    userU2: randomUUID(),
    portalAccount,
    clientId: seededClientId(portalAccount),
    jobJ: randomUUID(),
  });
  issued.push(ids);
  return ids;
}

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
