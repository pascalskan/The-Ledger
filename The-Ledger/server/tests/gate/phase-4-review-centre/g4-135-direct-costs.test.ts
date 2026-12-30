/**
 * G4-135 to 139: who may add a direct cost, the CEO's own that is approved as it is added, the ones that wait, and how far
 * the own-item exception reaches (D-48). Spec: docs/backend/phases/PHASE-4-review-centre.md 4.3, 4.5a, 6.2 to 6.4, 7, 8 and
 * 9.6a. Job A1. The (L) case of G4-135 is in g4-18; the database half of the mark is G4-140 in g4-134.
 *
 * Red under: the job scope skipped on direct costs, or the route open to another role (135); the immediate approval opened,
 * unaudited, or the port given a worker (136); a CEO's own committed before the port answers, or stored with no provider
 * (137); a direct cost not marked `requires_ceo` (138); a PM, or anyone without the mark, deciding their own, or the
 * exception letting one reject (138, 139).
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { portalToken } from '../../support/keys.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { seedJob } from '../../support/phase3/part-2.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import { bulkIssues, file, get, jobIn, post, refusal, sent, still, tokenFor, type Body } from '../../support/phase4/intake.ts';
import {
  addDirect, approve, approveFresh, direct, headerRow, open, reject, reviewBench, sentDirect, sentExpense, unmoved, view, type Bench,
} from '../../support/phase4/review.ts';
import { seedUser, type SeededUser } from '../../support/users.ts';

/** Well formed and nobody's: for commands that must answer before the token is compared. */
const ANY = 'a'.repeat(64);
const REASON = 'GATE-DIRECT-REASON-7391';

let h: Harness;
let app: Bench;
/** The same database with no effects provider (9.1). */
let bare: Bench;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  app = await reviewBench(h);
  bare = await reviewBench(h, { effects: false, store: app });
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

interface Company {
  readonly s: Scene;
  readonly c2: SeededUser;
  readonly t: { readonly c: string; readonly c2: string; readonly p1: string; readonly p2: string; readonly w1: string };
}
/** A company of its own, with a second CEO. */
async function company(): Promise<Company> {
  const s = await seedScene(h);
  const c2 = await seedUser(h, { companyId: s.companyId, role: 'ceo' });
  const t = {
    c: await tokenFor(h, s.ceo), c2: await tokenFor(h, c2), p1: await tokenFor(h, s.pm1), p2: await tokenFor(h, s.pm2), w1: await tokenFor(h, s.worker1),
  };
  return { s, c2, t };
}

const makeRole = async (user: SeededUser, role: 'ceo' | 'pm' | 'worker') => {
  await h.ownerQuery('UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [user.userId, role]);
  return tokenFor(h, { ...user, role });
};
const passJob = (jobId: string, userId: string) => h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, userId]);
const expenseRow = async (id: string) =>
  (await h.ownerQuery<Record<string, any>>('SELECT * FROM review.expense_submissions WHERE submission_id = $1', [id])).rows[0]!;
const directRows = async (companyId: string) =>
  (await h.ownerQuery<{ id: string }>('SELECT submission_id AS id FROM review.submissions WHERE company_id = $1 AND is_direct ORDER BY 1', [companyId]))
    .rows.map((r) => r.id);
/** The module's entries of one submission: the fake writes one of its own to show a roll-back. */
const entries = async (companyId: string, id: string) =>
  (await auditEntries(h, companyId, { sourceObjectId: id })).filter((e) => e.entry_type !== 'gate_effect_made');
const events = async (companyId: string, id: string) =>
  (await recordedEvents(h, companyId, { sourceObjectId: id })).map((e) => [e.event_type, e.payload]);

