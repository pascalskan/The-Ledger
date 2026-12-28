/**
 * Harness of the Phase 3 gate, part 3.1 (spec docs/backend/phases/PHASE-3-operational.md 9.1; job G1).
 *
 * The module under test does not exist while this is written, so its `index.ts` is imported at RUN time, through a URL
 * that `tsc` cannot follow (`loadOperational`). The tree therefore type-checks, and the earlier gates run, without it;
 * a row that needs the module fails with a message naming the missing file, and never skips. The factory's shape is
 * typed here from 4.9, the only thing the gate takes from the module's `index.ts`.
 *
 * Seeding writes through the OWNER client (test set-up, not a use case: no audit entry, no event). All data is
 * synthetic; the marker strings and amounts let a later row search for a leak (9.1, "Markers").
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import type { Harness } from '../harness.ts';
import { freshCompany } from '../phase1/companies.ts';
import { gateClock, type GateClock } from '../phase2/clock.ts';
import { identityApp, type IdentityApp, type IdentityAppOptions } from '../phase2/identity-app.ts';
import { portFakes } from './ports.ts';
import { seedUser, type SeededUser } from '../users.ts';

// ---------------------------------------------------------------------------
// The module, loaded late
// ---------------------------------------------------------------------------

/** The options of `createOperationalModule` (4.9). The fakes are typed by the rows that pass them. */
export interface OperationalFactoryOptions {
  readonly pendingSubmissions?: unknown;
  readonly shiftEnded?: unknown;
  readonly exposeClosurePort?: boolean;
}

export interface OperationalIndex {
  readonly createOperationalModule: (options?: OperationalFactoryOptions) => ModuleRegistration;
  readonly operationalModule: ModuleRegistration;
  /** Public functions of 4.9, typed by the rows that call them. */
  readonly [name: string]: unknown;
}

const here = dirname(fileURLToPath(import.meta.url));
export const OPERATIONAL_INDEX = resolve(here, '../../../modules/operational/index.ts');

export async function loadOperational(): Promise<OperationalIndex> {
  if (!existsSync(OPERATIONAL_INDEX)) throw new Error(`gate: the operational module is not there (${OPERATIONAL_INDEX})`);
  const specifier: string = pathToFileURL(OPERATIONAL_INDEX).href;
  return (await import(/* @vite-ignore */ specifier)) as OperationalIndex;
}

// ---------------------------------------------------------------------------
// The app (9.1, "Seams": the real tenant, identity and Operational modules)
// ---------------------------------------------------------------------------

export interface OperationalAppOptions extends Omit<IdentityAppOptions, 'modules'> {
  /** Fakes and the closure port for the factory, over `portFakes()`. A port given as `undefined` gets no fake. */
  readonly operational?: OperationalFactoryOptions;
  /** Default: true when the module provides `identity.archivedWork` (from part 3.2, 11.3). */
  readonly requireArchivedWork?: boolean;
  /** Adds probes or test-owned modules (the closure requirer of 9.1). */
  readonly extraModules?: readonly ModuleRegistration[];
}

/** From part 3.2 Operational provides the port, and start-up refuses a provider nothing requires (4.9). */
export const providesArchivedWork = (module: ModuleRegistration): boolean =>
  (module.providesPorts ?? []).some((binding) => binding.token.name === 'identity.archivedWork');

/** From job A6 Operational requires `identity.ceoReentry`: Identity binds it only when asked, and refuses it unrequired. */
export const requiresCeoReentry = (module: ModuleRegistration): boolean =>
  (module.requiresPorts ?? []).some((token) => token.name === 'identity.ceoReentry');

