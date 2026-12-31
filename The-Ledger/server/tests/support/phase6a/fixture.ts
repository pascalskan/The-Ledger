/**
 * The fixture of the client portal's gate (PHASE-6a-client-portal.md §9): two companies; in one, clients X and Y, each
 * with two sites and jobs in all six statuses, and X with an archived site; a staff address that X's account will use;
 * and in every column that must not leave the company a marker of its own, another for Y and for the second company.
 * Written by the owner: set-up, no audit entry, no event.
 *
 * Not here yet, because their tables arrive with the portal module: portal accounts, job summaries, client names of
 * staff, shares and requests.
 */
import { randomUUID } from 'node:crypto';
import type { Harness } from '../harness.ts';
import { marker } from '../ids.ts';
import { forbidInLogs } from '../log-capture.ts';
import { DELIVERABLES, MILESTONES, seedItem } from '../phase3/items.ts';
import { seedOperationalUsers, type OperationalUsers } from '../phase3/part-1.ts';
import { day, seedAssignment, walkJob, type JobStatus } from '../phase3/part-2.ts';
import { seedUser, type SeededUser } from '../users.ts';

export const JOB_STATUSES: readonly JobStatus[] = ['draft', 'scheduled', 'active', 'pending_closure', 'closed', 'cancelled'];
/** The statuses a client sees (§4.4). */
export const VISIBLE_STATUSES: readonly JobStatus[] = ['scheduled', 'active', 'pending_closure', 'closed'];

export interface FixtureSite {
  readonly siteId: string;
  readonly name: string;
  readonly street: string;
}

/** What `tenant` shows a portal user about their company (§4.4): to that company's clients, and to nobody else's. */
export interface FixtureCompany {
  readonly name: string;
  readonly contactEmail: string;
  readonly contactPhone: string;
}

export interface FixtureClient {
  readonly companyId: string;
  readonly clientId: string;
  readonly name: string;
  readonly sites: readonly [FixtureSite, FixtureSite];
  /** One job of each status, spread over the two sites. */
  readonly jobs: Readonly<Record<JobStatus, {
    readonly jobId: string;
    readonly siteId: string;
    readonly title: string;
    readonly items: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  }>>;
  readonly company: FixtureCompany;
  /** Ids of this client's rows (client, sites, jobs, items). */
  readonly ids: readonly string[];
  /** What the client itself may be shown (§4.4): names, streets, titles. No other client may see them. */
  readonly shown: readonly string[];
  /** What no portal answer may hold, its own client's included: draft and cancelled jobs among it. */
  readonly never: readonly string[];
}

export interface Fixture {
  readonly users: OperationalUsers;
  /** The second company's own people. */
  readonly otherUsers: OperationalUsers;
  /** The worker assigned to X's and Y's jobs. Name, address, profile label and rate are never shown. */
  readonly crew: SeededUser;
  readonly x: FixtureClient & { readonly archived: FixtureSite & { readonly jobId: string } };
  readonly y: FixtureClient;
  /** The second company's client. */
  readonly other: FixtureClient;
  /** The address of a member of staff (`users.pm2`) which is also the address of X's portal account. */
  readonly sharedAddress: string;
}

/** A marker the log sweep also forbids. */
function secret(label: string): string {
  const value = marker(label);
  forbidInLogs(value);
  return value;
}

let phones = 0;
const phone = (): string => {
  const value = `+44 7${String(100_000_000 + (phones += 1) * 7919).slice(-9)}`;
  forbidInLogs(value);
  return value;
};
// An address is stored lower-cased (identity's check), so the marker is made that way.
const mail = (label: string): string => {
  const value = `${marker(label).toLowerCase()}@gate.example.invalid`;
  forbidInLogs(value);
  return value;
};

interface Staff {
  readonly companyId: string;
  readonly ceo: SeededUser;
  readonly pm: SeededUser;
  readonly crew: SeededUser;
}