describe('G4-135 who may add a direct cost, and with what', () => {
  let x: Company;
  beforeAll(async () => {
    x = await company();
  });

  it('G4-135: the CEO on either job and a PM on their own are 201; another\'s job, a worker, a client, a foreign or unknown job are refused', async () => {
    const { s, t } = x;
    const made: string[] = [];
    for (const [token, jobId] of [[t.c, s.j1], [t.c, s.j2], [t.p1, s.j1]] as const) made.push(await sentDirect(app, token, jobId));
    const other = await seedScene(h);
    const client = portalToken({ portalAccountId: randomUUID(), companyId: s.companyId, clientId: s.clientId });
    await unmoved(h, app, s.companyId, async () => {
      refusal(await addDirect(app, t.p1, direct(s.j2)), 'NOT_FOUND', 'P1 on J2');
      refusal(await addDirect(app, t.w1, direct(s.j1)), 'FORBIDDEN', 'a worker');
      // A client holds only a portal token, which the platform refuses before the module sees it (Phase 0).
      expect((await addDirect(app, client, direct(s.j1))).status).toBe(401);
      for (const token of [t.c, t.p1]) {
        refusal(await addDirect(app, token, direct(other.j1)), 'NOT_FOUND', 'another company');
        refusal(await addDirect(app, token, direct(randomUUID())), 'NOT_FOUND', 'unknown');
      }
    });
    expect(await directRows(s.companyId)).toEqual([...made].sort());
    expect(await directRows(other.companyId)).toEqual([]);
  });

  it('G4-135: a missing or long reason, a bad amount, each field the route does not take and a carried receipt are 400; a draft job is refused', async () => {
    const { s, t } = x;
    const before = await directRows(s.companyId);
    const draft = await seedJob(h, s.companyId, { clientId: s.clientId, siteId: s.siteId, createdBy: s.ceo.userId, assignedPmId: s.pm1.userId, status: 'draft' });
    const bad: Array<[string, Body]> = [
      ['no reason', { reason: undefined }], ['a blank reason', { reason: '   ' }], ['1,001 characters', { reason: 'r'.repeat(1001) }],
      ['amount nought', { amount: '0' }], ['amount below nought', { amount: '-1.00' }], ['a reference', { rejectedSubmissionRef: randomUUID() }],
      ['an issue', { sourceIssueId: randomUUID() }], ['offlineQueued', { offlineQueued: false }], ['a device', { deviceId: 'gate-device' }],
      ['a carried receipt', { receipt: { fileId: randomUUID(), copiedFromFileId: randomUUID() } }],
    ];
    await unmoved(h, app, s.companyId, async () => {
      for (const token of [t.c, t.p1]) {
        for (const [label, more] of bad) refusal(await addDirect(app, token, direct(s.j1, more)), 'VALIDATION_ERROR', label);
        refusal(await addDirect(app, token, direct(draft)), 'JOB_NOT_ACTIVE', 'draft');
      }
    });
    // The twins: 1,000 characters and the smallest amount are taken.
    const made = await sentDirect(app, t.p1, s.j1, { reason: 'r'.repeat(1000), amount: '0.01' });
    expect(await directRows(s.companyId)).toEqual([...before, made].sort());
  });

  it('G4-135: the worker\'s route cannot set the mark or the reason, and a manager never assigned is 404 on it', async () => {
    const { s, t } = x;
    const worker = (more: Body = {}): Body => ({
      submissionId: randomUUID(), jobId: s.j1, amount: '12.50', category: 'travel', dateIncurred: '2026-01-05', description: 'Gate expense',
      billableToClient: false, offlineQueued: false, ...more,
    });
    const before = await directRows(s.companyId);
    await unmoved(h, app, s.companyId, async () => {
      refusal(await post(app.gate, t.w1, '/me/expenses', worker({ reason: REASON })), 'VALIDATION_ERROR', 'reason');
      refusal(await post(app.gate, t.w1, '/me/expenses', worker({ isDirect: true })), 'VALIDATION_ERROR', 'isDirect');
      for (const token of [t.c, t.p1]) refusal(await post(app.gate, token, '/me/expenses', worker()), 'NOT_FOUND', 'never assigned');
    });
    const plain = worker();
    sent(await post(app.gate, t.w1, '/me/expenses', plain));
    expect((await headerRow(h, plain.submissionId as string)).is_direct).toBe(false);
    expect(await directRows(s.companyId)).toEqual(before);
  });
});

