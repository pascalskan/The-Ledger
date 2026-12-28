/**
 * G4-39 to 41, 45 to 47, 51, 61, 62, 74, 87, 123, and G4-122's review routes: who may open, reject and withdraw, and
 * what each writes. Spec: docs/backend/phases/PHASE-4-review-centre.md 4.2, 4.3, 4.7, 5.2, 6.4, 7, 8 and 9.5. Job M3a.
 * The approval halves of these rows are in `g4-35-approval.test.ts` (job M3c).
 *
 * Red under: scope read after rules 3 and 4, or before the job lock (39); rule 3 or 4 missing (40, 41, 123); a rule
 * asked before "already in that state" (41); open or withdraw not taking the row's lock (45); the reason unchecked (46);
 * a decided row changed or re-decided (47); content to a possible decider of an unopened row (51); a body field taken
 * (62); the state not read under the lock at confirm (74); no audit or event, or one too many (61).
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import { expense, file, get, issue, post, refusal, report, sent, storedObjects, tokenFor, type Body } from '../../support/phase4/intake.ts';
import {
  headerRow, open, ownDate, ownerDecide, reject, reviewBench, sentExpense, sentReport, timesheet, unmoved, view, withdraw, type Bench,
} from '../../support/phase4/review.ts';
import type { FileStorage } from '../../support/phase4/seams.ts';
import { asOwner } from '../../support/phase1/db-outcome.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;
let app: Bench;
let s: Scene;
let other: Scene;
const t = { c1: '', c2: '', p1: '', p2: '', w1: '', w2: '', bCeo: '', bPm: '' };
let c2Id = '';

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
  other = await seedScene(h);
  const c2 = await seedUser(h, { companyId: s.companyId, role: 'ceo' });
  c2Id = c2.userId;
  app = await reviewBench(h);
  for (const [key, user] of [['c1', s.ceo], ['c2', c2], ['p1', s.pm1], ['p2', s.pm2], ['w1', s.worker1], ['w2', s.worker2], ['bCeo', other.ceo], ['bPm', other.pm1]] as const) {
    t[key] = await tokenFor(h, user);
  }
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const cheap = (token = t.w1, more: Body = {}) => sentExpense(app, token, s.j1, more);
/** Billable, so only a CEO may decide it. */
const costly = (more: Body = {}) => cheap(t.w1, { billableToClient: true, ...more });
const REASON = 'Gate rejection reason';
const typesOf = async (id: string) => (await auditEntries(h, s.companyId, { sourceObjectId: id })).map((e) => e.entry_type).sort();
const eventsOf = async (id: string) => (await recordedEvents(h, s.companyId, { sourceObjectId: id })).map((e) => [e.event_type, e.payload]);

