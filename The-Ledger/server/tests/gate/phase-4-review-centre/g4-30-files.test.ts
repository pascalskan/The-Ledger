/**
 * G4-30 to 32, 124, and the file parts of G4-33, 34, 98 and 128: uploads, confirms and downloads. Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.12, 4.13, 5.1 (UC4-14, 15), 6.5 and 9.4. Job M2b2.
 * One company; the store is the platform's local disk under a folder of the test's own.
 *
 * A confirm answers 200 with the file's `FileRef`, and a repeat the same. The management download route (CEO and the
 * job's PM) comes with part 4.3.
 *
 * Red under: the submitter not checked (30); the upload URL signed for the final key, the copy skipped, or its size or
 * leading bytes not read (31); two copies kept (32); the size not bound into the URL (98); the account, the decision,
 * the issue's age or the job not read again under the locks (33, 34, 128); the incoming object deleted after a failure.
 *
 * The rows "after the copy" change the fact between the confirm's permission read and its unit, inside the test's own
 * store: they are red without the second check. The rows "held open" are red without the job's lock, or the owner's.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER } from '../../support/phase2/seed.ts';
import { moveJob } from '../../support/phase3/part-2.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import {
  expense, file, get, intakeGate, issue, jobIn, newHand, post, refusal, sent, still, storedObjects, tokenFor,
  type Body, type IntakeGate,
} from '../../support/phase4/intake.ts';
import type { FileStorage } from '../../support/phase4/seams.ts';

let h: Harness;
let app: IntakeGate;
let s: Scene;
const tokens = { w1: '', w2: '', pm2: '', bCeo: '' };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
  const other = await seedScene(h);
  app = await intakeGate(h);
  tokens.w1 = await tokenFor(h, s.worker1);
  tokens.w2 = await tokenFor(h, s.worker2);
  tokens.pm2 = await tokenFor(h, s.pm2);
  tokens.bCeo = await tokenFor(h, other.ceo);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const HEADS = { 'image/jpeg': [0xff, 0xd8, 0xff, 0xe0], 'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'application/pdf': [...Buffer.from('%PDF-1.7')] };
type Type = keyof typeof HEADS;
/** Bytes of this type and size, different for every `mark`. */
const bytes = (type: Type, size: number, mark = 1) => Buffer.concat([Buffer.from(HEADS[type]), Buffer.alloc(size, mark)]).subarray(0, size);

const upload = (token: string, fileId: string, gate = app) => post(gate.gate, token, `/me/files/${fileId}/upload`);
const confirm = (token: string, fileId: string, gate = app) => post(gate.gate, token, `/me/files/${fileId}/confirm`);
const download = (token: string, fileId: string) => get(app.gate, token, `/me/files/${fileId}`);
const put = (url: string, body: Buffer) => request(app.gate.app).put(url).set('Content-Type', 'application/octet-stream').send(body);
const fetched = (url: string) =>
  request(app.gate.app).get(url).buffer(true).parse((res, done) => {
    const parts: Buffer[] = [];
    res.on('data', (part: Buffer) => parts.push(part));
    res.on('end', () => done(null, Buffer.concat(parts)));
  });

const incoming = (fileId: string) => `${s.companyId}/incoming/${fileId}`;
const kept = () => storedObjects(app.root).filter((key) => key.startsWith(`${s.companyId}/files/`));
const hasIncoming = (fileId: string) => storedObjects(app.root).includes(incoming(fileId));
const row = async (fileId: string) =>
  (await h.ownerQuery<{ storage_key: string | null; uploaded: boolean }>(
    'SELECT storage_key, uploaded_at IS NOT NULL AS uploaded FROM review.files WHERE company_id = $1 AND file_id = $2', [s.companyId, fileId],
  )).rows[0]!;

interface Declared {
  readonly fileId: string;
  readonly contentType: Type;
  readonly byteSize: number;
}
const declare = (contentType: Type = 'image/jpeg', byteSize = 1000) => file(byteSize, contentType) as Declared;