describe('G4-136 a CEO\'s own with no receipt is approved as it is added', () => {
  it('G4-136: £10, £30 and £30 billable, on an open and on a closed job', async () => {
    const { s, t } = await company();
    const closed = (await jobIn(h, s, 'closed', [])).jobId;
    for (const jobId of [s.j1, closed]) {
      for (const [amount, billableToClient] of [['10.00', false], ['30.00', false], ['30.00', true]] as const) {
        const label = `${jobId === closed ? 'closed' : 'open'} ${amount} ${billableToClient}`;
        const body = direct(jobId, { amount, billableToClient, reason: REASON });
        const id = body.submissionId as string;
        let answer: any;
        app.effects.plan.set(id, (given) => (answer = given));
        const data = sent(await addDirect(app, t.c, body), 201, label);
        expect([label, data.submissionId, data.status, data.openRequired, data.isDirect, data.directReason]).toEqual([label, id, 'approved', false, true, REASON]);

        const row = await headerRow(h, id);
        expect([label, row.status, row.opened_at, row.opened_by, row.decided_by, row.requires_ceo, row.arrived_late, row.is_direct, row.submitter_id, row.work_of]).toEqual([
          label, 'approved', null, null, s.ceo.userId, true, jobId === closed, true, s.ceo.userId, null,
        ]);
        const dear = amount === '30.00';
        const content = await expenseRow(id);
        expect([label, content.direct_reason, content.receipt_override_reason]).toEqual([label, REASON, dear ? REASON : null]);

        expect(app.effects.of(id)).toHaveLength(1);
        const { input, read } = app.effects.of(id)[0]!;
        expect(input).toMatchObject({
          submissionId: id, jobId, workerId: null, submittedBy: s.ceo.userId, approvedBy: s.ceo.userId, isDirect: true, directReason: REASON,
          arrivedLate: jobId === closed, amount, currency: 'GBP',
        });
        expect(read).toMatchObject({ workerId: null, isDirect: true, arrivedLate: jobId === closed });
        expect([label, answer.length]).toEqual([label, billableToClient ? 2 : 1]);

        const made = await entries(s.companyId, id);
        expect(made.map((e) => e.entry_type).sort()).toEqual([
          'expense_submitted', 'expense_direct_cost_added', 'expense_pending_review', 'submission_pending_review', 'expense_approved',
          ...(dear ? ['expense_receipt_override'] : []), ...(billableToClient ? ['expense_billable_approved'] : []),
        ].sort());
        expect(made.every((e) => e.actor_id === s.ceo.userId && e.job_id === jobId)).toBe(true);
        const approval = made.find((e) => e.entry_type === 'expense_approved')!;
        expect(approval.new_value).toMatchObject({ isDirect: true });
        expect(approval.destination_object_id).toBe(answer[0].recordId);
        for (const record of answer) expect(JSON.stringify(approval.metadata)).toContain(record.recordId);
        expect(JSON.stringify(made.find((e) => e.entry_type === 'expense_direct_cost_added')!.new_value)).toContain(REASON);
        if (dear) expect(JSON.stringify(made.find((e) => e.entry_type === 'expense_receipt_override')!.new_value)).toContain(REASON);

        const payload = { submissionId: id, jobId, submitterId: s.ceo.userId, requiresCeo: true, isDirect: true };
        const said = await events(s.companyId, id);
        expect(said).toHaveLength(2);
        expect(said).toEqual(expect.arrayContaining([['ExpenseSubmitted', payload], ['ExpenseApproved', { ...payload, approvedBy: s.ceo.userId }]]));
      }
    }
  });
});