describe('G4-39, 41, 123 who may see, open and reject', () => {
  it('G4-39: the other job\'s PM is 404 on reading, opening and rejecting, a CEO-only item included; its own PM then succeeds', async () => {
    const plain = await cheap();
    const dear = await costly();
    await unmoved(h, app, s.companyId, async () => {
      for (const id of [plain, dear]) {
        refusal(await view(app, t.p2, 'expenses', id), 'NOT_FOUND');
        refusal(await open(app, t.p2, 'expenses', id), 'NOT_FOUND');
        refusal(await reject(app, t.p2, 'expenses', id), 'NOT_FOUND');
      }
      expect(JSON.stringify(sent(await get(app.gate, t.p2, '/submissions'), 200))).not.toContain(plain);
    });
    sent(await open(app, t.p1, 'expenses', plain), 200);
    sent(await reject(app, t.p1, 'expenses', plain), 200);
  });

  it('G4-41, 123: a PM opening or rejecting a CEO-only expense is CEO_REQUIRED; its sender may still withdraw it', async () => {
    const dear = await costly();
    await unmoved(h, app, s.companyId, async () => {
      refusal(await open(app, t.p1, 'expenses', dear), 'CEO_REQUIRED');
      refusal(await reject(app, t.p1, 'expenses', dear), 'CEO_REQUIRED');
    });
    expect((await headerRow(h, dear)).opened_at).toBeNull();
    expect(sent(await withdraw(app, t.w1, dear), 200).status).toBe('withdrawn');
  });

  it('G4-41: a barred PM who repeats a rejection a CEO made is answered with the row, and nothing is written', async () => {
    const dear = await costly();
    sent(await reject(app, t.c1, 'expenses', dear), 200);
    await unmoved(h, app, s.companyId, async () => {
      expect(sent(await reject(app, t.p1, 'expenses', dear, 'Gate another reason'), 200).rejectionReason).toBe(REASON);
    });
  });

  it('G4-122: company B\'s CEO and PM are 404 on every review route with company A\'s ids', async () => {
    const id = await cheap();
    await unmoved(h, app, s.companyId, async () => {
      for (const token of [t.bCeo, t.bPm]) {
        refusal(await view(app, token, 'expenses', id), 'NOT_FOUND');
        refusal(await open(app, token, 'expenses', id), 'NOT_FOUND');
        refusal(await reject(app, token, 'expenses', id), 'NOT_FOUND');
      }
      refusal(await withdraw(app, t.w2, id), 'NOT_FOUND');
    });
  });

  it('G4-39: a type in the path that is not the row\'s type is 404', async () => {
    const id = await cheap();
    await unmoved(h, app, s.companyId, async () => {
      for (const kind of ['timesheets', 'reports'] as const) {
        refusal(await view(app, t.c1, kind, id), 'NOT_FOUND');
        refusal(await open(app, t.c1, kind, id), 'NOT_FOUND');
        refusal(await reject(app, t.c1, kind, id), 'NOT_FOUND');
      }
    });
  });
});

describe('G4-40 nobody decides their own', () => {
  it('G4-40: a worker made CEO, then PM of the job, opens and rejects their own item: OWN_SUBMISSION; another decides it; the owner cannot write it', async () => {
    const own = await seedScene(h);
    const w1 = await tokenFor(h, own.worker1);
    const id = await sentExpense(app, w1, own.j1);
    for (const role of ['ceo', 'pm'] as const) {
      await h.ownerQuery('UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [own.worker1.userId, role]);
      if (role === 'pm') await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [own.j1, own.worker1.userId]);
      const token = await tokenFor(h, { ...own.worker1, role });
      await unmoved(h, app, own.companyId, async () => {
        refusal(await open(app, token, 'expenses', id), 'OWN_SUBMISSION', role);
        refusal(await reject(app, token, 'expenses', id), 'OWN_SUBMISSION', role);
      });
    }
    await h.ownerQuery('UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1', [id, own.ceo.userId]);
    expect(await asOwner(h, `UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = submitter_id WHERE submission_id = '${id}'`)).toMatchObject({
      ok: false, code: '23514', constraint: 'submissions_self_decision_check',
    });
    sent(await reject(app, await tokenFor(h, own.ceo), 'expenses', id), 200);
  });
});

describe('G4-45 two acts on one row', () => {
  it('G4-45: opened first, a withdrawal is REVIEW_STARTED; withdrawn first, open answers the row and writes nothing', async () => {
    const opened = await cheap();
    sent(await open(app, t.p1, 'expenses', opened), 200);
    await unmoved(h, app, s.companyId, async () => refusal(await withdraw(app, t.w1, opened), 'REVIEW_STARTED'));
    const gone = await cheap();
    sent(await withdraw(app, t.w1, gone), 200);
    await unmoved(h, app, s.companyId, async () => {
      expect(sent(await open(app, t.p1, 'expenses', gone), 200).status).toBe('withdrawn');
      refusal(await reject(app, t.p1, 'expenses', gone), 'ALREADY_DECIDED');
    });
    expect((await headerRow(h, gone)).opened_at).toBeNull();
    const rejected = await cheap();
    sent(await reject(app, t.p1, 'expenses', rejected), 200);
    await unmoved(h, app, s.companyId, async () => refusal(await withdraw(app, t.w1, rejected), 'ALREADY_DECIDED'));
  });

  it.each(['open', 'reject'] as const)('G4-45: withdraw and %s at once, both waiting for the row: one of them wins', async (act) => {
    for (const first of ['withdraw', act] as const) {
      const id = await cheap();
      const held = await holdThenCommit(h, 'SELECT 1 FROM review.submissions WHERE submission_id = $1 FOR NO KEY UPDATE', [id]);
      const run = (which: string) => start(which === 'withdraw' ? withdraw(app, t.w1, id) : which === 'open' ? open(app, t.p1, 'expenses', id) : reject(app, t.p1, 'expenses', id));
      let answers;
      try {
        const one = run(first);
        await waitForLockWaiters(h, 1);
        const two = run(first === 'withdraw' ? act : 'withdraw');
        await waitForLockWaiters(h, 2);
        await held.commit();
        answers = await Promise.all([one, two]);
      } finally {
        await held.release();
      }
      const row = await headerRow(h, id);
      const loser = first === 'withdraw' ? (act === 'open' ? 200 : 409) : 409;
      expect([first, answers[0]!.status, answers[1]!.status]).toEqual([first, 200, loser]);
      expect([row.status, row.opened_at === null]).toEqual(
        first === 'withdraw' ? ['withdrawn', true] : first === 'open' ? ['pending_review', false] : ['rejected', true],
      );
    }
  });
});