export async function operationalApp(h: Harness, options: OperationalAppOptions = {}): Promise<IdentityApp> {
  const index = await loadOperational();
  const { operational: given = {}, extraModules = [], requireArchivedWork: asked, ...rest } = options;
  const operational = { ...portFakes(), ...given };
  const built = index.createOperationalModule(operational);
  const requireArchivedWork = asked ?? providesArchivedWork(built);
  const provideCeoReentry = requiresCeoReentry(built);
  const clock: GateClock = options.clock ?? gateClock();
  return identityApp(h, {
    ...rest,
    clock,
    modules: () => [
      createIdentityModule({ clock: clock.now, requireArchivedWork, provideCeoReentry }),
      tenantModule,
      index.createOperationalModule(operational),
      ...extraModules,
    ],
  });
}

// ---------------------------------------------------------------------------
// Seeds
// ---------------------------------------------------------------------------

/** Marker values (9.1). Every amount is a `numeric(10,2)` no other fixture uses. */
export const MARKERS = {
  baseRate: '7391.17',
  secondRate: '6283.29',
  clientName: 'MARKER-CLIENT-NAME',
  billingAddress: 'MARKER-BILLING-ADDRESS',
  siteName: 'MARKER-SITE-NAME',
  accessNotes: 'MARKER-ACCESS-NOTES',
  contactName: 'MARKER-CONTACT-NAME',
  contactEmail: 'marker.contact@gate.example.invalid',
  contactPhone: '+44 0000 000111',
} as const;

export interface OperationalUsers {
  readonly companyId: string;
  readonly ceo: SeededUser;
  readonly pm1: SeededUser;
  readonly pm2: SeededUser;
  readonly worker1: SeededUser;
  readonly worker2: SeededUser;
}

/** A fresh company with the users of 9.1: a CEO, two project managers and two workers. No operational row. */
export async function seedOperationalUsers(h: Harness): Promise<OperationalUsers> {
  const companyId = await freshCompany(h, { users: false });
  const ceo = await seedUser(h, { companyId, role: 'ceo' });
  const pm1 = await seedUser(h, { companyId, role: 'pm' });
  const pm2 = await seedUser(h, { companyId, role: 'pm' });
  const worker1 = await seedUser(h, { companyId, role: 'worker' });
  const worker2 = await seedUser(h, { companyId, role: 'worker' });
  return { companyId, ceo, pm1, pm2, worker1, worker2 };
}

export async function seedClient(h: Harness, companyId: string, createdBy: string, clientId: string = randomUUID()): Promise<string> {
  await h.ownerQuery(
    `INSERT INTO operational.clients (company_id, client_id, name, billing_address, payment_terms_days, created_by)
     VALUES ($1, $2, $3, $4, 30, $5)`,
    [companyId, clientId, MARKERS.clientName, MARKERS.billingAddress, createdBy],
  );
  return clientId;
}

export async function seedSite(
  h: Harness,
  companyId: string,
  clientId: string,
  createdBy: string,
  options: { siteId?: string; assignedPmId?: string | null } = {},
): Promise<string> {
  const siteId = options.siteId ?? randomUUID();
  await h.ownerQuery(
    `INSERT INTO operational.sites
       (company_id, site_id, client_id, name, address_street, address_city, address_postcode, address_country, site_type, assigned_pm_id, access_notes, created_by)
     VALUES ($1, $2, $3, $4, 'Gate Street 1', 'Gateford', 'GA1 1TE', 'GB', 'office', $5, $6, $7)`,
    [companyId, siteId, clientId, MARKERS.siteName, options.assignedPmId ?? null, MARKERS.accessNotes, createdBy],
  );
  return siteId;
}

export async function seedContact(h: Harness, companyId: string, siteId: string, createdBy: string, contactId: string = randomUUID()): Promise<string> {
  await h.ownerQuery(
    `INSERT INTO operational.site_contacts (company_id, contact_id, site_id, kind, name, role, phone, email, created_by)
     VALUES ($1, $2, $3, 'site', $4, 'Caretaker', $5, $6, $7)`,
    [companyId, contactId, siteId, MARKERS.contactName, MARKERS.contactPhone, MARKERS.contactEmail, createdBy],
  );
  return contactId;
}