/** An item of `token` naming the file: an issue's photo, or an expense's receipt. Answers the item's body. */
async function declared(f: Declared, as: 'photo' | 'receipt' = 'photo', jobId = s.j1, token = tokens.w1): Promise<Body> {
  const body = as === 'photo' ? issue(jobId, { photos: [f] }) : expense(jobId, { receipt: f });
  sent(await post(app.gate, token, as === 'photo' ? '/me/issues' : '/me/expenses', body));
  return body;
}
async function uploaded(f: Declared, content = bytes(f.contentType, f.byteSize), token = tokens.w1): Promise<string> {
  const to = sent(await upload(token, f.fileId), 200);
  expect([to.arrived, to.method]).toEqual([false, 'PUT']);
  expect((await put(to.url, content).set(to.headers ?? {})).status).toBe(204);
  return to.url;
}
/** 6.3's `FileRef` of an arrived file. */
const fileRef = (f: Declared, purpose: 'issue_photo' | 'receipt') => ({
  fileId: f.fileId, purpose, position: 1, contentType: f.contentType, byteSize: f.byteSize, arrived: true,
});
async function arrived(f: Declared, purpose: 'issue_photo' | 'receipt', token = tokens.w1): Promise<void> {
  await uploaded(f, bytes(f.contentType, f.byteSize), token);
  expect(sent(await confirm(token, f.fileId), 200)).toMatchObject(fileRef(f, purpose));
}

describe('G4-30, 124 who reaches a file, and how it comes down', () => {
  it('G4-30: another worker, the other PM and company B\'s CEO are 404 on upload, confirm and download', async () => {
    const f = declare();
    await declared(f);
    await uploaded(f);
    const before = storedObjects(app.root);
    await still(h, s.companyId, async () => {
      for (const token of [tokens.w2, tokens.pm2, tokens.bCeo]) {
        refusal(await upload(token, f.fileId), 'NOT_FOUND');
        refusal(await confirm(token, f.fileId), 'NOT_FOUND');
      }
    });
    expect(storedObjects(app.root)).toEqual(before);
    sent(await confirm(tokens.w1, f.fileId), 200);
    for (const token of [tokens.w2, tokens.pm2, tokens.bCeo]) refusal(await download(token, f.fileId), 'NOT_FOUND');
    expect(sent(await download(tokens.w1, f.fileId), 200).url).toContain('/files-local/');
    expect(sent(await upload(tokens.w1, f.fileId), 200)).toEqual({ arrived: true });
  });

  it.each([['receipt', 'application/pdf'], ['photo', 'image/png']] as const)('G4-124: an arrived %s comes down as an attachment, typed, not sniffed, not cached', async (as, type) => {
    const f = declare(type, 2000);
    await declared(f, as);
    await arrived(f, as === 'photo' ? 'issue_photo' : 'receipt');
    const link = sent(await download(tokens.w1, f.fileId), 200);
    expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan(13 * 60_000);
    expect(Date.parse(link.expiresAt) - Date.now()).toBeLessThan(16 * 60_000);
    const got = await fetched(link.url);
    expect([got.status, got.headers['content-type'], got.headers['x-content-type-options'], got.headers['cache-control']]).toEqual([
      200, type, 'nosniff', 'no-store',
    ]);
    expect(got.headers['content-disposition']).toMatch(/^attachment/);
    expect((got.body as Buffer).equals(bytes(type, 2000))).toBe(true);
  });
});