describe('G4-137 entering and approving are one', () => {
  it('G4-137: with no provider a CEO\'s own is 503 and nothing is stored, at a limit too; a PM\'s is taken and waits', async () => {
    const { s, t, c2 } = await company();
    await bulkIssues(h, s, { jobId: s.j1, by: c2.userId, n: 80 });
    const first = direct(s.j1);
    await unmoved(h, bare, s.companyId, async () => {
      refusal(await addDirect(bare, t.c, first), 'APPROVAL_UNAVAILABLE');
      refusal(await addDirect(bare, t.c2, direct(s.j1)), 'APPROVAL_UNAVAILABLE', 'at a limit');
    });
    const id = await sentDirect(bare, t.p1, s.j1);
    expect((await headerRow(h, id)).status).toBe('pending_review');
    // The twin: with a provider the same CEO at the limit is told of the limit, and another CEO's is approved.
    refusal(await addDirect(app, t.c2, direct(s.j1)), 'SUBMISSION_LIMIT_REACHED');
    // The id refused for want of a provider was not used up.
    expect(sent(await addDirect(app, t.c, first)).status).toBe('approved');
  });

  it.each([
    ['throws after writing', () => {
      throw new Error('gate: the port failed');
    }],
    ['answers short', () => []],
  ] as const)('G4-137: a port that %s leaves nothing; the same id is then approved', async (_how, fail) => {
    const { s, t } = await company();
    const body = direct(s.j1, { amount: '30.00', billableToClient: true });
    const id = body.submissionId as string;
    app.effects.plan.set(id, fail);
    // `still`, not `unmoved`: the fake is called, and its own audit entry must go with the rest.
    await still(h, s.companyId, async () => expect((await addDirect(app, t.c, body)).status).toBe(500));
    expect(app.effects.of(id)).toHaveLength(1);
    app.effects.plan.delete(id);
    expect(sent(await addDirect(app, t.c, body)).status).toBe('approved');
    expect([(await headerRow(h, id)).status, app.effects.of(id).length]).toEqual(['approved', 2]);
  });
});

describe('G4-138 a PM\'s waits, whatever the amount', () => {
  it('G4-138: P1 neither opens, approves nor rejects it; the job\'s new PM cannot; the CEO opens first, and rejects with a reason', async () => {
    const { s, t } = await company();
    const id = await sentDirect(app, t.p1, s.j1, { amount: '1.00' });
    const row = await headerRow(h, id);
    expect([row.status, row.requires_ceo, row.is_direct, row.submitter_id]).toEqual(['pending_review', true, true, s.pm1.userId]);
    expect((await entries(s.companyId, id)).map((e) => e.entry_type).sort()).toEqual(
      ['expense_direct_cost_added', 'expense_pending_review', 'expense_submitted', 'submission_pending_review'],
    );
    await unmoved(h, app, s.companyId, async () => {
      refusal(await open(app, t.p1, 'expenses', id), 'OWN_SUBMISSION');
      refusal(await approve(app, t.p1, 'expenses', id, { reviewToken: ANY }), 'OWN_SUBMISSION');
      refusal(await reject(app, t.p1, 'expenses', id), 'OWN_SUBMISSION');
    });
    await passJob(s.j1, s.pm2.userId);
    await unmoved(h, app, s.companyId, async () => {
      refusal(await approve(app, t.p2, 'expenses', id, { reviewToken: ANY }), 'CEO_REQUIRED');
      refusal(await approve(app, t.c, 'expenses', id, { reviewToken: ANY }), 'OPEN_REQUIRED');
    });
    sent(await open(app, t.c, 'expenses', id), 200);
    sent(await reject(app, t.c, 'expenses', id, 'GATE-REJECT-REASON-138'), 200);
    expect((await headerRow(h, id)).status).toBe('rejected');
    const mine = sent(await get(app.gate, t.p1, `/me/submissions/${id}`), 200);
    expect([mine.rejectionReason, mine.isDirect]).toEqual(['GATE-REJECT-REASON-138', true]);
    const listed = sent(await get(app.gate, t.p1, '/me/submissions'), 200).find((m: any) => m.submissionId === id);
    expect(listed.rejectionReason).toBe('GATE-REJECT-REASON-138');
    refusal(await view(app, t.p1, 'expenses', id), 'NOT_FOUND');
    expect((await events(s.companyId, id)).filter(([type]) => type === 'ExpenseRejected')).toEqual([[
      'ExpenseRejected', { submissionId: id, jobId: s.j1, submitterId: s.pm1.userId, requiresCeo: true, rejectedBy: s.ceo.userId, isDirect: true },
    ]]);
  });

  it('G4-138: the CEO opens and approves, and the records name no worker', async () => {
    const { s, t } = await company();
    const id = await sentDirect(app, t.p1, s.j1, { amount: '1.00', reason: REASON });
    sent(await approveFresh(app, t.c, 'expenses', id), 200);
    expect((await headerRow(h, id)).status).toBe('approved');
    expect(app.effects.of(id)[0]!.input).toMatchObject({ workerId: null, submittedBy: s.pm1.userId, isDirect: true, directReason: REASON });
  });
});