describe('G4-46, 62 bodies', () => {
  it('G4-46: no reason, nine characters and spaces are 400; the table refuses nine characters by name', async () => {
    const id = await cheap();
    await unmoved(h, app, s.companyId, async () => {
      for (const body of [{}, { reason: 'ninechars' }, { reason: '              ' }, { reason: '  ninechars   ' }]) {
        refusal(await post(app.gate, t.p1, `/expenses/${id}/reject`, body), 'VALIDATION_ERROR', JSON.stringify(body));
      }
    });
    expect(await asOwner(h, `INSERT INTO review.rejections (company_id, submission_id, reason) VALUES ('${s.companyId}', '${id}', 'ninechars')`)).toMatchObject({
      ok: false, code: '23514', constraint: 'rejections_reason_check',
    });
  });

  it.each(['status', 'decidedBy', 'approvedBy', 'requiresCeo', 'rate'])('G4-62: `%s` in the body of any command is 400', async (field) => {
    const id = await cheap();
    const extra = { [field]: field === 'requiresCeo' ? false : 'approved' };
    await unmoved(h, app, s.companyId, async () => {
      refusal(await post(app.gate, t.p1, `/expenses/${id}/open`, extra), 'VALIDATION_ERROR', 'open');
      refusal(await post(app.gate, t.p1, `/expenses/${id}/reject`, { reason: REASON, ...extra }), 'VALIDATION_ERROR', 'reject');
      refusal(await post(app.gate, t.w1, `/me/submissions/${id}/withdraw`, extra), 'VALIDATION_ERROR', 'withdraw');
      refusal(await post(app.gate, t.w1, '/me/expenses', expense(s.j1, { dateIncurred: ownDate(), ...extra })), 'VALIDATION_ERROR', 'expense');
      refusal(await post(app.gate, t.w1, '/me/issues', issue(s.j1, extra)), 'VALIDATION_ERROR', 'issue');
    });
  });
});

