/** A smoke test of the §9 fixture (`support/phase6a/fixture.ts`); not a spec row. It works, and it can fail. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { JOB_STATUSES, VISIBLE_STATUSES, mayNotSee, seedPortalFixture, type Fixture } from '../../support/phase6a/fixture.ts';

let h: Harness;
let f: Fixture;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  f = await seedPortalFixture(h);
});
afterAll(async () => {
  await h?.close();
});

const stored = async (companyId: string): Promise<string> =>
  (await h.ownerQuery<{ text: string }>(
    `SELECT concat_ws(' ',
       (SELECT string_agg(c::text, ' ') FROM operational.clients c WHERE company_id = $1),
       (SELECT string_agg(s::text, ' ') FROM operational.sites s WHERE company_id = $1),
       (SELECT string_agg(s::text, ' ') FROM operational.site_contacts s WHERE company_id = $1),
       (SELECT string_agg(j::text, ' ') FROM operational.jobs j WHERE company_id = $1),
       (SELECT string_agg(a::text, ' ') FROM operational.job_assignments a WHERE company_id = $1),
       (SELECT string_agg(m::text, ' ') FROM operational.job_milestones m WHERE company_id = $1),
       (SELECT string_agg(d::text, ' ') FROM operational.job_deliverables d WHERE company_id = $1),
       (SELECT string_agg(w::text, ' ') FROM operational.worker_profiles w WHERE company_id = $1),
       (SELECT string_agg(r::text, ' ') FROM operational.worker_rates r WHERE company_id = $1),
       (SELECT string_agg(concat_ws(' ', u.display_name, a.email, u.user_id), ' ')
          FROM identity.users u JOIN identity.sign_in_addresses a USING (company_id, user_id) WHERE u.company_id = $1),
       (SELECT string_agg(concat_ws(' ', c.name, f.contact_email, f.contact_phone), ' ')
          FROM tenant.companies c JOIN tenant.configurations f USING (company_id) WHERE c.company_id = $1)) AS text`,
    [companyId],
  )).rows[0]!.text;

describe('§9 fixture', () => {
  it('G6a-00: X and Y in one company and a client in another, each with a job in all six statuses; X has an archived site', async () => {
    expect(f.x.companyId).toBe(f.y.companyId);
    expect(f.other.companyId).not.toBe(f.x.companyId);
    for (const c of [f.x, f.y, f.other]) {
      const found = await h.ownerQuery<{ job_id: string; status: string }>('SELECT job_id, status FROM operational.jobs WHERE company_id = $1 AND client_id = $2', [c.companyId, c.clientId]);
      const byId = new Map(found.rows.map((r) => [r.job_id, r.status]));
      expect(JOB_STATUSES.map((s) => byId.get(c.jobs[s].jobId))).toEqual(JOB_STATUSES);
    }
    const site = await h.ownerQuery<{ status: string }>('SELECT status FROM operational.sites WHERE site_id = $1', [f.x.archived.siteId]);
    expect(site.rows).toEqual([{ status: 'archived' }]);
  });

  it('G6a-00: every marker is stored, and none is shared between two clients or between hidden and shown', async () => {
    const text = { x: await stored(f.x.companyId), other: await stored(f.other.companyId) };
    for (const [c, where] of [[f.x, text.x], [f.y, text.x], [f.other, text.other]] as const) {
      expect(c.never.length).toBeGreaterThan(20);
      expect([...c.never, ...c.shown, ...c.ids, ...Object.values(c.company)].map((m, i) => (where.includes(m) ? -1 : i)).filter((i) => i >= 0)).toEqual([]);
      expect(c.never.filter((m) => c.shown.includes(m))).toEqual([]);
    }
    const shared = new Set([...f.x.never].filter((m) => f.y.never.includes(m)));
    // X and Y have one crew member: its five strings are all that both lists hold.
    expect(shared.size).toBe(5);
    expect(mayNotSee(f, 'x')).toEqual(expect.arrayContaining([...f.x.never, ...f.y.shown, ...f.other.shown]));
    expect(mayNotSee(f, 'x').filter((m) => f.x.shown.includes(m))).toEqual([]);
    expect(f.sharedAddress).toBe(f.users.pm2.email);
  });

  it('G6a-00: what X may not see holds Y, the other company and X\'s own draft and cancelled jobs, and nothing X is shown', () => {
    const forbidden = mayNotSee(f, 'x');
    const itemsOfY = f.y.jobs.active.items;
    expect(itemsOfY).toHaveLength(2);
    expect(forbidden).toEqual(expect.arrayContaining([
      ...itemsOfY.flatMap((i) => [i.id, i.title]),
      ...f.y.sites.map((s) => s.street),
      f.x.jobs.draft.title, f.x.jobs.draft.jobId, f.x.jobs.cancelled.title, f.x.jobs.cancelled.jobId,
      ...Object.values(f.other.company),
    ]));
    const own = [...VISIBLE_STATUSES.map((s) => f.x.jobs[s].title), ...f.x.jobs.active.items.map((i) => i.title), ...f.x.sites.map((s) => s.street), f.x.archived.street, ...Object.values(f.x.company)];
    expect(own.filter((m) => forbidden.includes(m))).toEqual([]);
  });
});
