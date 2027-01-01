/** PHASE-6a-client-portal.md §9: what is shared. G6a-16, 17, 18 and 28, correction against share (G6a-22), and G6a-23. */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { pollUntil } from '../../support/latch.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { start } from '../../support/phase2/http.ts';
import { storedObjects } from '../../support/phase4/intake.ts';
import { committed, insertRow } from '../../support/phase4/seeds.ts';
import { ceoToken, expectCode, portal, staff } from '../../support/phase6a/app.ts';
import { ADOBE, adobeJpeg, BROKEN, chunk, DRAWN, IDAT, jpeg, PLANTED, png } from '../../support/phase6a/pictures.ts';
import {
  seedReport, seedWorld, share, sharePhoto, shareSummary, stored, text, worldGate,
  type Report, type World, type WorldGate,
} from '../../support/phase6a/world.ts';
import { seedUser, signInAs } from '../../support/users.ts';

let h: Harness;
let gate: WorldGate;
let w: World;
let ceo: string;
let pm: string;
/** A project manager who manages nothing. */
let nobody: string;
let worker: string;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  gate = await worldGate(h);
  w = await seedWorld(h, gate);
  ceo = w.tokens.ceo;
  pm = (await signInAs(h, w.f.users.pm1)).accessToken;
  nobody = (await signInAs(h, await seedUser(h, { companyId: company(), role: 'pm' }))).accessToken;
  worker = (await signInAs(h, await seedUser(h, { companyId: company(), role: 'worker' }))).accessToken;
}, 120_000);
afterAll(async () => {
  gate?.close();
  await h?.close();
});

const company = () => w.f.users.companyId;
const shares = (token: string, body: unknown) => staff(gate, 'post', '/client-portal/shares', token, body);
const client = (path: string) => portal(gate, 'get', path, { token: w.x.session.accessToken });
const download = (shareId: string) => portal(gate, 'post', `/documents/${shareId}/download`, { token: w.x.session.accessToken });

/** Every share row and line, and every object in the store: what a refused share must leave. */
async function nothing(): Promise<unknown[]> {
  const rows = async (table: string) => (await h.ownerQuery(`SELECT t::text FROM portal.${table} t ORDER BY 1`)).rows;
  return [await rows('document_shares'), await rows('share_observations'), await rows('uploads'), storedObjects(gate.root)];
}

/** The bytes a signed link gives. */
async function bytesAt(url: string): Promise<{ status: number; body: Buffer }> {
  const res = await request(gate.app).get(url).buffer(true).parse((response, done) => {
    const parts: Buffer[] = [];
    response.on('data', (part: Buffer) => parts.push(part));
    response.on('end', () => done(null, Buffer.concat(parts)));
  });
  return { status: res.status, body: res.body as Buffer };
}

const original = async (key: string, type: string): Promise<Buffer> => {
  const storage = gate.storage as unknown as { signDownload(key: string, type: string, seconds?: number): Promise<{ url: string }> };
  return (await bytesAt((await storage.signDownload(key, type)).url)).body;
};

/** A report on X's scheduled job, with these photos. */
async function report(more: { photos?: Buffer[]; status?: 'pending_review' | 'approved' | 'rejected' | 'withdrawn' } = {}): Promise<Report> {
  const job = w.x.c.jobs.scheduled;
  const held = (await h.ownerQuery<{ assignment_id: string; worker_id: string }>(
    'SELECT assignment_id, worker_id FROM operational.job_assignments WHERE job_id = $1 AND removed_at IS NULL LIMIT 1', [job.jobId])).rows[0]!;
  return seedReport(gate, { companyId: company(), jobId: job.jobId, managerId: w.f.users.pm1.userId, workerId: held.worker_id, assignmentId: held.assignment_id, ...more });
}