describe('G4-47, 61 what a decision writes, and that it is final', () => {
  it('G4-61: a rejection writes the row, its reason, two audit entries and one event, and nothing else', async () => {
    const id = await cheap();
    const before = await typesOf(id);
    const data = sent(await reject(app, t.p1, 'expenses', id), 200);
    expect([data.status, data.rejectionReason, data.openRequired]).toEqual(['rejected', REASON, false]);
    const row = await headerRow(h, id);
    expect([row.status, row.decided_by, row.decided_at !== null, row.opened_at, row.withdrawn_at]).toEqual(['rejected', s.pm1.userId, true, null, null]);
    expect((await h.ownerQuery('SELECT reason FROM review.rejections WHERE submission_id = $1', [id])).rows).toEqual([{ reason: REASON }]);
    expect((await typesOf(id)).filter((x) => !before.includes(x))).toEqual(['expense_rejected', 'submission_rejected']);
    const entries = (await auditEntries(h, s.companyId, { sourceObjectId: id })).filter((e) => e.entry_type.endsWith('rejected'));
    for (const entry of entries) expect(JSON.stringify(entry)).toContain(REASON);
    expect((await eventsOf(id)).slice(1)).toEqual([['ExpenseRejected', { submissionId: id, jobId: s.j1, submitterId: s.worker1.userId, requiresCeo: false, rejectedBy: s.pm1.userId }]]);
  });

  it('G4-61: a withdrawal writes the status, one audit entry and one event; an open writes neither', async () => {
    const id = await cheap();
    const before = await typesOf(id);
    sent(await withdraw(app, t.w1, id), 200);
    const row = await headerRow(h, id);
    expect([row.status, row.withdrawn_at !== null, row.decided_by]).toEqual(['withdrawn', true, null]);
    expect((await typesOf(id)).filter((x) => !before.includes(x))).toEqual(['submission_withdrawn']);
    expect((await eventsOf(id)).slice(1)).toEqual([['ExpenseWithdrawn', { submissionId: id, jobId: s.j1, submitterId: s.worker1.userId }]]);
    const seen = await cheap();
    const counts = async () => [(await typesOf(seen)).length, (await eventsOf(seen)).length];
    const was = await counts();
    sent(await open(app, t.p1, 'expenses', seen), 200);
    expect(await counts()).toEqual(was);
    const openedRow = await headerRow(h, seen);
    expect([openedRow.opened_by, openedRow.opened_at !== null, openedRow.status]).toEqual([s.pm1.userId, true, 'pending_review']);
    await unmoved(h, app, s.companyId, async () => sent(await open(app, t.c1, 'expenses', seen), 200));
  });

  it('G4-47, 23: a rejected, approved or withdrawn row is changed by no command; a resend of a withdrawn one is 200', async () => {
    const rejected = await cheap();
    sent(await reject(app, t.p1, 'expenses', rejected), 200);
    const approved = await cheap();
    await ownerDecide(h, s.companyId, approved, 'approved', s.ceo.userId);
    const body = expense(s.j1, { dateIncurred: ownDate() });
    sent(await post(app.gate, t.w1, '/me/expenses', body));
    const withdrawn = body.submissionId as string;
    sent(await withdraw(app, t.w1, withdrawn), 200);
    await unmoved(h, app, s.companyId, async () => {
      for (const [id, status] of [[rejected, 'rejected'], [approved, 'approved'], [withdrawn, 'withdrawn']] as const) {
        expect(sent(await open(app, t.c1, 'expenses', id), 200).status).toBe(status);
        if (status === 'rejected') expect(sent(await reject(app, t.c1, 'expenses', id), 200).status).toBe(status);
        else refusal(await reject(app, t.c1, 'expenses', id), 'ALREADY_DECIDED', status);
        if (status === 'withdrawn') expect(sent(await withdraw(app, t.w1, id), 200).status).toBe(status);
        else refusal(await withdraw(app, t.w1, id), 'ALREADY_DECIDED', status);
      }
      expect(sent(await post(app.gate, t.w1, '/me/expenses', body), 200).status).toBe('withdrawn');
    });
  });
});