describe('G4-31, 98 what a confirm accepts', () => {
  it('G4-31: nothing uploaded is UPLOAD_MISSING', async () => {
    const f = declare();
    await declared(f);
    await still(h, s.companyId, async () => refusal(await confirm(tokens.w1, f.fileId), 'UPLOAD_MISSING'));
  });

  it('G4-31: another size, and PNG bytes declared JPEG, are UPLOAD_MISMATCH, and neither object is left', async () => {
    for (const wrong of ['size', 'type'] as const) {
      const f = declare();
      await declared(f);
      if (wrong === 'size') {
        // Signed by the test for the same incoming key: the module never signs a size other than the declared one.
        const to = await app.storage.signUpload(incoming(f.fileId), 'image/jpeg', 999);
        expect((await put(to.url, bytes('image/jpeg', 999))).status).toBe(204);
      } else {
        await uploaded(f, bytes('image/png', f.byteSize));
      }
      const before = kept();
      await still(h, s.companyId, async () => refusal(await confirm(tokens.w1, f.fileId), 'UPLOAD_MISMATCH', wrong));
      expect([hasIncoming(f.fileId), kept()]).toEqual([false, before]);
    }
  });

  it('G4-31: after a good confirm a still-valid upload URL changes neither the bytes nor the key', async () => {
    const f = declare();
    await declared(f);
    const url = await uploaded(f);
    const answered = sent(await confirm(tokens.w1, f.fileId), 200);
    expect(answered).toMatchObject(fileRef(f, 'issue_photo'));
    const stored = await row(f.fileId);
    expect(stored.uploaded).toBe(true);
    expect(stored.storage_key).toMatch(new RegExp(`^${s.companyId}/files/[0-9a-f-]{36}$`));
    expect(hasIncoming(f.fileId)).toBe(false);
    expect((await put(url, bytes('image/jpeg', f.byteSize, 9))).status).toBe(204);
    await still(h, s.companyId, async () => expect(sent(await confirm(tokens.w1, f.fileId), 200)).toEqual(answered));
    expect(await row(f.fileId)).toEqual(stored);
    const got = await fetched(sent(await download(tokens.w1, f.fileId), 200).url);
    expect((got.body as Buffer).equals(bytes('image/jpeg', f.byteSize))).toBe(true);
  });

  it('G4-98: more bytes than declared are refused and nothing is stored', async () => {
    const f = declare();
    await declared(f);
    const to = sent(await upload(tokens.w1, f.fileId), 200);
    // Refused before the body is read, so the connection can be reset before the answer arrives; 204 never.
    const answer = await put(to.url, bytes('image/jpeg', f.byteSize + 1)).then((r) => r.status, (e: { code?: string }) => e.code);
    expect([413, 'ECONNRESET', 'EPIPE']).toContain(answer);
    expect(hasIncoming(f.fileId)).toBe(false);
    refusal(await confirm(tokens.w1, f.fileId), 'UPLOAD_MISSING');
  });

  it('G4-31: a confirm that fails with a server error keeps the incoming object, and the next one succeeds', async () => {
    const f = declare();
    await declared(f);
    await uploaded(f);
    let failures = 1;
    const failing: FileStorage = {
      ...app.storage,
      inspect: async (key: string) => {
        if (failures-- > 0) throw new Error('gate: the store fails once');
        return app.storage.inspect(key);
      },
    };
    const broken = await intakeGate(h, { store: { root: app.root, storage: failing } });
    expect((await confirm(tokens.w1, f.fileId, broken)).status).toBeGreaterThanOrEqual(500);
    expect([hasIncoming(f.fileId), (await row(f.fileId)).uploaded]).toEqual([true, false]);
    sent(await confirm(tokens.w1, f.fileId, broken), 200);
  });
});

describe('G4-32 two confirms at once', () => {
  it('G4-32: both answer, one object is stored and the row names it', async () => {
    const f = declare();
    await declared(f);
    await uploaded(f);
    let inCopy = 0;
    const together: FileStorage = {
      ...app.storage,
      copy: async (from: string, to: string) => {
        const copied = await app.storage.copy(from, to);
        inCopy += 1;
        // Neither goes on to commit, and so to delete the incoming object, before the other has its copy too. Not for
        // ever: a product that copies under the file's lock never brings two here.
        for (let i = 0; i < 40 && inCopy < 2; i += 1) await new Promise((done) => setTimeout(done, 50));
        return copied;
      },
    };
    const both = await intakeGate(h, { store: { root: app.root, storage: together } });
    const before = kept();
    const got = await Promise.all([1, 2].map(() => start(confirm(tokens.w1, f.fileId, both))));
    expect(got.map((r) => r.status)).toEqual([200, 200]);
    // Both made a copy, so one of the two had to be deleted.
    expect(inCopy).toBe(2);
    const added = kept().filter((key) => !before.includes(key));
    expect(added).toEqual([(await row(f.fileId)).storage_key]);
    expect(hasIncoming(f.fileId)).toBe(false);
  });
});