async function seedSiteOf(h: Harness, s: Staff, clientId: string, tag: string, never: string[], coordinate: number): Promise<FixtureSite> {
  const siteId = randomUUID();
  const name = marker(`${tag}-site`);
  const street = marker(`${tag}-street`);
  const accessNotes = secret(`${tag}-access`);
  // Seven decimals: no timestamp or amount of an answer can hold them by chance.
  const latitude = (coordinate + 0.0000907).toFixed(7);
  const longitude = (coordinate / 10 + 0.0000503).toFixed(7);
  const contact = { name: secret(`${tag}-cname`), role: secret(`${tag}-crole`), phone: phone(), email: mail(`${tag}-cmail`) };
  await h.ownerQuery(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city, address_postcode, address_country,
                                    site_type, assigned_pm_id, access_notes, latitude, longitude, created_by)
     VALUES ($1, $2, $3, $4, $5, 'Gateford', 'GA1 1TE', 'GB', 'office', $6, $7, $8, $9, $10)`,
    [s.companyId, siteId, clientId, name, street, s.pm.userId, accessNotes, latitude, longitude, s.ceo.userId],
  );
  await h.ownerQuery(
    `INSERT INTO operational.site_contacts (company_id, contact_id, site_id, kind, name, role, phone, email, created_by)
     VALUES ($1, $2, $3, 'site', $4, $5, $6, $7, $8)`,
    [s.companyId, randomUUID(), siteId, contact.name, contact.role, contact.phone, contact.email, s.ceo.userId],
  );
  never.push(accessNotes, contact.name, contact.role, contact.phone, contact.email, latitude, longitude);
  return { siteId, name, street };
}

/** A job inserted `draft` with a description of its own, then moved one allowed step at a time to `status`. */
async function seedJobOf(
  h: Harness,
  s: Staff,
  clientId: string,
  siteId: string,
  status: JobStatus,
  tag: string,
  dayOffset: number,
  never: string[],
): Promise<{ jobId: string; siteId: string; title: string; items: Array<{ id: string; title: string }> }> {
  const items: Array<{ id: string; title: string }> = [];
  const jobId = randomUUID();
  const title = marker(`${tag}-job`);
  const description = secret(`${tag}-desc`);
  await h.ownerQuery(
    `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, description, assigned_pm_id, scheduled_date, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [s.companyId, jobId, clientId, siteId, title, description, s.pm.userId, day(dayOffset), s.ceo.userId],
  );
  never.push(description);
  // Crew and items go on while the job is open.
  if (status !== 'draft') await walkJob(h, s.companyId, jobId, 'scheduled', s.ceo.userId);
  if (status === 'scheduled' || status === 'active') await seedAssignment(h, s.companyId, jobId, s.crew.userId, s.ceo.userId);
  if (status === 'active') {
    for (const list of [MILESTONES, DELIVERABLES]) {
      const itemDescription = secret(`${tag}-item`);
      const itemTitle = marker(`${tag}-title`);
      const id = await seedItem(h, list, s.companyId, jobId, s.ceo.userId, { title: itemTitle, description: itemDescription });
      items.push({ id, title: itemTitle });
      never.push(itemDescription);
    }
  }
  if (status === 'cancelled') {
    const reason = secret(`${tag}-reason`);
    await h.ownerQuery(
      `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $3, cancellation_reason = $4, updated_at = now()
        WHERE company_id = $1 AND job_id = $2`,
      [s.companyId, jobId, s.ceo.userId, reason],
    );
    never.push(reason);
  } else if (status === 'closed') {
    // The notes go in with the closing: a closed job cannot change.
    const notes = secret(`${tag}-closure`);
    await walkJob(h, s.companyId, jobId, 'pending_closure', s.ceo.userId);
    await h.ownerQuery(
      `UPDATE operational.jobs SET status = 'closed', closed_at = now(), closed_by = $3, closure_notes = $4, updated_at = now()
        WHERE company_id = $1 AND job_id = $2`,
      [s.companyId, jobId, s.ceo.userId, notes],
    );
    never.push(notes);
  } else if (status !== 'draft') {
    await walkJob(h, s.companyId, jobId, status, s.ceo.userId);
  }
  return { jobId, siteId, title, items };
}

async function seedClientOf(h: Harness, s: Staff, company: FixtureCompany, tag: string, coordinate: number): Promise<FixtureClient> {
  const clientId = randomUUID();
  const name = marker(`${tag}-client`);
  const commercial = { email: mail(`${tag}-bill-mail`), phone: phone(), billing: secret(`${tag}-billing`) };
  await h.ownerQuery(
    `INSERT INTO operational.clients (company_id, client_id, name, email, phone, billing_address, payment_terms_days, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, 30, $7)`,
    [s.companyId, clientId, name, commercial.email, commercial.phone, commercial.billing, s.ceo.userId],
  );
  const never = [commercial.email, commercial.phone, commercial.billing];
  const sites = [
    await seedSiteOf(h, s, clientId, `${tag}-1`, never, coordinate + 0.111),
    await seedSiteOf(h, s, clientId, `${tag}-2`, never, coordinate + 0.222),
  ] as const;
  const jobs = {} as Record<JobStatus, Awaited<ReturnType<typeof seedJobOf>>>;
  for (const [i, status] of JOB_STATUSES.entries()) {
    jobs[status] = await seedJobOf(h, s, clientId, sites[i % 2]!.siteId, status, `${tag}-${status.replace('_', '-')}`, 10 + 3 * (i + Math.round(coordinate)), never);
  }
  const all = Object.values(jobs);
  const visible = VISIBLE_STATUSES.map((status) => jobs[status]);
  const unseen = [jobs.draft, jobs.cancelled];
  const items = all.flatMap((j) => j.items);
  never.push(...unseen.flatMap((j) => [j.title, j.jobId]));
  return {
    companyId: s.companyId,
    company,
    clientId,
    name,
    sites,
    jobs,
    ids: [clientId, ...sites.map((x) => x.siteId), ...all.map((j) => j.jobId), ...items.map((i) => i.id)],
    shown: [name, ...sites.flatMap((x) => [x.name, x.street]), ...visible.map((j) => j.title), ...items.map((i) => i.title)],
    never,
  };
}