const correct = async (submissionId: string, value: string) => {
  const res = await staff(gate, 'post', `/review-centre/submissions/${submissionId}/corrections`, pm, {
    correctionId: randomUUID(), afterCorrectionNo: 0, reason: 'Put right after a visit', changes: [{ field: 'workSummary', value }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
};

describe('G6a-16: only what was approved, by who may, from its own source', () => {
  it('a report that is pending, rejected or withdrawn, and its photo: 422 and nothing copied', async () => {
    for (const status of ['pending_review', 'rejected', 'withdrawn'] as const) {
      const r = await report({ status, photos: [jpeg()] });
      const before = await nothing();
      expectCode(await shares(ceo, shareSummary(r, 'Title')), 422, 'NOT_SHAREABLE', status);
      expectCode(await shares(ceo, sharePhoto(r.photos[0]!, 'Title')), 422, 'NOT_SHAREABLE', status);
      expect(await nothing()).toEqual(before);
    }
  });

  it('a receipt of an approved expense and a photo of an issue are never shared', async () => {
    const job = w.x.c.jobs.scheduled;
    const by = w.x.workers[0]!.userId;
    const [expense, issueId, receipt, issuePhoto] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const picture = jpeg();
    const keys = [await stored(gate, company(), picture, 'image/jpeg'), await stored(gate, company(), picture, 'image/jpeg')];
    await committed(h, async (c) => {
      await insertRow(c, 'submissions', { company_id: company(), submission_id: expense, submission_type: 'expense', job_id: job.jobId, submitter_id: by, requires_ceo: false });
      await insertRow(c, 'expense_submissions', { company_id: company(), submission_id: expense, amount: '12.50', category: 'travel', date_incurred: '2026-01-05', description: 'Gate expense' });
      await c.query(
        `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description)
         VALUES ($1, $2, $3, $4, $5, 'access', 'operational', 'Gate', 'Locked')`,
        [company(), issueId, job.jobId, job.siteId, by],
      );
      for (const [i, [fileId, parent, column, purpose]] of ([[receipt, expense, 'submission_id', 'receipt'], [issuePhoto, issueId, 'issue_id', 'issue_photo']] as const).entries()) {
        await c.query(
          `INSERT INTO review.files (company_id, file_id, ${column}, purpose, position, content_type, byte_size, uploaded_by)
           VALUES ($1, $2, $3, $4, 1, 'image/jpeg', $5, $6)`,
          [company(), fileId, parent, purpose, picture.length, by],
        );
        await c.query('UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1', [fileId, keys[i]]);
      }
      await c.query('UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1', [expense, w.f.users.pm1.userId]);
      await c.query(`UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1`, [expense, w.f.users.pm1.userId]);
    });
    const before = await nothing();
    for (const fileId of [receipt, issuePhoto]) expectCode(await shares(ceo, sharePhoto({ fileId }, 'Title')), 422, 'NOT_SHAREABLE');
    expectCode(await shares(ceo, { ...shareSummary(await report(), 'Title'), submissionId: expense }), 422, 'NOT_SHAREABLE');
    // The report made above added nothing to portal or the store of shares.
    expect((await nothing()).slice(0, 3)).toEqual(before.slice(0, 3));
  });

  it('a manager of another job is 403, a worker 403; a client, site or job sent with a share is 400', async () => {
    const r = await report({ photos: [jpeg()] });
    const before = await nothing();
    for (const token of [nobody, worker]) {
      expectCode(await shares(token, shareSummary(r, 'Title')), 403, 'FORBIDDEN');
      expectCode(await shares(token, sharePhoto(r.photos[0]!, 'Title')), 403, 'FORBIDDEN');
    }
    for (const extra of [{ clientId: w.x.c.clientId }, { siteId: w.x.c.sites[0].siteId }, { jobId: w.x.c.jobs.scheduled.jobId }]) {
      expectCode(await shares(ceo, shareSummary(r, 'Title', extra)), 400, 'VALIDATION_ERROR', Object.keys(extra)[0]);
    }
    expect(await nothing()).toEqual(before);
  });

  it('a share row whose client is not the client of its job is refused by the database: 23503', async () => {
    const r = await report();
    const job = w.x.c.jobs.scheduled;
    const insert = (clientId: string) => asRole(h, 'ledger_app',
      `INSERT INTO portal.document_shares (company_id, client_id, site_id, job_id, kind, category, title, report_submission_id, correction_no, work_summary, shared_by)
       VALUES ($1, $2, $3, $4, 'report_summary', 'work_report', 'Row', $5, 0, 'Text', $6)`,
      [company(), clientId, job.siteId, job.jobId, r.submissionId, w.f.users.ceo.userId]);
    expect((await insert(w.y.c.clientId)).code).toBe('23503');
    expect((await insert(w.x.c.clientId)).ok).toBe(true);
  });

  it('a preview that a correction has overtaken is 409: nothing is copied', async () => {
    const r = await report();
    await correct(r.submissionId, text('corrected'));
    const before = await nothing();
    expectCode(await shares(pm, shareSummary(r, 'Title')), 409, 'CONTENT_CHANGED');
    expect(await nothing()).toEqual(before);
  });

  it('G6a-22: a correction committed while the share waits for the job: 409', async () => {
    const r = await report();
    const before = (await nothing()).slice(0, 3);
    const res = await h.pools.owner.withClient(async (holder) => {
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR UPDATE', [w.x.c.jobs.scheduled.jobId]);
      const waiting = start(shares(pm, shareSummary(r, 'Title')));
      await pollUntil(async () =>
        (await h.ownerQuery(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rowCount !== 0,
        { label: 'the share waiting for the job' });
      await holder.query(
        `INSERT INTO review.item_corrections (correction_id, company_id, submission_id, correction_no, corrected_by, reason, changes)
         VALUES ($1, $2, $3, 1, $4, 'Put right after a visit', '[{"field":"workSummary","value":"New"}]')`,
        [randomUUID(), company(), r.submissionId, w.f.users.ceo.userId],
      );
      await holder.query('COMMIT');
      return waiting;
    });
    expectCode(res, 409, 'CONTENT_CHANGED');
    expect((await nothing()).slice(0, 3)).toEqual(before);
  });
});

describe('G6a-17: a share is a copy, and a picture is stripped', () => {
  it('the text stays as shared after a correction, and staff see it marked; the client is told nothing', async () => {
    const r = await report();
    const id = await share(gate, pm, shareSummary(r, text('kept')));
    const before = (await client(`/documents/${id}`)).body.data;
    expect(before.workSummary).toBe(r.summary);
    const later = text('later');
    await correct(r.submissionId, later);
    expect((await client(`/documents/${id}`)).body.data).toEqual(before);
    const staffList = await staff(gate, 'get', `/client-portal/shares?jobId=${w.x.c.jobs.scheduled.jobId}`, ceo);
    expect(staffList.body.data.find((s: { shareId: string }) => s.shareId === id).correctedSince).toBe(true);
    const seen = JSON.stringify([(await client('/documents')).body, (await client(`/documents/${id}`)).body]);
    expect(seen).not.toContain(later);
    expect(seen).not.toContain('corrected');
  });

  /** The value of the one orientation tag of an EXIF segment, and how many entries its directory has. */
  function orientationOf(picture: Buffer): { entries: number; tag: number; value: number } | null {
    const at = picture.indexOf('Exif\0\0', 0, 'latin1');
    if (at < 0) return null;
    const tiff = picture.subarray(at + 6);
    const little = tiff.toString('latin1', 0, 2) === 'II';
    const u16 = (i: number) => (little ? tiff.readUInt16LE(i) : tiff.readUInt16BE(i));
    const ifd = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    return { entries: u16(ifd), tag: u16(ifd + 2), value: u16(ifd + 10) };
  }

  async function copyOf(picture: Buffer): Promise<{ got: Buffer; original: Buffer }> {
    const r = await report({ photos: [picture] });
    const id = await share(gate, ceo, sharePhoto(r.photos[0]!, text('photo')));
    const link = await download(id);
    expect(link.status, JSON.stringify(link.body)).toBe(200);
    const got = await bytesAt(link.body.data.url);
    expect(got.status).toBe(200);
    return { got: got.body, original: await original(r.photos[0]!.key, picture[0] === 0x89 ? 'image/png' : 'image/jpeg') };
  }

  it('a JFIF picture: nothing planted comes out, the drawing is the same and the orientation is kept', async () => {
    for (const orientation of [1, 6]) {
      const picture = jpeg(orientation);
      const { got, original: kept } = await copyOf(picture);
      expect(got.includes(PLANTED), `planted, orientation ${orientation}`).toBe(false);
      expect(got.includes(DRAWN), 'the tables, frame and scan').toBe(true);
      expect(got.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      expect(got.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
      expect(orientationOf(got)).toEqual(orientation === 1 ? null : { entries: 1, tag: 0x0112, value: orientation });
      expect(kept).toEqual(picture);
    }
  });

  it('an Adobe picture: the segment keeps its twelve bytes and nothing after them, and no JFIF header is added', async () => {
    const { got, original: kept } = await copyOf(adobeJpeg());
    expect(got.includes(PLANTED)).toBe(false);
    expect(got.includes(Buffer.concat([Buffer.from([0xff, 0xee, 0, ADOBE.length + 2]), ADOBE]))).toBe(true);
    expect(got.includes('JFIF', 0, 'latin1')).toBe(false);
    expect(got.includes(DRAWN)).toBe(true);
    expect(kept.includes(PLANTED)).toBe(true);
  });

  it('a PNG: only the chunks that draw it', async () => {
    const { got, original: kept } = await copyOf(png());
    expect(got.includes(PLANTED)).toBe(false);
    const types: string[] = [];
    for (let at = 8; at < got.length; at += 12 + got.readUInt32BE(at)) types.push(got.toString('latin1', at + 4, at + 8));
    expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(got.includes(IDAT)).toBe(true);
    expect(got.includes(chunk('IEND'))).toBe(true);
    expect(kept.includes(PLANTED)).toBe(true);
  });

  it('a broken picture is 422, and no copy stays', async () => {
    const r = await report({ photos: [BROKEN] });
    const before = await nothing();
    expectCode(await shares(ceo, sharePhoto(r.photos[0]!, 'Title')), 422, 'NOT_SHAREABLE');
    expect(await nothing()).toEqual(before);
  });
});

describe('G6a-18: a revoked share is gone', () => {
  it('not listed, read or downloaded; an issued link lives 60 seconds and no more', async () => {
    const r = await report({ photos: [jpeg()] });
    const id = await share(gate, ceo, sharePhoto(r.photos[0]!, text('gone')));
    const first = await download(id);
    expect(new Date(first.body.data.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(60_500);
    expect((await bytesAt(first.body.data.url)).status).toBe(200);
    expect((await staff(gate, 'post', `/client-portal/shares/${id}/revoke`, ceo)).status).toBe(200);
    expect((await client('/documents')).body.data.map((d: { shareId: string }) => d.shareId)).not.toContain(id);
    expectCode(await client(`/documents/${id}`), 404, 'NOT_FOUND');
    expectCode(await download(id), 404, 'NOT_FOUND');
    expect(JSON.stringify((await client('/dashboard')).body)).not.toContain(id);
    // The link that was issued cannot be called back (§4.3): it works until its minute is over.
    expect((await bytesAt(first.body.data.url)).status).toBe(200);
    gate.passLinkTime(61);
    try {
      expect((await bytesAt(first.body.data.url)).status).toBeGreaterThanOrEqual(400);
    } finally {
      gate.passLinkTime(-61);
    }
  });

  it('is final: ledger_app cannot bring it back, rewrite it or delete it, and the row and file stay', async () => {
    const id = w.x.shares.revoked;
    const app = (sql: string) => asRole(h, 'ledger_app', sql, [id]);
    for (const sql of [
      `UPDATE portal.document_shares SET status = 'active', revoked_by = NULL, revoked_at = NULL WHERE share_id = $1`,
      `UPDATE portal.document_shares SET title = 'Another' WHERE share_id = $1`,
      `UPDATE portal.document_shares SET client_id = client_id WHERE share_id = $1`,
      `DELETE FROM portal.document_shares WHERE share_id = $1`,
      `DELETE FROM portal.share_observations WHERE share_id = $1`,
    ]) {
      expect((await app(sql)).ok, sql).toBe(false);
    }
    // What erasure may do (§3.5).
    expect((await app(`UPDATE portal.document_shares SET title = '[erased]' WHERE share_id = $1`)).ok).toBe(true);
  });

  it('G6a-23: a share and a revocation are recorded once, without the title or the text; a repeat writes nothing', async () => {
    const r = await report();
    const title = text('audited');
    const id = await share(gate, ceo, shareSummary(r, title));
    const revoke = () => staff(gate, 'post', `/client-portal/shares/${id}/revoke`, ceo);
    expect((await revoke()).status).toBe(200);
    const written = async () => [
      (await h.ownerQuery('SELECT entry_type, actor_id, client_id, job_id, site_id, previous_value, new_value, metadata FROM audit.audit_entries WHERE source_object_id = $1 ORDER BY sequence_no', [id])).rows,
      (await h.ownerQuery('SELECT event_type, payload FROM intelligence.event_outbox WHERE source_object_id = $1 ORDER BY created_at', [id])).rows,
    ] as const;
    const [audit, events] = await written();
    expect(audit.map((e) => e.entry_type)).toEqual(['document_shared_with_client', 'document_access_revoked']);
    const job = w.x.c.jobs.scheduled;
    for (const e of audit) expect(e).toMatchObject({ actor_id: w.f.users.ceo.userId, client_id: w.x.c.clientId, job_id: job.jobId, site_id: job.siteId });
    for (const word of ['report_summary', 'work_report', r.submissionId]) expect(JSON.stringify(audit[0])).toContain(word);
    const payload = { shareId: id, clientId: w.x.c.clientId, jobId: job.jobId, kind: 'report_summary' };
    expect(events).toEqual([{ event_type: 'DocumentSharedWithClient', payload }, { event_type: 'DocumentAccessRevoked', payload }]);
    const all = JSON.stringify([audit, events]);
    for (const secret of [title, r.summary, r.observations[0]]) expect(all).not.toContain(secret);
    expect((await revoke()).status).toBe(200);
    expect(await written()).toEqual([audit, events]);
  });
});

// ---------------------------------------------------------------------------
// G6a-28
// ---------------------------------------------------------------------------

const PDF = Buffer.from(`%PDF-1.7\n${PLANTED}-author\n%%EOF\n`, 'latin1');
const ask = (token: string, body: Record<string, unknown>) => staff(gate, 'post', '/client-portal/uploads', token, body);
const complete = (token: string, uploadId: string) => staff(gate, 'post', `/client-portal/uploads/${uploadId}/complete`, token);
const fields = (content: Buffer, contentType: string, more: Record<string, unknown> = {}) => ({
  siteId: w.x.c.sites[0].siteId, contentType, sizeBytes: content.length, ...more,
});
async function put(link: { url: string; headers: Record<string, string> }, content: Buffer): Promise<number> {
  return (await request(gate.app).put(link.url).set(link.headers).send(content)).status;
}
/** Asked for and sent, not yet completed. */
async function sent(token: string, content: Buffer, contentType: string, more: Record<string, unknown> = {}): Promise<string> {
  const res = await ask(token, fields(content, contentType, more));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  expect(await put(res.body.data, content)).toBe(204);
  return res.body.data.uploadId as string;
}
const shareFile = (uploadId: string, title: string) => ({ kind: 'file', uploadId, title, category: 'certificate' });
const uploads = async () => (await h.ownerQuery('SELECT t::text FROM portal.uploads t ORDER BY 1')).rows;

describe('G6a-28: uploads', () => {
  it('a wrong type, over 10 MB, an unknown field, or a site or job that is not there or not theirs: nothing', async () => {
    const before = await nothing();
    const good = fields(PDF, 'application/pdf');
    for (const bad of [{ ...good, contentType: 'text/html' }, { ...good, sizeBytes: 10 * 1024 * 1024 + 1 }, { ...good, sizeBytes: 0 }, { ...good, clientId: w.x.c.clientId }]) {
      expectCode(await ask(ceo, bad), 400, 'VALIDATION_ERROR', JSON.stringify(bad));
    }
    for (const siteId of [w.other.c.sites[0].siteId, randomUUID()]) expectCode(await ask(ceo, { ...good, siteId }), 404, 'NOT_FOUND', siteId);
    // A job that cannot be named with this site. The plan gives no code for a job (G6a-28 names sites only); these are
    // the code's: one of the company's on another site is not shareable, another company's is as one that is not there.
    expectCode(await ask(ceo, { ...good, jobId: w.y.c.jobs.scheduled.jobId }), 422, 'NOT_SHAREABLE', "another client's job");
    for (const jobId of [w.other.c.jobs.scheduled.jobId, randomUUID()]) expectCode(await ask(ceo, { ...good, jobId }), 404, 'NOT_FOUND', jobId);
    expectCode(await ask(worker, good), 403, 'FORBIDDEN');
    expect([403, 404]).toContain((await ask(nobody, good)).status);
    expect(await nothing()).toEqual(before);
  });

  it('bytes that are not the declared type, or not the declared size: 422 and no copy stays', async () => {
    for (const [content, declared] of [[png(), 'application/pdf'], [PDF, 'image/png'], [BROKEN, 'image/jpeg']] as const) {
      const objects = storedObjects(gate.root);
      const id = await sent(ceo, content, declared);
      expectCode(await complete(ceo, id), 422, 'NOT_SHAREABLE', declared);
      expect(storedObjects(gate.root), declared).toEqual(objects);
      expectCode(await shares(ceo, shareFile(id, 'Title')), 422, 'NOT_SHAREABLE');
    }
  });

  it('nothing sent is 409; completing twice is 409; somebody else is 404; before completion there is no share', async () => {
    const asked = await ask(pm, fields(PDF, 'application/pdf'));
    const id = asked.body.data.uploadId as string;
    expectCode(await complete(pm, id), 409, 'STEP_NOT_ALLOWED');
    expectCode(await shares(pm, shareFile(id, 'Title')), 422, 'NOT_SHAREABLE');
    expect(await put(asked.body.data, PDF)).toBe(204);
    // Only the person who asked completes it (§4.5), the CEO not excepted.
    expectCode(await complete(ceo, id), 404, 'NOT_FOUND');
    expectCode(await complete(worker, id), 403, 'FORBIDDEN');
    expect((await complete(pm, id)).status).toBe(200);
    const after = await nothing();
    expectCode(await complete(pm, id), 409, 'STEP_NOT_ALLOWED');
    expect(await nothing()).toEqual(after);
    // The link lives on: what is put under it afterwards is never what is shared.
    await put(asked.body.data, Buffer.from(`%PDF-1.7\n${'x'.repeat(PDF.length - 9)}`, 'latin1'));
    const shareId = await share(gate, pm, shareFile(id, text('late')));
    expect((await bytesAt((await download(shareId)).body.data.url)).body).toEqual(PDF);
  });

  it('a picture is stripped and a PDF kept as it is; the client of the site sees it, and no other', async () => {
    for (const [content, type, strip] of [[PDF, 'application/pdf', false], [jpeg(6), 'image/jpeg', true], [png(), 'image/png', true]] as const) {
      const id = await sent(ceo, content, type);
      const done = await complete(ceo, id);
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      const shareId = await share(gate, ceo, shareFile(id, text('file')));
      const got = (await bytesAt((await download(shareId)).body.data.url)).body;
      if (strip) expect(got.includes(PLANTED), type).toBe(false);
      else expect(got).toEqual(content);
      const detail = (await client(`/documents/${shareId}`)).body.data;
      expect([detail.contentType, detail.sizeBytes, detail.job, detail.workSummary]).toEqual([type, got.length, null, null]);
      expectCode(await portal(gate, 'get', `/documents/${shareId}`, { token: w.y.session.accessToken }), 404, 'NOT_FOUND');
    }
  });

  it('the database names no upload that is not completed, no original and no unapproved report: §3.5', async () => {
    const open = (await ask(ceo, fields(PDF, 'application/pdf'))).body.data.uploadId as string;
    const site = w.x.c.sites[0].siteId;
    const job = w.x.c.jobs.scheduled;
    const pending = await report({ status: 'pending_review', photos: [jpeg()] });
    const insert = (columns: Record<string, unknown>) => {
      const all: Record<string, unknown> = { company_id: company(), client_id: w.x.c.clientId, category: 'other', title: 'Row', shared_by: w.f.users.ceo.userId, ...columns };
      const names = Object.keys(all);
      return asRole(h, 'ledger_app', `INSERT INTO portal.document_shares (${names.join(', ')}) VALUES (${names.map((_n, i) => `$${i + 1}`).join(', ')})`, Object.values(all));
    };
    const key = `${company()}/files/${randomUUID()}`;
    expect(await insert({ site_id: site, kind: 'file', upload_id: open, storage_key: key, content_type: 'application/pdf', size_bytes: PDF.length })).toMatchObject({ ok: false, constraint: 'document_shares_completed_upload' });
    const approved = await report({ photos: [jpeg()] });
    expect(await insert({ site_id: job.siteId, job_id: job.jobId, kind: 'report_photo', report_submission_id: approved.submissionId, source_file_id: approved.photos[0]!.fileId, storage_key: approved.photos[0]!.key, content_type: 'image/jpeg', size_bytes: 10 })).toMatchObject({ ok: false, constraint: 'document_shares_copy_only' });
    expect(await insert({ site_id: job.siteId, job_id: job.jobId, kind: 'report_summary', report_submission_id: pending.submissionId, correction_no: 0, work_summary: 'Text' })).toMatchObject({ ok: false, constraint: 'document_shares_approved_report' });
    // One kept file has one owner: a share that is not of a file never names an upload's copy.
    const done = await sent(ceo, PDF, 'application/pdf');
    expect((await complete(ceo, done)).status).toBe(200);
    const uploaded = (await h.ownerQuery<{ storage_key: string }>('SELECT storage_key FROM portal.uploads WHERE upload_id = $1', [done])).rows[0]!.storage_key;
    expect(await insert({ site_id: job.siteId, job_id: job.jobId, kind: 'report_photo', report_submission_id: approved.submissionId, source_file_id: approved.photos[0]!.fileId, storage_key: uploaded, content_type: 'image/jpeg', size_bytes: 10 })).toMatchObject({ ok: false, code: '23514' });
    // And the other way: no upload is completed with a key a report's file or a share holds.
    const shared = (await h.ownerQuery<{ storage_key: string }>(
      'SELECT storage_key FROM portal.document_shares WHERE share_id = $1', [w.x.shares.photo])).rows[0]!.storage_key;
    for (const taken of [approved.photos[0]!.key, shared]) {
      const got = await asRole(h, 'ledger_app', 'UPDATE portal.uploads SET storage_key = $2, size_bytes = 10 WHERE upload_id = $1', [open, taken]);
      expect(got, taken).toMatchObject({ ok: false, code: '23514' });
    }
    // The same statement with a key of its own is taken: the refusals are the key's.
    expect(await asRole(h, 'ledger_app', 'UPDATE portal.uploads SET storage_key = $2, size_bytes = 10 WHERE upload_id = $1', [open, `${company()}/files/${randomUUID()}`])).toMatchObject({ ok: true });
  });
});