describe('G4-33, 34, 128 the state is read again', () => {
  const refusedBoth = async (f: Declared, code: 'UPLOAD_CLOSED' | 'JOB_NOT_OPEN') => {
    const before = kept();
    await still(h, s.companyId, async () => {
      refusal(await upload(tokens.w1, f.fileId), code, 'upload');
      refusal(await confirm(tokens.w1, f.fileId), code, 'confirm');
    });
    expect([kept(), hasIncoming(f.fileId)]).toEqual([before, false]);
  };

  const DEACTIVATED = `UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`;
  const OTHER_ROLE = `UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1`;

  it.each([
    ['upload', 'deactivated', DEACTIVATED], ['upload', 'given another role', OTHER_ROLE],
    ['confirm', 'deactivated', DEACTIVATED], ['confirm', 'given another role', OTHER_ROLE],
  ] as const)('G4-33: on %s, a sender %s while the request waits for their row is 403; the incoming object stays', async (route, _how, change) => {
    const hand = await newHand(h, s);
    const f = declare();
    await declared(f, 'photo', s.j1, hand.token);
    await uploaded(f, bytes('image/jpeg', f.byteSize), hand.token);
    const before = kept();
    await still(h, s.companyId, async () => {
      const held = await holdThenCommit(h, LOCK_GUARD_AND_USER, [hand.user.userId]);
      let answer: Promise<Response>;
      try {
        answer = start((route === 'upload' ? upload : confirm)(hand.token, f.fileId));
        await waitForLockWaiters(h, 1);
        await held.commit([change, [hand.user.userId]]);
      } finally {
        await held.release();
      }
      expect((await answer).status).toBe(403);
    });
    expect(await row(f.fileId)).toEqual({ storage_key: null, uploaded: false });
    expect([kept(), hasIncoming(f.fileId)]).toEqual([before, true]);
  });

  it('G4-34: a resolved issue takes its photo at 6 days and not at 8; a closed one not at all', async () => {
    for (const [days, closed, open] of [[6, false, true], [8, false, false], [1, true, false]] as const) {
      const f = declare();
      const body = await declared(f);
      await uploaded(f);
      const stamp = (set: string) => h.ownerQuery(`UPDATE review.issue_logs SET ${set} WHERE company_id = $1 AND issue_id = $2`, [s.companyId, body.issueId]);
      const at = `now() - interval '${days} days'`;
      await stamp(`status = 'acknowledged', acknowledged_at = ${at}, acknowledged_by = '${s.ceo.userId}'`);
      await stamp(`status = 'resolved', resolved_at = ${at}, resolved_by = '${s.ceo.userId}'`);
      if (closed) await stamp(`status = 'closed', closed_at = now(), closed_by = '${s.ceo.userId}'`);
      if (open) sent(await confirm(tokens.w1, f.fileId), 200);
      else await refusedBoth(f, 'UPLOAD_CLOSED');
    }
  });

  it('G4-34: a decided submission takes no upload', async () => {
    const f = declare();
    const body = await declared(f, 'receipt');
    await uploaded(f);
    await h.ownerQuery('UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1', [body.submissionId, s.ceo.userId]);
    await h.ownerQuery(`UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1`, [body.submissionId, s.ceo.userId]);
    await refusedBoth(f, 'UPLOAD_CLOSED');
  });

  it.each(['closed', 'cancelled'] as const)('G4-128: on a %s job a late cost\'s receipt is stored; a file sent before it finished is JOB_NOT_OPEN', async (status) => {
    const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const early = declare();
    await declared(early, 'receipt', jobId);
    await uploaded(early);
    for (const next of status === 'closed' ? (['pending_closure', 'closed'] as const) : (['cancelled'] as const)) {
      await moveJob(h, s.companyId, jobId, next, s.ceo.userId);
    }
    await refusedBoth(early, 'JOB_NOT_OPEN');
    const late = declare();
    await declared(late, 'receipt', jobId);
    await arrived(late, 'receipt');
    expect((await row(late.fileId)).uploaded).toBe(true);
  });
});