describe('G4-51 an unopened item', () => {
  it('G4-51: a possible decider gets the summary and openRequired; a PM barred from a CEO-only one and the submitter get the content', async () => {
    const plain = await cheap();
    const dear = await costly();
    await unmoved(h, app, s.companyId, async () => {
      for (const token of [t.p1, t.c1]) {
        const data = sent(await view(app, token, 'expenses', plain), 200);
        expect([data.openRequired, data.canDecide]).toEqual([true, true]);
        for (const key of ['amount', 'description', 'receipt', 'reviewToken', 'flags']) expect(Object.keys(data)).not.toContain(key);
      }
      const barred = sent(await view(app, t.p1, 'expenses', dear), 200);
      expect([barred.openRequired, barred.canDecide, barred.amount]).toEqual([false, false, '12.50']);
      expect(sent(await get(app.gate, t.w1, `/me/submissions/${plain}`), 200).amount).toBe('12.50');
    });
  });

  it('G4-51, 30: its file is OPEN_REQUIRED to a possible decider until opened; then the CEO and the job\'s PM get it, another PM 404', async () => {
    const receipt = file(100, 'application/pdf');
    const id = await cheap(t.w1, { receipt });
    const to = sent(await post(app.gate, t.w1, `/me/files/${receipt.fileId}/upload`), 200);
    expect((await request(app.gate.app).put(to.url).set('Content-Type', 'application/octet-stream').send(Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(92)]))).status).toBe(204);
    sent(await post(app.gate, t.w1, `/me/files/${receipt.fileId}/confirm`), 200);
    const path = `/files/${receipt.fileId}`;
    await unmoved(h, app, s.companyId, async () => {
      for (const token of [t.p1, t.c1]) refusal(await get(app.gate, token, path), 'OPEN_REQUIRED');
      for (const token of [t.p2, t.bCeo]) refusal(await get(app.gate, token, path), 'NOT_FOUND');
      refusal(await get(app.gate, t.w1, path), 'FORBIDDEN');
    });
    sent(await open(app, t.p1, 'expenses', id), 200);
    for (const token of [t.p1, t.c1]) expect(sent(await get(app.gate, token, path), 200).url).toContain('/files-local/');
  });
});

describe('G4-74 an upload against a decision', () => {
  const declared = async () => {
    const f = file(100, 'image/jpeg');
    const id = await sentReport(app, t.w1, (await timesheet(h, s)).shift.shiftId, { photos: [f] });
    const to = sent(await post(app.gate, t.w1, `/me/files/${f.fileId}/upload`), 200);
    expect((await request(app.gate.app).put(to.url).set('Content-Type', 'application/octet-stream').send(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(97)]))).status).toBe(204);
    return { id, fileId: f.fileId };
  };
  const finals = () => storedObjects(app.root).filter((k) => k.startsWith(`${s.companyId}/files/`));

  it.each(['reject', 'withdraw'] as const)('G4-74: a confirm after a %s is UPLOAD_CLOSED and stores nothing', async (act) => {
    const { id, fileId } = await declared();
    sent(act === 'reject' ? await reject(app, t.p1, 'reports', id) : await withdraw(app, t.w1, id), 200);
    const before = finals();
    refusal(await post(app.gate, t.w1, `/me/files/${fileId}/confirm`), 'UPLOAD_CLOSED');
    expect(finals()).toEqual(before);
  });

  it('G4-74: decided between the copy and the lock: UPLOAD_CLOSED and the copy is deleted', async () => {
    const { id, fileId } = await declared();
    const between: FileStorage = {
      ...app.storage,
      copy: async (from: string, to: string) => {
        const copied = await app.storage.copy(from, to);
        sent(await reject(app, t.p1, 'reports', id), 200);
        return copied;
      },
    };
    const second = await reviewBench(h, { store: { root: app.root, storage: between } });
    const before = finals();
    refusal(await post(second.gate, t.w1, `/me/files/${fileId}/confirm`), 'UPLOAD_CLOSED');
    expect(finals()).toEqual(before);
    expect((await h.ownerQuery('SELECT uploaded_at FROM review.files WHERE file_id = $1', [fileId])).rows).toEqual([{ uploaded_at: null }]);
  });
});

describe('G4-87 an archived sender\'s items', () => {
  it('G4-87: a pending timesheet, report and expense of an archived worker are opened and rejected as anyone\'s', async () => {
    const own = await seedScene(h);
    const w1 = await tokenFor(h, own.worker1);
    const sheet = await timesheet(h, own);
    const items = [
      ['timesheets', sheet.id],
      ['reports', await sentReport(app, w1, sheet.shift.shiftId)],
      ['expenses', await sentExpense(app, w1, own.j1)],
    ] as const;
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [own.worker1.userId]);
    const pm = await tokenFor(h, own.pm1);
    for (const [kind, id] of items) {
      const data = sent(await open(app, pm, kind, id), 200);
      expect(data.submitter).toMatchObject({ userId: own.worker1.userId, archived: true });
      expect(sent(await reject(app, pm, kind, id), 200).status).toBe('rejected');
    }
  });
});