export async function seedWorkerProfile(
  h: Harness,
  companyId: string,
  userId: string,
  createdBy: string,
  classification: 'employee' | 'contractor' = 'employee',
): Promise<void> {
  await h.ownerQuery('INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, $3, $4)', [
    companyId, userId, classification, createdBy,
  ]);
}

export async function seedPmProfile(h: Harness, companyId: string, userId: string, createdBy: string): Promise<void> {
  await h.ownerQuery('INSERT INTO operational.pm_profiles (company_id, user_id, created_by) VALUES ($1, $2, $3)', [companyId, userId, createdBy]);
}

export async function seedWorkerRate(
  h: Harness,
  companyId: string,
  workerId: string,
  setBy: string,
  options: { rate?: string; setAt?: Date; rateId?: string } = {},
): Promise<string> {
  const rateId = options.rateId ?? randomUUID();
  // `set_at` is named only when a test needs a past one (3.10: inserted as owner).
  const past = options.setAt === undefined ? [] : [options.setAt];
  await h.ownerQuery(
    `INSERT INTO operational.worker_rates (company_id, rate_id, worker_id, rate, rate_currency, set_by${past.length ? ', set_at' : ''})
     VALUES ($1, $2, $3, $4, 'GBP', $5${past.length ? ', $6' : ''})`,
    [companyId, rateId, workerId, options.rate ?? MARKERS.baseRate, setBy, ...past],
  );
  return rateId;
}

export interface PreviousAddressValues {
  readonly addressId?: string;
  readonly clientId?: string;
  readonly siteId?: string;
  /** Text as PostgreSQL reads a `timestamptz`, so that a test can state microseconds. */
  readonly replacedAt?: string;
  readonly billingAddress?: string;
  readonly street?: string;
}

/**
 * One row of T3-13: a client's (with `clientId`) or a site's (with `siteId`). `seedOperational` writes none: the table
 * arrives in M1c-0, after the other tables of part 3.1.
 */
export async function seedPreviousAddress(h: Harness, companyId: string, replacedBy: string, values: PreviousAddressValues): Promise<string> {
  const addressId = values.addressId ?? randomUUID();
  const site = values.siteId !== undefined;
  const row: Record<string, unknown> = {
    company_id: companyId,
    address_id: addressId,
    ...(site
      ? { site_id: values.siteId, address_street: values.street ?? 'Gate Old Street 1', address_city: 'Gateford', address_postcode: 'GA1 0LD', address_country: 'GB' }
      : { client_id: values.clientId, billing_address: values.billingAddress ?? 'Gate Old Billing 1' }),
    replaced_by: replacedBy,
    ...(values.replacedAt === undefined ? {} : { replaced_at: values.replacedAt }),
  };
  const names = Object.keys(row);
  await h.ownerQuery(
    `INSERT INTO operational.previous_addresses (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(row),
  );
  return addressId;
}

export interface OperationalSeed extends OperationalUsers {
  readonly clientId: string;
  readonly siteId: string;
  readonly contactId: string;
  readonly rateId: string;
}

/** One row in every table of part 3.1: PM1's site, worker1's profile and rate, PM1's profile. */
export async function seedOperational(h: Harness): Promise<OperationalSeed> {
  const users = await seedOperationalUsers(h);
  const { companyId, ceo, pm1, worker1 } = users;
  const clientId = await seedClient(h, companyId, ceo.userId);
  const siteId = await seedSite(h, companyId, clientId, ceo.userId, { assignedPmId: pm1.userId });
  const contactId = await seedContact(h, companyId, siteId, ceo.userId);
  await seedWorkerProfile(h, companyId, worker1.userId, ceo.userId);
  await seedPmProfile(h, companyId, pm1.userId, ceo.userId);
  const rateId = await seedWorkerRate(h, companyId, worker1.userId, ceo.userId);
  return { ...users, clientId, siteId, contactId, rateId };
}

// ---------------------------------------------------------------------------
// "S": nothing written (Phase 2 §9.1, applied to every operational table)
// ---------------------------------------------------------------------------

/** The tables of schema `operational`, read from the catalogue, so a table added later is in the snapshot. */
export async function operationalTables(h: Harness): Promise<string[]> {
  const found = await h.ownerQuery<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'operational' AND c.relkind = 'r' ORDER BY 1`,
  );
  // Empty would make every "S" pass without proving anything.
  if (found.rows.length === 0) throw new Error('gate: schema operational has no table');
  return found.rows.map((r) => r.name);
}