describe('G4-33, 34, 128 the fact changes after the copy', () => {
  /** Run once, when the confirm reads its copy: after its permission read, before its unit (4.13). */
  let meanwhile: ((key: string) => Promise<unknown>) | undefined;
  let late: IntakeGate;
  beforeAll(async () => {
    const storage: FileStorage = {
      ...app.storage,
      inspect: async (key: string) => {
        const change = meanwhile;
        meanwhile = undefined;
        await change?.(key);
        return app.storage.inspect(key);
      },
    };
    late = await intakeGate(h, { store: { root: app.root, storage } });
  });

  /**
   * Confirms while `change` happens. The copy is gone and the row has not arrived. After a final refusal the incoming
   * object is deleted too; after a 403 it stays (4.13).
   */
  async function refusedAfter(f: Declared, change: () => Promise<unknown>, code: 'UPLOAD_CLOSED' | 'JOB_NOT_OPEN' | 403, token = tokens.w1): Promise<void> {
    const before = kept();
    let read = '';
    meanwhile = async (key) => {
      read = key;
      await change();
    };
    const answer = await confirm(token, f.fileId, late);
    // The change did happen, and at the copy, not at the incoming object.
    expect(read).toContain(`${s.companyId}/files/`);
    if (code === 403) expect(answer.status).toBe(403);
    else refusal(answer, code);
    expect(await row(f.fileId)).toEqual({ storage_key: null, uploaded: false });
    expect([kept(), hasIncoming(f.fileId)]).toEqual([before, code === 403]);
  }
  const issueStamp = (issueId: unknown, set: string) =>
    h.ownerQuery(`UPDATE review.issue_logs SET ${set} WHERE company_id = $1 AND issue_id = $2`, [s.companyId, issueId]);
  const approve = async (submissionId: unknown) => {
    await h.ownerQuery('UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1', [submissionId, s.ceo.userId]);
    await h.ownerQuery(`UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1`, [submissionId, s.ceo.userId]);
  };

  it.each(['closed', 'cancelled'] as const)('G4-128: a job %s after the copy is JOB_NOT_OPEN', async (status) => {
    const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const f = declare();
    await declared(f, 'receipt', jobId);
    await uploaded(f);
    await refusedAfter(
      f,
      async () => {
        for (const next of status === 'closed' ? (['pending_closure', 'closed'] as const) : (['cancelled'] as const)) {
          await moveJob(h, s.companyId, jobId, next, s.ceo.userId);
        }
      },
      'JOB_NOT_OPEN',
    );
  });

  it.each(['closed', 'resolved 8 days ago'] as const)('G4-34: a problem %s after the copy is UPLOAD_CLOSED', async (to) => {
    const f = declare();
    const body = await declared(f);
    await uploaded(f);
    await refusedAfter(
      f,
      async () => {
        const at = `now() - interval '8 days'`;
        await issueStamp(body.issueId, `status = 'acknowledged', acknowledged_at = ${at}, acknowledged_by = '${s.ceo.userId}'`);
        await issueStamp(body.issueId, `status = 'resolved', resolved_at = ${at}, resolved_by = '${s.ceo.userId}'`);
        if (to === 'closed') await issueStamp(body.issueId, `status = 'closed', closed_at = now(), closed_by = '${s.ceo.userId}'`);
      },
      'UPLOAD_CLOSED',
    );
  });

  it('G4-33: an account deactivated after the copy is 403, and the incoming object stays', async () => {
    const hand = await newHand(h, s);
    const f = declare();
    await declared(f, 'photo', s.j1, hand.token);
    await uploaded(f, bytes('image/jpeg', f.byteSize), hand.token);
    await refusedAfter(
      f,
      () => h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [hand.user.userId]),
      403,
      hand.token,
    );
  });

  it('G4-34: an item decided after the copy is UPLOAD_CLOSED', async () => {
    const f = declare();
    const body = await declared(f, 'receipt');
    await uploaded(f);
    await refusedAfter(f, () => approve(body.submissionId), 'UPLOAD_CLOSED');
  });

  /** A confirm sent while another transaction holds `lock`; `change` commits once the confirm is seen waiting. */
  async function behind(f: Declared, lock: [string, unknown[]], change: Array<[string, unknown[]]>, code: 'UPLOAD_CLOSED' | 'JOB_NOT_OPEN') {
    const before = kept();
    const held = await holdThenCommit(h, lock[0], lock[1]);
    let answer: Promise<Response>;
    try {
      answer = start(confirm(tokens.w1, f.fileId));
      await waitForLockWaiters(h, 1);
      await held.commit(...change);
    } finally {
      await held.release();
    }
    refusal(await answer, code);
    expect(await row(f.fileId)).toEqual({ storage_key: null, uploaded: false });
    expect([kept(), hasIncoming(f.fileId)]).toEqual([before, false]);
  }

  it('G4-128: a confirm behind a closure not yet committed waits for the job, then is JOB_NOT_OPEN', async () => {
    const { jobId } = await jobIn(h, s, 'pending_closure', [s.worker1.userId]);
    const f = declare();
    await declared(f, 'receipt', jobId);
    await uploaded(f);
    await behind(
      f,
      ['SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE', [jobId]],
      [[`UPDATE operational.jobs SET status = 'closed', closed_at = now(), closed_by = $2, updated_at = now() WHERE job_id = $1`, [jobId, s.ceo.userId]]],
      'JOB_NOT_OPEN',
    );
  });

  it('G4-34: a confirm behind a decision not yet committed waits for the submission, then is UPLOAD_CLOSED', async () => {
    const f = declare();
    const body = await declared(f, 'receipt');
    await uploaded(f);
    const id = body.submissionId;
    await behind(
      f,
      ['SELECT 1 FROM review.submissions WHERE submission_id = $1 FOR NO KEY UPDATE', [id]],
      [
        ['UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1', [id, s.ceo.userId]],
        [`UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1`, [id, s.ceo.userId]],
      ],
      'UPLOAD_CLOSED',
    );
  });
});