async function staffOf(h: Harness, tag: string): Promise<{ users: OperationalUsers; staff: Staff; hidden: string[] }> {
  const users = await seedOperationalUsers(h);
  const displayName = secret(`${tag}-surname`);
  const address = mail(`${tag}-crew-mail`);
  const crew = await seedUser(h, { companyId: users.companyId, role: 'worker', displayName, email: address });
  const label = secret(`${tag}-lbl`);
  const rate = tag === 'a' ? '8117.13' : '8231.19';
  await h.ownerQuery(
    `INSERT INTO operational.worker_profiles (company_id, user_id, classification, profile_label, created_by) VALUES ($1, $2, 'contractor', $3, $4)`,
    [users.companyId, crew.userId, label, users.ceo.userId],
  );
  await h.ownerQuery(
    `INSERT INTO operational.worker_rates (company_id, worker_id, rate, rate_currency, set_by) VALUES ($1, $2, $3, 'GBP', $4)`,
    [users.companyId, crew.userId, rate, users.ceo.userId],
  );
  return { users, staff: { companyId: users.companyId, ceo: users.ceo, pm: users.pm1, crew }, hidden: [displayName, address, label, rate, crew.userId] };
}

async function companyOf(h: Harness, companyId: string, tag: string): Promise<FixtureCompany> {
  // A company's name cannot be changed; `freshCompany` gave each one of its own.
  const { name } = (await h.ownerQuery<{ name: string }>('SELECT name FROM tenant.companies WHERE company_id = $1', [companyId])).rows[0]!;
  const company = { name, contactEmail: mail(`${tag}-co-mail`), contactPhone: phone() };
  await h.ownerQuery('UPDATE tenant.configurations SET contact_email = $2, contact_phone = $3 WHERE company_id = $1', [companyId, company.contactEmail, company.contactPhone]);
  return company;
}

export async function seedPortalFixture(h: Harness): Promise<Fixture> {
  const a = await staffOf(h, 'a');
  const b = await staffOf(h, 'b');
  const companyA = await companyOf(h, a.staff.companyId, 'a');
  const companyB = await companyOf(h, b.staff.companyId, 'b');
  const x = await seedClientOf(h, a.staff, companyA, 'x', 11);
  const y = await seedClientOf(h, a.staff, companyA, 'y', 22);
  const other = await seedClientOf(h, b.staff, companyB, 'other', 33);

  // X's archived site, with a closed job made before the site was archived.
  const never: string[] = [];
  const archived = await seedSiteOf(h, a.staff, x.clientId, 'x-arch', never, 44.333);
  const job = await seedJobOf(h, a.staff, x.clientId, archived.siteId, 'closed', 'x-arch', 200, never);
  await h.ownerQuery(
    `UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $3, updated_at = now() WHERE company_id = $1 AND site_id = $2`,
    [a.staff.companyId, archived.siteId, a.staff.ceo.userId],
  );

  return {
    users: a.users,
    otherUsers: b.users,
    crew: a.staff.crew,
    x: {
      ...x,
      archived: { ...archived, jobId: job.jobId },
      ids: [...x.ids, archived.siteId, job.jobId],
      shown: [...x.shown, archived.name, archived.street, job.title],
      never: [...x.never, ...never, ...a.hidden],
    },
    y: { ...y, never: [...y.never, ...a.hidden] },
    other: { ...other, never: [...other.never, ...b.hidden] },
    sharedAddress: a.users.pm2.email,
  };
}

/** Every string no answer to `client`'s portal user may hold: its own hidden ones, all of every other client's, and another company's. */
export function mayNotSee(f: Fixture, client: 'x' | 'y' | 'other'): string[] {
  const all = { x: f.x, y: f.y, other: f.other };
  return Object.entries(all).flatMap(([key, c]) => {
    if (key === client) return [...c.never];
    const company = c.companyId === all[client].companyId ? [] : [c.companyId, ...Object.values(c.company)];
    return [...c.never, ...c.shown, ...c.ids, ...company];
  });
}