export interface OperationalState {
  readonly rows: Record<string, string[]>;
  readonly counts: { readonly audit: number; readonly outbox: number; readonly events: number };
}

/** Every operational row of the companies, with the counts of audit entries, outbox rows and logged events (all companies). */
export async function operationalState(h: Harness, ...companyIds: string[]): Promise<OperationalState> {
  const rows: Record<string, string[]> = {};
  for (const table of await operationalTables(h)) {
    const found = await h.ownerQuery<{ row: string }>(`SELECT t::text AS row FROM operational."${table}" t WHERE company_id = ANY($1::uuid[]) ORDER BY 1`, [
      companyIds,
    ]);
    rows[table] = found.rows.map((r) => r.row);
  }
  const counts = await h.ownerQuery<{ audit: number; outbox: number; events: number }>(
    `SELECT (SELECT count(*) FROM audit.audit_entries)::int AS audit, (SELECT count(*) FROM intelligence.event_outbox)::int AS outbox,
            (SELECT count(*) FROM intelligence.event_log)::int AS events`,
  );
  return { rows, counts: counts.rows[0]! };
}

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

export interface AuditRow {
  readonly entry_type: string;
  readonly actor_id: string | null;
  readonly actor_role: string;
  readonly source_object_type: string;
  readonly source_object_id: string;
  readonly destination_object_type: string | null;
  readonly destination_object_id: string | null;
  readonly job_id: string | null;
  readonly site_id: string | null;
  readonly client_id: string | null;
  readonly previous_value: unknown;
  readonly new_value: unknown;
  readonly metadata: Record<string, unknown>;
}

export interface ReadFilter {
  readonly type?: string;
  readonly sourceObjectId?: string;
}

/** A company's audit entries, oldest first. */
export async function auditEntries(h: Harness, companyId: string, filter: ReadFilter = {}): Promise<AuditRow[]> {
  const found = await h.ownerQuery<AuditRow>(
    `SELECT entry_type, actor_id, actor_role, source_object_type, source_object_id, destination_object_type, destination_object_id,
            job_id, site_id, client_id, previous_value, new_value, metadata
       FROM audit.audit_entries
      WHERE company_id = $1 AND ($2::text IS NULL OR entry_type = $2) AND ($3::uuid IS NULL OR source_object_id = $3)
      ORDER BY sequence_no`,
    [companyId, filter.type ?? null, filter.sourceObjectId ?? null],
  );
  return found.rows;
}

export interface EventRow {
  readonly event_type: string;
  readonly source_module: string;
  readonly actor_id: string | null;
  readonly source_object_type: string;
  readonly source_object_id: string;
  readonly job_id: string | null;
  readonly payload: Record<string, unknown>;
}

/** A company's recorded events (the outbox), oldest first. */
export async function recordedEvents(h: Harness, companyId: string, filter: ReadFilter = {}): Promise<EventRow[]> {
  const found = await h.ownerQuery<EventRow>(
    `SELECT event_type, source_module, actor_id, source_object_type, source_object_id, job_id, payload
       FROM intelligence.event_outbox
      WHERE company_id = $1 AND ($2::text IS NULL OR event_type = $2) AND ($3::uuid IS NULL OR source_object_id = $3)
      ORDER BY created_at, outbox_id`,
    [companyId, filter.type ?? null, filter.sourceObjectId ?? null],
  );
  return found.rows;
}
