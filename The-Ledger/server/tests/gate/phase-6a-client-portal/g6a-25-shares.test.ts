/**
 * PHASE-6a-client-portal.md §9: G6a-25, the sharing half. Summaries, crew names, shares, uploads and a revocation, and then
 * a search of the audit entries, events and log lines for the typed text, names, addresses and link tokens.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { portal, staff, trail } from '../../support/phase6a/app.ts';
import { PLANTED } from '../../support/phase6a/pictures.ts';
import { seedWorld, share, text, worldGate, type World, type WorldGate } from '../../support/phase6a/world.ts';

let h: Harness;
let gate: WorldGate;
let w: World;
let left: { audit: string; events: string; logs: string; types: Set<string> };
/** What was typed, by name: never an id. */
const typed: Record<string, string> = {};
const linkTokens: string[] = [];
const tokenOf = (url: string) => {
  const found = [...new URL(url, 'http://gate').searchParams.values()].filter((v) => v.length > 20);
  expect(found.length, 'the link carries a token').toBeGreaterThan(0);
  return found;
};

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  gate = await worldGate(h);
  w = await seedWorld(h, gate);
  const ceo = w.tokens.ceo;
  const pdf = Buffer.from(`%PDF-1.7\n${PLANTED}-inside-the-file\n%%EOF\n`, 'latin1');
  const asked = await staff(gate, 'post', '/client-portal/uploads', ceo, { siteId: w.x.c.sites[0].siteId, contentType: 'application/pdf', sizeBytes: pdf.length });
  expect(asked.status, JSON.stringify(asked.body)).toBe(201);
  linkTokens.push(...tokenOf(asked.body.data.url));
  expect((await request(gate.app).put(asked.body.data.url).set(asked.body.data.headers).send(pdf)).status).toBe(204);
  expect((await staff(gate, 'post', `/client-portal/uploads/${asked.body.data.uploadId}/complete`, ceo)).status).toBe(200);
  typed.fileTitle = text('file-title');
  const fileShare = await share(gate, ceo, { kind: 'file', uploadId: asked.body.data.uploadId, title: typed.fileTitle, category: 'certificate' });
  const token = w.x.session.accessToken;
  for (const id of [w.x.shares.summary, w.x.shares.photo, fileShare]) {
    expect((await portal(gate, 'get', `/documents/${id}`, { token })).status).toBe(200);
  }
  const link = await portal(gate, 'post', `/documents/${fileShare}/download`, { token });
  expect(link.status).toBe(200);
  linkTokens.push(...tokenOf(link.body.data.url));
  expect((await staff(gate, 'post', `/client-portal/shares/${fileShare}/revoke`, ceo)).status).toBe(200);

  Object.assign(typed, {
    shareSummaryTitle: w.x.titles.summary, sharePhotoTitle: w.x.titles.photo, revokedTitle: w.x.titles.revoked,
    workSummary: w.x.report.summary, observation: w.x.report.observations[0], firstName: w.x.crewName.firstName,
    roleLabel: w.x.crewName.roleLabel, contactName: w.x.account.contactName, address: w.x.account.email, insideTheFile: `${PLANTED}-inside-the-file`,
    ...Object.fromEntries(Object.values(w.x.summaries).map((s, i) => [`jobSummary${i}`, s])),
  });
  const { audit, events } = await trail(h, w.x.c.companyId);
  left = {
    audit: JSON.stringify(audit), events: JSON.stringify(events), logs: h.logs.raw().join('\n'),
    types: new Set([...audit.map((r) => r.entry_type as string), ...events.map((r) => r.event_type as string)]),
  };
}, 180_000);
afterAll(async () => {
  gate?.close();
  await h?.close();
});

describe('G6a-25: what sharing leaves behind holds no typed text, name, address or link token', () => {
  it('the trail is there to be searched', () => {
    for (const type of ['document_shared_with_client', 'document_access_revoked', 'client_viewed_document', 'client_job_summary_changed',
      'client_crew_name_changed', 'DocumentSharedWithClient', 'DocumentAccessRevoked']) {
      expect(left.types.has(type), type).toBe(true);
    }
    expect(left.logs.length).toBeGreaterThan(1000);
    for (const value of [...Object.values(typed), ...linkTokens]) expect(value?.length ?? 0).toBeGreaterThan(8);
  });

  it('none of it is in an audit entry, an event or a log line', () => {
    const found: string[] = [];
    for (const where of ['audit', 'events', 'logs'] as const) {
      for (const [name, value] of Object.entries(typed)) if (left[where].includes(value)) found.push(`${where}: ${name}`);
      linkTokens.forEach((value, i) => { if (left[where].includes(value)) found.push(`${where}: link token ${i}`); });
    }
    expect(found).toEqual([]);
  });
});