/** Uploads and confirms a declared receipt by the sender's file routes. */
async function arrive(token: string, f: { fileId: string; byteSize: number }): Promise<void> {
  const to = sent(await post(app.gate, token, `/me/files/${f.fileId}/upload`), 200);
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(f.byteSize - 3)]);
  const put = await request(app.gate.app).put(to.url).set('Content-Type', 'image/jpeg').set(to.headers ?? {}).send(bytes);
  expect(put.status).toBe(204);
  sent(await post(app.gate, token, `/me/files/${f.fileId}/confirm`), 200);
}

describe('G4-139 the exception is no wider', () => {
  it('G4-139: a CEO opens and approves their own with a receipt, and never rejects one', async () => {
    const { s, t } = await company();
    const receipt = file(100);
    const id = await sentDirect(app, t.c, s.j1, { amount: '30.00', receipt });
    expect((await headerRow(h, id)).status).toBe('pending_review');
    await arrive(t.c, receipt);
    sent(await approveFresh(app, t.c, 'expenses', id), 200);
    expect((await headerRow(h, id)).status).toBe('approved');
    expect(app.effects.of(id)[0]!.input.receiptFileId).toBe(receipt.fileId);

    const second = await sentDirect(app, t.c, s.j1, { receipt: file(100) });
    sent(await open(app, t.c, 'expenses', second), 200);
    await unmoved(h, app, s.companyId, async () => refusal(await reject(app, t.c, 'expenses', second), 'OWN_SUBMISSION'));
    sent(await reject(app, t.c2, 'expenses', second), 200);
  });

  it('G4-139: a worker\'s own expense, after they become the only CEO, they neither open, approve nor reject', async () => {
    const { s, t, c2 } = await company();
    const id = await sentExpense(app, t.w1, s.j1);
    const promoted = await makeRole(s.worker1, 'ceo');
    await makeRole(s.ceo, 'pm');
    await makeRole(c2, 'pm');
    await unmoved(h, app, s.companyId, async () => {
      refusal(await open(app, promoted, 'expenses', id), 'OWN_SUBMISSION');
      refusal(await approve(app, promoted, 'expenses', id, { reviewToken: ANY }), 'OWN_SUBMISSION');
      refusal(await reject(app, promoted, 'expenses', id), 'OWN_SUBMISSION');
    });
    // The twin: a CEO again, another person opens it.
    sent(await open(app, await makeRole(s.ceo, 'ceo'), 'expenses', id), 200);
  });

  it('G4-139: a CEO made a PM has no exception: 403 on a job they then manage, 404 on another', async () => {
    const { s, c2, t } = await company();
    const managed = await sentDirect(app, t.c2, s.j1, { receipt: file(100) });
    const elsewhere = await sentDirect(app, t.c2, s.j2, { receipt: file(100) });
    const demoted = await makeRole(c2, 'pm');
    await passJob(s.j1, c2.userId);
    await unmoved(h, app, s.companyId, async () => {
      refusal(await open(app, demoted, 'expenses', managed), 'OWN_SUBMISSION');
      refusal(await approve(app, demoted, 'expenses', managed, { reviewToken: ANY }), 'OWN_SUBMISSION');
      refusal(await open(app, demoted, 'expenses', elsewhere), 'NOT_FOUND');
    });
    sent(await open(app, t.c, 'expenses', managed), 200);
  });

  it('G4-139: a PM made a CEO with one waiting opens and approves it', async () => {
    const { s, t } = await company();
    const id = await sentDirect(app, t.p1, s.j1);
    const promoted = await makeRole(s.pm1, 'ceo');
    const opened = sent(await open(app, promoted, 'expenses', id), 200);
    sent(await approve(app, promoted, 'expenses', id, { reviewToken: opened.reviewToken }), 200);
    const row = await headerRow(h, id);
    expect([row.status, row.opened_by, row.decided_by]).toEqual(['approved', s.pm1.userId, s.pm1.userId]);
  });
});
