/**
 * G4-18 to 21, 23 to 29, 76, the intake parts of G4-33, 122 and 132, and the (L) case of G4-135. Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.5, 4.13, 5.1, 6.1, 6.4, 7, 8 and 9.4. Job M2b.
 * One company for the whole file; each row makes its own shift or job.
 *
 * Red under: a shift's owner or end not read (18); no live-report key or check (19); the job state table (20); the
 * assignment test (21); the replay rule, or the job state judged before it (23, 24); a looser amount or date (25);
 * another `requires_ceo` rule (26); an inactive item refused, a unit taken from the client (27); the issue link not
 * checked (28); a reused file id answered `23505` or accepted (29); no `lockAndConfirm` (33, 135); a scope test missing (122).
 */
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER } from '../../support/phase2/seed.ts';
import { call } from '../../support/phase3/api.ts';
import { auditEntries, recordedEvents, seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { moveJob, seedAssignment, seedJob, walkJob, type JobStatus } from '../../support/phase3/part-2.ts';
import { at, seedScene, type Scene } from '../../support/phase4/app.ts';
import { seedCatalogued } from '../../support/phase4/catalogue.ts';
import {
  expense, file, get, intakeGate, issue, jobIn, newHand, post, refusal, report, sent, shiftOn, still, tokenFor, type Body, type IntakeGate,
} from '../../support/phase4/intake.ts';
import { addDirect, direct, reviewBench, unmoved, type Bench } from '../../support/phase4/review.ts';
import { committed, expenseHeader, expenseOf, insertRow } from '../../support/phase4/seeds.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;
let app: IntakeGate;
let withCatalogue: IntakeGate;
let s: Scene;
let other: Scene;
const tokens = { ceo: '', pm1: '', pm2: '', w1: '', w2: '' };

const BOLT = randomUUID();
const OLD_STOCK = randomUUID();
const LIFT = randomUUID();
const RETIRED = randomUUID();
const known = (rows: Record<string, object>) => async (_uow: unknown, wanted: readonly string[]) =>
  wanted.filter((id) => id in rows).map((id) => ({ id, ...rows[id] }));
const catalogue = {
  resolveStock: known({ [BOLT]: { unit: 'boxes', active: true }, [OLD_STOCK]: { unit: 'metres', active: false } }),
  resolveAssets: known({ [LIFT]: { active: true }, [RETIRED]: { active: false } }),
  describeUsage: async () => ({ stock: [], assets: [] }),
  suggestStockLocations: async () => [],
};

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
  await seedCatalogued(h, s, { stock: [BOLT, OLD_STOCK], assets: [LIFT, RETIRED] });
  other = await seedScene(h);
  app = await intakeGate(h);
  withCatalogue = await intakeGate(h, { usageCatalogue: catalogue, store: app });
  for (const [key, user] of [['ceo', s.ceo], ['pm1', s.pm1], ['pm2', s.pm2], ['w1', s.worker1], ['w2', s.worker2]] as const) {
    tokens[key] = await tokenFor(h, user);
  }
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const send = (path: string, token: string, body: Body) => post(app.gate, token, path, body);
const ownShift = (more: Parameters<typeof shiftOn>[5] = {}) => shiftOn(h, s, s.j1, s.worker1.userId, s.assignments.w1j1, more);
const header = async (id: unknown) =>
  (await h.ownerQuery<Record<string, any>>('SELECT * FROM review.submissions WHERE company_id = $1 AND submission_id = $2', [s.companyId, id])).rows;
const count = async (table: string, column: string, id: unknown) =>
  (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM review.${table} WHERE company_id = $1 AND ${column} = $2`, [s.companyId, id])).rows[0]!.n;

describe('G4-18, 19, 76 a report and its shift', () => {
  it('G4-18: another worker\'s shift, a PM for a worker\'s, an unknown one: SHIFT_NOT_FOUND; an open one: SHIFT_NOT_ENDED; own: 201', async () => {
    const shiftId = await ownShift();
    const open = await shiftOn(h, s, s.j2, s.worker1.userId, s.assignments.w1j2, { open: true });
    await still(h, s.companyId, async () => {
      refusal(await send('/me/reports', tokens.w2, report(shiftId)), 'SHIFT_NOT_FOUND');
      refusal(await send('/me/reports', tokens.pm1, report(shiftId)), 'SHIFT_NOT_FOUND');
      refusal(await send('/me/reports', tokens.w1, report(randomUUID())), 'SHIFT_NOT_FOUND');
      refusal(await send('/me/reports', tokens.w1, report(open)), 'SHIFT_NOT_ENDED');
    });
    const body = report(shiftId);
    expect(sent(await send('/me/reports', tokens.w1, body))).toMatchObject({ submissionId: body.submissionId, type: 'report', shiftId, status: 'pending_review' });
    expect((await auditEntries(h, s.companyId, { sourceObjectId: body.submissionId as string })).map((e) => e.entry_type).sort()).toEqual(
      ['report_pending_review', 'report_submitted', 'submission_pending_review'],
    );
    expect((await recordedEvents(h, s.companyId, { sourceObjectId: body.submissionId as string })).map((e) => e.event_type)).toEqual(['ReportSubmitted']);
  });

  it('G4-19: a second report of one shift is REPORT_EXISTS; of two at once one is stored', async () => {
    const shiftId = await ownShift();
    sent(await send('/me/reports', tokens.w1, report(shiftId)));
    await still(h, s.companyId, async () => refusal(await send('/me/reports', tokens.w1, report(shiftId)), 'REPORT_EXISTS'));
    const raced = await ownShift();
    const got = await Promise.all([report(raced), report(raced)].map((body) => start(send('/me/reports', tokens.w1, body))));
    expect(got.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await count('submissions', 'shift_id', raced)).toBe(1);
  });

  it('G4-76: a report of a shift a PM closed, and of one a PM entered by hand, is 201', async () => {
    for (const more of [{ pmClosed: s.pm1.userId }, { by: s.pm1.userId }]) {
      sent(await send('/me/reports', tokens.w1, report(await ownShift(more))));
    }
  });
});

describe('G4-20 each intake on a job in each state', () => {
  const EXPECTED: Array<[JobStatus, number | 'JOB_NOT_ACTIVE', number | 'JOB_NOT_ACTIVE' | 'JOB_NOT_OPEN']> = [
    ['draft', 'JOB_NOT_ACTIVE', 'JOB_NOT_ACTIVE'], ['scheduled', 201, 201], ['pending_closure', 201, 201],
    ['closed', 201, 'JOB_NOT_OPEN'], ['cancelled', 201, 'JOB_NOT_OPEN'],
  ];
  it.each(EXPECTED)('G4-20: %s', async (status, forExpense, forIssue) => {
    const finishing = status === 'closed' || status === 'cancelled' || status === 'pending_closure';
    let shiftId = '';
    // The shift goes in while the job is active: none is added to a finished one.
    const ended = async (made: { jobId: string; assignments: string[] }) => {
      shiftId = await shiftOn(h, s, made.jobId, s.worker1.userId, made.assignments[0]!);
    };
    const { jobId } = await jobIn(h, s, status, [s.worker1.userId], finishing ? ended : undefined);
    for (const [path, body, wanted] of [['/me/expenses', expense(jobId), forExpense], ['/me/issues', issue(jobId), forIssue]] as const) {
      if (typeof wanted === 'number') sent(await send(path, tokens.w1, body), wanted, path);
      else await still(h, s.companyId, async () => refusal(await send(path, tokens.w1, body), wanted, path));
    }
    if (finishing) {
      const answer = await send('/me/reports', tokens.w1, report(shiftId));
      if (status === 'pending_closure') sent(answer);
      else refusal(answer, 'JOB_NOT_OPEN');
    }
  });
});

describe('G4-21, 122 who may send, and whose ids', () => {
  it('G4-21: never assigned, a worker, a PM and the CEO are 404 on an expense and an issue; assigned once, a PM and the CEO send', async () => {
    await still(h, s.companyId, async () => {
      for (const token of [tokens.w2, tokens.pm1, tokens.ceo]) {
        refusal(await send('/me/expenses', token, expense(s.j2)), 'NOT_FOUND');
        refusal(await send('/me/issues', token, issue(s.j2)), 'NOT_FOUND');
      }
    });
    for (const [token, user] of [[tokens.pm1, s.pm1], [tokens.ceo, s.ceo]] as const) {
      await seedWorkerProfile(h, s.companyId, user.userId, s.ceo.userId);
      await seedAssignment(h, s.companyId, s.j2, user.userId, s.ceo.userId, { assignedAt: at(s, -86400) });
      sent(await send('/me/expenses', token, expense(s.j2)));
      sent(await send('/me/issues', token, issue(s.j2)));
    }
  });

  it('G4-122: company B with company A\'s ids, and a worker with another\'s, are 404 on every route, and nothing is written', async () => {
    const shiftId = await ownShift();
    const mine = expense(s.j1);
    const theirs = issue(s.j1);
    sent(await send('/me/expenses', tokens.w1, mine));
    sent(await send('/me/issues', tokens.w1, theirs));
    const bTokens = [await tokenFor(h, other.ceo), await tokenFor(h, other.pm1), await tokenFor(h, other.worker1)];
    await still(h, s.companyId, async () => {
      await still(h, other.companyId, async () => {
        for (const token of bTokens) {
          refusal(await send('/me/reports', token, report(shiftId)), 'SHIFT_NOT_FOUND');
          refusal(await send('/me/expenses', token, expense(s.j1)), 'NOT_FOUND');
          refusal(await send('/me/issues', token, issue(s.j1)), 'NOT_FOUND');
        }
        const b = bTokens[2]!;
        refusal(await send('/me/expenses', b, expense(other.j1, { sourceIssueId: theirs.issueId })), 'ISSUE_NOT_FOUND');
        for (const token of [b, tokens.w2]) {
          refusal(await get(app.gate, token, `/me/submissions/${mine.submissionId}`), 'NOT_FOUND');
          refusal(await get(app.gate, token, `/me/issues/${theirs.issueId}`), 'NOT_FOUND');
        }
        refusal(await send('/me/expenses', tokens.w2, expense(s.j1, { sourceIssueId: theirs.issueId })), 'ISSUE_NOT_FOUND');
      });
    });
    expect(sent(await get(app.gate, tokens.w1, `/me/submissions/${mine.submissionId}`), 200).submissionId).toBe(mine.submissionId);
    expect(sent(await get(app.gate, tokens.w1, `/me/issues/${theirs.issueId}`), 200).issueId).toBe(theirs.issueId);
  });
});

describe('G4-23, 24 a resend', () => {
  const photo = file();
  const receipt = file(2000, 'application/pdf');
  const bodies = async () => ({
    expense: ['/me/expenses', expense(s.j1, { receipt })] as const,
    issue: ['/me/issues', issue(s.j1, { photos: [photo] })] as const,
    report: ['/me/reports', report(await ownShift(), { observations: [{ type: 'completed', description: 'Gate seen', photos: [file()] }] })] as const,
  });

  it('G4-23, 24: the same is 200 and writes nothing, after a decision and on a closed job too; any content changed, or another sender or type, is 409', async () => {
    photo.fileId = randomUUID();
    receipt.fileId = randomUUID();
    const { jobId, assignments } = await jobIn(h, s, 'active', [s.worker1.userId, s.worker2.userId]);
    const all = await bodies();
    const costly: Body = { ...all.expense[1], jobId };
    const problem: Body = { ...all.issue[1], jobId };
    const written: Body = { ...all.report[1], shiftId: await shiftOn(h, s, jobId, s.worker1.userId, assignments[0]!) };
    const items = [['/me/expenses', costly], ['/me/issues', problem], ['/me/reports', written]] as const;
    for (const [path, body] of items) sent(await send(path, tokens.w1, body), 201, path);

    const same = async () => {
      await still(h, s.companyId, async () => {
        for (const [path, body] of items) {
          sent(await send(path, tokens.w1, body), 200, path);
          sent(await send(path, tokens.w1, { ...body, capturedAt: '2026-02-03T04:05:06.000Z', offlineQueued: true, deviceId: 'gate-device-2' }), 200, path);
        }
      });
    };
    await same();
    await still(h, s.companyId, async () => {
      const changed: Array<[string, Body]> = [
        ['/me/expenses', { ...costly, amount: '12.51' }], ['/me/expenses', { ...costly, description: 'Gate other' }],
        ['/me/expenses', { ...costly, billableToClient: true }], ['/me/expenses', { ...costly, receipt: { ...receipt, byteSize: 2001 } }],
        ['/me/expenses', { ...costly, receipt: undefined }], ['/me/issues', { ...problem, severity: 'safety' }],
        ['/me/issues', { ...problem, photos: [] }], ['/me/issues', { ...problem, photos: [{ ...photo, contentType: 'image/png' }] }],
        ['/me/reports', { ...written, workSummary: 'Gate other' }],
        ['/me/reports', { ...written, observations: [{ type: 'completed', description: 'Gate other', photos: (written.observations as any)[0].photos }] }],
      ];
      for (const [path, body] of changed) refusal(await send(path, tokens.w1, body), 'SUBMISSION_KEY_REUSED', JSON.stringify(body).slice(0, 80));
      refusal(await send('/me/expenses', tokens.w2, costly), 'SUBMISSION_KEY_REUSED');
      refusal(await send('/me/expenses', tokens.w1, expense(jobId, { submissionId: written.submissionId })), 'SUBMISSION_KEY_REUSED');
    });

    await h.ownerQuery('UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = ANY($1::uuid[])', [
      [costly.submissionId, written.submissionId], s.ceo.userId,
    ]);
    await h.ownerQuery(`UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = ANY($1::uuid[])`, [
      [costly.submissionId, written.submissionId], s.ceo.userId,
    ]);
    await same();
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, jobId, next, s.ceo.userId);
    await same();
  });
});

describe('G4-25, 26 amounts, dates and who must approve', () => {
  const day = (ahead: number) => new Date(Date.now() + 14 * 3600_000 + ahead * 86_400_000).toISOString().slice(0, 10);

  it('G4-25: a bad amount, tomorrow at UTC+14 and 51 lines are 400; today at UTC+14 is taken; the table refuses 0 by name', async () => {
    const shiftId = await ownShift();
    const lines = Array.from({ length: 51 }, () => ({ stockItemId: randomUUID(), quantity: '1' }));
    await still(h, s.companyId, async () => {
      for (const amount of ['0', '0.001', '-1', '12.345', 12, '']) {
        refusal(await send('/me/expenses', tokens.w1, expense(s.j1, { amount })), 'VALIDATION_ERROR', String(amount));
      }
      refusal(await send('/me/expenses', tokens.w1, expense(s.j1, { dateIncurred: day(1) })), 'VALIDATION_ERROR');
      refusal(await send('/me/reports', tokens.w1, report(shiftId, { stockLines: lines })), 'VALIDATION_ERROR');
    });
    sent(await send('/me/expenses', tokens.w1, expense(s.j1, { dateIncurred: day(0), amount: '0.01' })));
    const bad = committed(h, async (client) => {
      const head = expenseHeader(s);
      await insertRow(client, 'submissions', head);
      await insertRow(client, 'expense_submissions', expenseOf(s.companyId, head.submission_id, { amount: '0' }));
    });
    await expect(bad).rejects.toMatchObject({ code: '23514', constraint: 'expense_submissions_amount_check' });
  });

  it('G4-26: over 500.00, billable, or not GBP requires the CEO; 500.00 and a report do not', async () => {
    const cases: Array<[Body, boolean]> = [
      [{ amount: '500.00' }, false], [{ amount: '500.01' }, true], [{ amount: '1.00', billableToClient: true }, true],
      [{ amount: '1.00', currency: 'EUR' }, true],
    ];
    for (const [more, wanted] of cases) {
      const body = expense(s.j1, more);
      sent(await send('/me/expenses', tokens.w1, body));
      expect([more, (await header(body.submissionId))[0]!.requires_ceo]).toEqual([more, wanted]);
      expect((await recordedEvents(h, s.companyId, { sourceObjectId: body.submissionId as string }))[0]!.payload).toEqual({
        submissionId: body.submissionId, jobId: s.j1, submitterId: s.worker1.userId, requiresCeo: wanted,
      });
    }
    const body = report(await ownShift());
    sent(await send('/me/reports', tokens.w1, body));
    expect((await header(body.submissionId))[0]!.requires_ceo).toBe(false);
  });
});

describe('G4-27 stock and equipment lines', () => {
  const line = (stockItemId: string, more: Body = {}) => ({ stockItemId, quantity: '2.5', ...more });

  it('G4-27: the default catalogue knows no id; a report without lines is taken', async () => {
    const shiftId = await ownShift();
    await still(h, s.companyId, async () => {
      refusal(await send('/me/reports', tokens.w1, report(shiftId, { stockLines: [line(BOLT)] })), 'USAGE_NOT_AVAILABLE');
      refusal(await send('/me/reports', tokens.w1, report(shiftId, { equipmentLines: [{ assetId: LIFT, durationMinutes: 5 }] })), 'USAGE_NOT_AVAILABLE');
    });
    sent(await send('/me/reports', tokens.w1, report(shiftId)));
  });

  it('G4-27: with a catalogue, an unknown id is refused; inactive ones are taken with the catalogue\'s unit; a unit sent is 400', async () => {
    const shiftId = await ownShift();
    const use = (body: Body) => post(withCatalogue.gate, tokens.w1, '/me/reports', body);
    await still(h, s.companyId, async () => {
      refusal(await use(report(shiftId, { stockLines: [line(BOLT), line(randomUUID())] })), 'USAGE_NOT_AVAILABLE');
      refusal(await use(report(shiftId, { equipmentLines: [{ assetId: randomUUID(), durationMinutes: 5 }] })), 'USAGE_NOT_AVAILABLE');
      refusal(await use(report(shiftId, { stockLines: [line(BOLT, { unit: 'kg' })] })), 'VALIDATION_ERROR');
    });
    const body = report(shiftId, {
      stockLines: [line(BOLT), line(OLD_STOCK)], equipmentLines: [{ assetId: LIFT, durationMinutes: 5 }, { assetId: RETIRED, durationMinutes: 6 }],
    });
    sent(await use(body));
    const stored = await h.ownerQuery<{ unit: string }>('SELECT unit FROM review.report_stock_lines WHERE submission_id = $1 ORDER BY line_no', [body.submissionId]);
    expect(stored.rows.map((r) => r.unit)).toEqual(['boxes', 'metres']);
    expect(await count('report_equipment_lines', 'submission_id', body.submissionId)).toBe(2);
  });
});

describe('G4-28, 29 links and file declarations', () => {
  it('G4-28: an expense naming another worker\'s issue, another job\'s or an unknown one is ISSUE_NOT_FOUND; its own is linked', async () => {
    const colleague = issue(s.j1);
    const elsewhere = issue(s.j2);
    const own = issue(s.j1);
    sent(await send('/me/issues', tokens.w2, colleague));
    sent(await send('/me/issues', tokens.w1, elsewhere));
    sent(await send('/me/issues', tokens.w1, own));
    await still(h, s.companyId, async () => {
      for (const sourceIssueId of [colleague.issueId, elsewhere.issueId, randomUUID()]) {
        refusal(await send('/me/expenses', tokens.w1, expense(s.j1, { sourceIssueId })), 'ISSUE_NOT_FOUND');
      }
    });
    const body = expense(s.j1, { sourceIssueId: own.issueId });
    sent(await send('/me/expenses', tokens.w1, body));
    const linked = await auditEntries(h, s.companyId, { type: 'issue_expense_linked' });
    expect(linked.map((e) => [e.destination_object_id])).toEqual([[body.submissionId]]);
  });

  it('G4-29: a file id in use is FILE_ID_IN_USE; a fourth observation photo, a PDF as a photo and a size over 10 MiB are 400', async () => {
    const used = file();
    sent(await send('/me/issues', tokens.w1, issue(s.j1, { photos: [used] })));
    const shiftId = await ownShift();
    const observed = (photos: unknown[]) => report(shiftId, { observations: [{ type: 'defect', description: 'Gate seen', photos }] });
    await still(h, s.companyId, async () => {
      refusal(await send('/me/issues', tokens.w1, issue(s.j1, { photos: [file(1000, 'image/jpeg', used.fileId)] })), 'FILE_ID_IN_USE');
      refusal(await send('/me/expenses', tokens.w2, expense(s.j1, { receipt: file(1000, 'image/jpeg', used.fileId) })), 'FILE_ID_IN_USE');
      refusal(await send('/me/reports', tokens.w1, observed([file(), file(), file(), file()])), 'VALIDATION_ERROR');
      refusal(await send('/me/reports', tokens.w1, report(shiftId, { photos: [file(1000, 'application/pdf')] })), 'VALIDATION_ERROR');
      refusal(await send('/me/issues', tokens.w1, issue(s.j1, { photos: [file(10_485_761)] })), 'VALIDATION_ERROR');
    });
    sent(await send('/me/reports', tokens.w1, observed([file(10_485_760), file(), file()])));
  });
});

// G4-33's system, subscriber, script and causation contexts have no row anywhere: no command is exported, and HTTP makes
// only a live user's context. Only the deactivation and the role change can be seen from outside.
describe('G4-33 the account under the lock', () => {
  it.each([
    ['deactivated', `UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`],
    ['given another role', `UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1`],
  ])('G4-33: a sender %s while the request waits for their row is 403 on each intake, and nothing is written', async (_how, change) => {
    for (const kind of ['expenses', 'issues', 'reports'] as const) {
      const hand = await newHand(h, s);
      const shiftId = await shiftOn(h, s, s.j1, hand.user.userId, hand.onJ1);
      const path = `/me/${kind}`;
      const make = () => (kind === 'expenses' ? expense(s.j1) : kind === 'issues' ? issue(s.j1) : report(shiftId));
      await still(h, s.companyId, async () => {
        const row = await holdThenCommit(h, LOCK_GUARD_AND_USER, [hand.user.userId]);
        let answer: Promise<Response>;
        try {
          answer = start(send(path, hand.token, make()));
          await waitForLockWaiters(h, 1);
          await row.commit([change, [hand.user.userId]]);
        } finally {
          await row.release();
        }
        expect([path, (await answer).status]).toEqual([path, 403]);
      });
    }
  });
});

describe('G4-33, 135 the sender of a direct cost under the lock', () => {
  let bench: Bench;
  beforeAll(async () => {
    bench = await reviewBench(h, { store: app });
  });

  /** A CEO or PM of the company with a job of their own: so only the lock's confirmation can refuse a demoted one. */
  async function sender(role: 'ceo' | 'pm') {
    const user = await seedUser(h, { companyId: s.companyId, role });
    const jobId = await seedJob(h, s.companyId, { clientId: s.clientId, siteId: s.siteId, createdBy: s.ceo.userId, assignedPmId: s.pm1.userId, status: 'draft' });
    await walkJob(h, s.companyId, jobId, 'active', s.ceo.userId);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, user.userId]);
    return { user, jobId, token: await tokenFor(h, user) };
  }

  it.each([
    ['ceo', 'demoted', 'pm'], ['pm', 'demoted', 'worker'], ['ceo', 'deactivated', null], ['pm', 'deactivated', null],
  ] as const)('G4-135 (L): a %s %s while `POST /direct-costs` waits for their row is 403, and nothing is written', async (role, how, becomes) => {
    const twin = await sender(role);
    // The twin: unchanged, a CEO's is approved as it is added and a PM's waits.
    expect(sent(await addDirect(bench, twin.token, direct(twin.jobId))).status).toBe(role === 'ceo' ? 'approved' : 'pending_review');
    const who = await sender(role);
    await unmoved(h, bench, s.companyId, async () => {
      const row = await holdThenCommit(h, LOCK_GUARD_AND_USER, [who.user.userId]);
      let answer: Promise<Response>;
      try {
        answer = start(addDirect(bench, who.token, direct(who.jobId)));
        await waitForLockWaiters(h, 1);
        await row.commit(
          how === 'demoted'
            ? [`UPDATE identity.user_roles SET role = $2 WHERE user_id = $1`, [who.user.userId, becomes]]
            : [`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [who.user.userId]],
        );
      } finally {
        await row.release();
      }
      refusal(await answer, 'FORBIDDEN');
    });
  });
});

describe('G4-132 an issue intake and a cancellation', () => {
  it('G4-132: a serious problem sent in is seen by the cancel, which names it', async () => {
    const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const body = issue(jobId, { severity: 'critical' });
    sent(await send('/me/issues', tokens.w1, body));
    const res = await call(app.gate, 'post', `/jobs/${jobId}/cancel`, tokens.ceo, { reason: 'Gate reason' });
    expect([res.status, res.body?.error?.code, res.body?.error?.details?.issueIds]).toEqual([422, 'ISSUE_UNACKNOWLEDGED', [body.issueId]]);
  });

  it('G4-132: a cancellation committed while the intake waits for the job: JOB_NOT_OPEN, nothing stored', async () => {
    const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
    await still(h, s.companyId, async () => {
      const row = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE', [jobId]);
      let answer: Promise<Response>;
      try {
        answer = start(send('/me/issues', tokens.w1, issue(jobId, { severity: 'safety' })));
        await waitForLockWaiters(h, 1);
        await row.commit([
          `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'Gate cancelled' WHERE job_id = $1`,
          [jobId, s.ceo.userId],
        ]);
      } finally {
        await row.release();
      }
      refusal(await answer, 'JOB_NOT_OPEN');
    });
  });
});
