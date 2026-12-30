/**
 * G4-35 to 38, 44, 48 to 50, 61 (approvals), 77, 79, 84 to 86, the token half of 108, and the timesheet fields of 81:
 * what an approval writes, what it calls, and that it
 * does both or neither. Spec: docs/backend/phases/PHASE-4-review-centre.md 4.7, 6.2 to 6.4, 7 and 8. Job M3c.
 *
 * G4-59 is in g4-104. Assumed, as the fake assumes: the port's inputs are `submissionId, jobId, workerId, approvedBy` and
 * the camel-case values of 4.7's table.
 *
 * Red under: approval without a provider (35); anything kept after a failure of the port or a write (36); the public read
 * answering outside the approval (37); the port held by a system unit or a subscriber (38); a repeat that acts (44); a
 * billable or receipt rule dropped (48, 49); lines decided apart (50); an answer not checked (79, 86); a refusal turned
 * into a fault or the reverse (84); `applied` repeated or leaked (85); a twin cost's state left out of the review token, or
 * a same-day one's put in (108); a field of the port's input lost, wrong or added (61); two approvals at once both calling
 * the port, or a repeat refused once the job closed (44); a declared receipt taken for an arrived one (49); `firstHours` missing, not null on the first timesheet, taken from the predecessor instead
 * of the first, or found only through a reference (81).
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError, bind, type ModuleDeps, type ModuleRegistration } from '../../../platform/index.ts';
import { createSystemContext } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import type { Gate32 } from '../../support/phase3/api-2.ts';
import { call } from '../../support/phase3/api.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { moveJob } from '../../support/phase3/part-2.ts';
import { hand, handBody, msIso } from '../../support/phase3/shifts.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import { seedCatalogued } from '../../support/phase4/catalogue.ts';
import { file, get, issue, jobIn, post, realModules, refusal, sent, still, tokenFor, type Body } from '../../support/phase4/intake.ts';
import {
  approve, approveFresh, headerRow, open, ownDate, queue, reject, reviewBench, reviewExport, reviewToken, reviewTokenOf, sentExpense,
  sentReport, timesheet, view, withdraw, type Bench, type Kind,
} from '../../support/phase4/review.ts';
import { loadReview } from '../../support/phase4/seams.ts';
import { submissionsOf } from '../../support/phase4/seeds.ts';

const ITEM = randomUUID();
const TOOL = randomUUID();
const catalogue = {
  resolveStock: async (_u: unknown, ids: string[]) => ids.filter((id) => id === ITEM).map((id) => ({ id, unit: 'boxes', active: true })),
  resolveAssets: async (_u: unknown, ids: string[]) => ids.filter((id) => id === TOOL).map((id) => ({ id, active: true })),
  describeUsage: async (_u: unknown, q: { stockItemIds: string[]; assetIds: string[] }) => ({
    stock: q.stockItemIds.map((id) => ({ id, name: 'Gate screws', unit: 'boxes', status: 'active' })),
    assets: q.assetIds.map((id) => ({ id, name: 'Gate drill', status: 'available', assignment: 'here' })),
  }),
  suggestStockLocations: async () => [],
  // Phase 4a asks it when an approval names a store by hand.
  judgeNamedLocations: async () => null,
};
/** Well formed and nobody's: for commands that must answer before the token is compared. */
const ANY = 'a'.repeat(64);

let h: Harness;
let app: Bench;
let s: Scene;
const t = { c: '', p1: '', w1: '' };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
  await seedCatalogued(h, s, { stock: [ITEM], assets: [TOOL] });
  app = await reviewBench(h, { usageCatalogue: catalogue });
  for (const [key, user] of [['c', s.ceo], ['p1', s.pm1], ['w1', s.worker1]] as const) t[key] = await tokenFor(h, user);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const cost = (more: Body = {}) => sentExpense(app, t.w1, s.j1, more);
/** A report of an owner-seeded shift, with these lines. */
const written = async (more: Body = {}) => sentReport(app, t.w1, (await timesheet(h, s)).shift.shiftId, more);
const lines = () => ({ stockLines: [{ stockItemId: ITEM, quantity: '2' }], equipmentLines: [{ assetId: TOOL, durationMinutes: 10 }] });
const audit = (id: string) => auditEntries(h, s.companyId, { sourceObjectId: id });
const events = (id: string) => recordedEvents(h, s.companyId, { sourceObjectId: id });
const pricing = async (id: string) =>
  (await h.ownerQuery<{ billable: number; gross: string }>(
    'SELECT billable_seconds::int AS billable, gross_value::text AS gross FROM review.timesheet_pricing WHERE submission_id = $1', [id],
  )).rows[0]!;
/** The answer the fake gave for this item, once the approval has run. */
function watch(id: string): () => any {
  let got: unknown;
  app.effects.plan.set(id, (answer) => (got = answer));
  return () => got;
}

async function broken(table: string, predicate: string, work: () => Promise<unknown>): Promise<void> {
  await h.ownerQuery(`ALTER TABLE ${table} ADD CONSTRAINT gate_forced_failure CHECK (${predicate}) NOT VALID`);
  try {
    await work();
  } finally {
    await h.ownerQuery(`ALTER TABLE ${table} DROP CONSTRAINT gate_forced_failure`);
  }
}

describe('G4-61 what an approval writes', () => {
  /** Approves, and holds that the header, one event and exactly these entries are what was added. */
  async function approved(kind: Kind, id: string, by: { userId: string }, token: string, more: Body, types: string[], event: string) {
    const [before, said] = [(await audit(id)).length, (await events(id)).length];
    const answer = watch(id);
    const res = sent(await approveFresh(app, token, kind, id, more), 200);
    expect([res.status, res.openRequired]).toEqual(['approved', false]);
    const row = await headerRow(h, id);
    expect([row.status, row.decided_by, row.decided_at === null]).toEqual(['approved', by.userId, false]);
    // The fake writes an entry of its own on the submission, to show a roll-back: not one of the module's.
    const added = (await audit(id)).slice(before).filter((e) => e.entry_type !== 'gate_effect_made');
    expect(added.map((e) => e.entry_type).sort()).toEqual([...types].sort());
    expect(added.every((e) => e.actor_id === by.userId && e.job_id === row.job_id)).toBe(true);
    expect((await events(id)).slice(said).map((e) => [e.event_type, e.payload])).toEqual([[
      event, { submissionId: id, jobId: row.job_id, submitterId: row.submitter_id, requiresCeo: row.requires_ceo, approvedBy: by.userId },
    ]]);
    expect(app.effects.of(id)).toHaveLength(1);
    const [used] = app.effects.of(id);
    expect(used!.input).toMatchObject({ submissionId: id, jobId: row.job_id, workerId: s.worker1.userId, approvedBy: by.userId });
    expect(used!.read).toMatchObject({ workerId: s.worker1.userId, arrivedLate: false, isDirect: false });
    return { res, input: used!.input, answer: answer(), entry: added.find((e) => e.entry_type.endsWith(`_approved`) && e.entry_type !== 'submission_approved' && e.entry_type !== 'expense_billable_approved')! };
  }

  it('G4-61: a timesheet: the shift\'s values and frozen price to the port, the first record as destination, no billable entry', async () => {
    const sheet = await timesheet(h, s);
    const out = await approved('timesheets', sheet.id, s.pm1, t.p1, {}, ['timesheet_approved'], 'TimesheetApproved');
    expect(out.input).toMatchObject({ shiftId: sheet.shift.shiftId, breakMinutes: 0, workedSeconds: 3600, billableSeconds: 3600, rate: '18.00', grossValue: '18.00', pmClosed: false });
    expect(JSON.stringify(out.input)).toContain('GBP');
    expect(out.entry.destination_object_id).toBe(out.answer[0].recordId);
    expect(JSON.stringify(out.entry.metadata)).toContain(out.answer[0].recordId);
    expect(out.entry.new_value).toMatchObject({ approverEnteredHours: false });
    expect(JSON.stringify(out.entry.new_value)).toContain('18.00');
    expect(out.res).not.toHaveProperty('applied');
  });

  it('G4-61: a billable expense: two records, the billable entry and the amounts', async () => {
    const id = await cost({ billableToClient: true });
    const out = await approved('expenses', id, s.ceo, t.c, {}, ['expense_approved', 'expense_billable_approved'], 'ExpenseApproved');
    expect(out.input).toMatchObject({ amount: '12.50', currency: 'GBP', category: 'travel', description: 'Gate expense', arrivedLate: false });
    expect(out.entry.destination_object_id).toBe(out.answer[0].recordId);
    for (const r of out.answer) expect(JSON.stringify(out.entry.metadata)).toContain(r.recordId);
    const billable = (await audit(id)).find((e) => e.entry_type === 'expense_billable_approved')!;
    expect(billable.new_value).toMatchObject({ amount: '12.50', currency: 'GBP' });
  });

  it('G4-61, 50: a report with an observation and two lines is one decision: all lines go to the port; a rejected one makes none', async () => {
    const more = { ...lines(), observations: [{ type: 'completed', description: 'Gate observed', photos: [] }] };
    const id = await written(more);
    const other = await written(more);
    const out = await approved('reports', id, s.pm1, t.p1, {}, ['report_approved'], 'ReportApproved');
    expect([out.input.stockLines.map((l: any) => l.lineNo), out.input.equipmentLines.map((l: any) => l.lineNo)]).toEqual([[1], [1]]);
    expect(out.entry.destination_object_id).toBe(out.answer.records[0].recordId);
    expect(out.res.applied).toEqual(out.answer.applied);
    sent(await reject(app, t.p1, 'reports', other), 200);
    expect(app.effects.of(other)).toHaveLength(0);
    expect((await headerRow(h, other)).status).toBe('rejected');
  });
});

describe('G4-61 the whole input of the port', () => {
  const said = (v: unknown) => JSON.stringify(typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v).toISOString() : v);
  const all = (values: unknown[]) => values.map(said).sort();
  /**
   * Section 4.7 names the fields of a timesheet and an expense in words, so their values are compared, each once and no
   * other; `approvedAt` is compared apart. An absent value may be left out or sent as `null`.
   */
  async function given(id: string): Promise<unknown[]> {
    const { approvedAt, ...rest } = app.effects.of(id)[0]!.input;
    const row = await headerRow(h, id);
    expect(Math.abs(new Date(approvedAt).getTime() - new Date(row.decided_at).getTime())).toBeLessThan(60_000);
    return Object.values(rest).filter((v) => v !== null && v !== undefined);
  }

  it('G4-61: a timesheet: ids, shift and times, break, worked and billable seconds, rate, currency, source, value, reason and `pmClosed`', async () => {
    const sheet = await timesheet(h, s);
    const reason = 'Gate adjustment reason';
    sent(await approveFresh(app, t.p1, 'timesheets', sheet.id, { billableSeconds: 1800, billableAdjustmentReason: reason }), 200);
    expect(all(await given(sheet.id))).toEqual(all([
      sheet.id, s.j1, s.worker1.userId, s.pm1.userId, sheet.shift.shiftId, new Date(sheet.shift.startedAt).toISOString(),
      new Date(sheet.shift.endedAt).toISOString(), 0, 3600, 1800, '18.00', 'GBP', 'worker_profile', '18.00', reason, false,
    ]));
  });

  it('G4-61: an expense: ids, amount, currency, category, date, description, billable, source issue, override reason, `arrivedLate`, `submittedBy` and `isDirect`', async () => {
    const raised = issue(s.j1);
    sent(await post(app.gate, t.w1, '/me/issues', raised));
    const day = ownDate();
    const id = await cost({ amount: '30.00', billableToClient: true, sourceIssueId: raised.issueId, dateIncurred: day });
    const reason = 'Gate receipt reason';
    sent(await approveFresh(app, t.c, 'expenses', id, { receiptOverrideReason: reason }), 200);
    expect(all(await given(id))).toEqual(all([
      // `workerId` and `submittedBy` are both the sender; `arrivedLate` and `isDirect` are both false. A null `directReason` is left out.
      id, s.j1, s.worker1.userId, s.ceo.userId, '30.00', 'GBP', 'travel', day, 'Gate expense', true, raised.issueId, reason, false, s.worker1.userId, false,
    ]));
  });

  it('G4-61: a report: ids, the shift, its stock lines with the override and its equipment lines, and nothing else', async () => {
    const id = await written(lines());
    const locationId = randomUUID();
    const shiftId = (await headerRow(h, id)).shift_id;
    sent(await approveFresh(app, t.p1, 'reports', id, { stockLocations: [{ lineNo: 1, locationId }] }), 200);
    const { input } = app.effects.of(id)[0]!;
    expect(Object.keys(input).sort()).toEqual(['approvedAt', 'approvedBy', 'equipmentLines', 'jobId', 'shiftId', 'stockLines', 'submissionId', 'workerId']);
    expect(input).toMatchObject({
      submissionId: id, jobId: s.j1, workerId: s.worker1.userId, approvedBy: s.pm1.userId, shiftId,
      stockLines: [{ lineNo: 1, locationId }], equipmentLines: [{ lineNo: 1 }],
    });
    expect([input.stockLines.length, input.equipmentLines.length]).toEqual([1, 1]);
    expect(JSON.stringify(input.stockLines)).toContain(ITEM);
    expect(JSON.stringify(input.equipmentLines)).toContain(TOOL);
  });
});

describe('G4-35 to 38 all or nothing, and only inside an approval', () => {
  it('G4-35: with no effects provider nothing is approved: 503, and the row, price and audit are as they were', async () => {
    const bare = await reviewBench(h, { effects: false });
    try {
      const sheet = await timesheet(h, s);
      const data = sent(await post(bare.gate, t.p1, `/timesheets/${sheet.id}/open`), 200);
      expect([data.canApprove, data.canDecide, (await queue(bare, t.p1)).approvalAvailable]).toEqual([false, true, false]);
      await still(h, s.companyId, async () => {
        refusal(await approve(bare, t.p1, 'timesheets', sheet.id, { reviewToken: data.reviewToken, billableSeconds: 1800, billableAdjustmentReason: 'Gate adjustment reason' }), 'APPROVAL_UNAVAILABLE');
      });
    } finally {
      bare.close();
    }
  });

  it('G4-36: a port that throws after writing, a failed audit write and a failed event write leave nothing; then it is approved', async () => {
    const sheet = await timesheet(h, s);
    const body = {
      reviewToken: await reviewTokenOf(app, t.p1, 'timesheets', sheet.id), billableSeconds: 1800, billableAdjustmentReason: 'Gate adjustment reason',
    };
    const fails = () => still(h, s.companyId, async () => expect((await approve(app, t.p1, 'timesheets', sheet.id, body)).status).toBe(500));
    app.effects.plan.set(sheet.id, () => {
      throw new Error('gate: the port failed');
    });
    await fails();
    app.effects.plan.delete(sheet.id);
    const mine = `company_id <> '${s.companyId}'::uuid`;
    await broken('audit.audit_entries', `${mine} OR entry_type <> 'timesheet_approved'`, fails);
    await broken('intelligence.event_outbox', `${mine} OR event_type <> 'TimesheetApproved'`, fails);
    expect(await pricing(sheet.id)).toEqual({ billable: 3600, gross: '18.00' });
    sent(await approve(app, t.p1, 'timesheets', sheet.id, body), 200);
    expect(await pricing(sheet.id)).toEqual({ billable: 1800, gross: '18.00' });
  });

  it('G4-37: `readApprovalForEffects` refuses a pending, a rejected and, in a later unit, an approved row, to the approver too', async () => {
    const read = await reviewExport<(uow: unknown, id: string) => Promise<unknown>>('readApprovalForEffects');
    const [pending, gone, done] = [await cost(), await cost(), await cost()];
    sent(await reject(app, t.p1, 'expenses', gone), 200);
    sent(await approveFresh(app, t.p1, 'expenses', done), 200);
    const { deps } = app.caller();
    for (const user of [s.pm1, s.ceo]) {
      const context = h.userContext({ role: user === s.ceo ? 'ceo' : 'pm', companyId: s.companyId, userId: user.userId });
      for (const [what, id] of [['pending', pending], ['rejected', gone], ['approved', done]] as const) {
        await expect(deps.runInTransaction(context as never, (uow) => read(uow, id)), what).rejects.toThrow();
      }
    }
    // The control is every other row: the fake records what the read answered inside the approval.
    expect(app.effects.of(done)[0]!.read).toMatchObject({ workerId: s.worker1.userId });
  });

  it('G4-38: a worker may not approve; a system unit is refused by the port; a worker-process subscriber cannot hold it', async () => {
    const id = await cost();
    await still(h, s.companyId, async () => refusal(await approve(app, t.w1, 'expenses', id, { reviewToken: ANY }), 'FORBIDDEN'));

    const index = (await loadReview()) as unknown as Record<string, unknown>;
    const port = Object.values(index).find((v) => (v as { name?: unknown } | null)?.name === 'review_centre.approvalEffects') as any;
    expect(port, 'the review index exports the effects port token').toBeDefined();
    let held: { deps: ModuleDeps; effects: any } | undefined;
    const taker: ModuleRegistration = {
      name: 'gate_effects_caller',
      requiresPorts: [port],
      apiRouters: {
        '/gate-effects-caller': (deps) => {
          held = { deps, effects: deps.ports.get(port) };
          return Router();
        },
      },
    };
    const other = await reviewBench(h, { extraModules: [taker] });
    try {
      const system = createSystemContext(s.companyId, 'script');
      await expect(held!.deps.runInTransaction(system, (uow) => held!.effects.expenseApproved(uow, { submissionId: id, jobId: s.j1 }))).rejects.toMatchObject({
        name: 'HumanActorRequiredError',
      });
      expect(other.effects.calls).toHaveLength(0);
    } finally {
      other.close();
    }
    const provider = { name: 'financial_normalization', providesPorts: [bind(port, () => ({}) as never)] } as unknown as ModuleRegistration;
    const subscriber: ModuleRegistration = {
      name: 'gate_effects_subscriber',
      requiresPorts: [port],
      producesEvents: [{ type: 'GateEffectsAsked', jobRequired: false }],
      subscribers: (deps) => {
        deps.ports.get(port);
        return [];
      },
    };
    const modules = async (...extra: ModuleRegistration[]) => [...(await realModules({ requireApprovalEffects: true })), provider, ...extra];
    const control = await h.createTestWorker({ modules: await modules(), emailTransport: recordingEmail().transport });
    await control.stop();
    await expect(h.createTestWorker({ modules: await modules(subscriber), emailTransport: recordingEmail().transport })).rejects.toThrow(
      /human-only port "review_centre\.approvalEffects"/,
    );
  });
});

describe('G4-44, 48, 49 the command', () => {
  it.each([['the same PM twice', 'p1'], ['the PM and the CEO', 'c']] as const)(
    'G4-44: approved at once by %s: the second waits for the first, one approval, the port called once', async (_who, other) => {
      const sheet = await timesheet(h, s);
      const tokens = [await reviewTokenOf(app, t.p1, 'timesheets', sheet.id), await reviewTokenOf(app, t[other], 'timesheets', sheet.id)];
      const held = await holdThenCommit(h, 'SELECT 1 FROM review.submissions WHERE submission_id = $1 FOR NO KEY UPDATE', [sheet.id]);
      let answers;
      try {
        const one = start(approve(app, t.p1, 'timesheets', sheet.id, { reviewToken: tokens[0] }));
        await waitForLockWaiters(h, 1);
        const two = start(approve(app, t[other], 'timesheets', sheet.id, { reviewToken: tokens[1] }));
        await waitForLockWaiters(h, 2);
        const waiting = (await h.ownerQuery<{ pid: number; blockers: number[] }>(
          "SELECT pid, pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        )).rows;
        // One of the two waits behind the other, not only behind the held row.
        expect(waiting.some((a) => waiting.some((b) => a.blockers.includes(b.pid)))).toBe(true);
        expect(app.effects.of(sheet.id)).toHaveLength(0);
        await held.commit();
        answers = await Promise.all([one, two]);
      } finally {
        await held.release();
      }
      expect(answers.map((r) => [r.status, r.body.data?.status])).toEqual([[200, 'approved'], [200, 'approved']]);
      expect(app.effects.of(sheet.id)).toHaveLength(1);
      expect((await headerRow(h, sheet.id)).decided_by).toBe(s.pm1.userId);
      expect((await audit(sheet.id)).filter((e) => e.entry_type === 'timesheet_approved')).toHaveLength(1);
    });

  it('G4-44: an approval repeated after its job closed answers the row, with no call and nothing written', async () => {
    const { jobId, assignments } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const sheet = (await timesheet(h, s, { jobId, assignmentId: assignments[0]!, start: -29 * 86400 })).id;
    const spent = await sentExpense(app, t.w1, jobId);
    for (const [kind, id] of [['timesheets', sheet], ['expenses', spent]] as const) sent(await approveFresh(app, t.p1, kind, id), 200);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, jobId, next, s.ceo.userId);
    const calls = app.effects.calls.length;
    await still(h, s.companyId, async () => {
      for (const [kind, id] of [['timesheets', sheet], ['expenses', spent]] as const) {
        expect(sent(await approve(app, t.p1, kind, id, { reviewToken: ANY }), 200).status).toBe('approved');
      }
    });
    expect(app.effects.calls.length).toBe(calls);
  });

  it('G4-44: approved again with other inputs, and repeated by a PM barred by rule 4: no call, and the stored row', async () => {
    const sheet = await timesheet(h, s);
    const token = await reviewTokenOf(app, t.p1, 'timesheets', sheet.id);
    sent(await approve(app, t.p1, 'timesheets', sheet.id, { reviewToken: token }), 200);
    const billable = await cost({ billableToClient: true });
    sent(await approveFresh(app, t.c, 'expenses', billable), 200);
    const calls = app.effects.calls.length;
    await still(h, s.companyId, async () => {
      const again = { reviewToken: token, billableSeconds: 60, billableAdjustmentReason: 'Gate adjustment reason' };
      expect(sent(await approve(app, t.p1, 'timesheets', sheet.id, again), 200).status).toBe('approved');
      expect(sent(await approve(app, t.p1, 'expenses', billable, { reviewToken: ANY }), 200).status).toBe('approved');
    });
    expect(app.effects.calls.length).toBe(calls);
  });

  it('G4-48: billable above worked, zero, lower without a reason and a reason when equal are refused; a lower value changes the billable time alone, never the gross (D-47)', async () => {
    const sheet = await timesheet(h, s);
    const reviewToken = await reviewTokenOf(app, t.p1, 'timesheets', sheet.id);
    const reason = 'Gate adjustment reason';
    const send = (more: Body) => approve(app, t.p1, 'timesheets', sheet.id, { reviewToken, ...more });
    await still(h, s.companyId, async () => {
      refusal(await send({ billableSeconds: 3601, billableAdjustmentReason: reason }), 'BILLABLE_OUT_OF_RANGE');
      refusal(await send({ billableSeconds: 0, billableAdjustmentReason: reason }), 'VALIDATION_ERROR');
      refusal(await send({ billableSeconds: 1800 }), 'REASON_REQUIRED');
      refusal(await send({ billableSeconds: 3600, billableAdjustmentReason: reason }), 'VALIDATION_ERROR');
    });
    sent(await send({ billableSeconds: 1800, billableAdjustmentReason: reason }), 200);
    expect(await pricing(sheet.id)).toEqual({ billable: 1800, gross: '18.00' });
    expect(app.effects.of(sheet.id)[0]!.input).toMatchObject({ workedSeconds: 3600, billableSeconds: 1800, grossValue: '18.00', billableAdjustmentReason: reason });
    const entry = (await audit(sheet.id)).find((e) => e.entry_type === 'timesheet_billable_hours_adjusted')!;
    const said = JSON.stringify([entry.previous_value, entry.new_value]);
    for (const value of ['3600', '1800', reason]) expect(said).toContain(value);
    for (const value of ['gross', '18.00', '9.00']) expect(said.toLowerCase()).not.toContain(value);
  });

  it('G4-49: 25.00 needs no receipt; 25.01 needs a reason, which is audited; a reason where none is needed is 400', async () => {
    const reason = 'Gate receipt reason';
    const send = async (id: string, more: Body = {}) => approve(app, t.p1, 'expenses', id, { reviewToken: await reviewTokenOf(app, t.p1, 'expenses', id), ...more });
    const small = await cost({ amount: '25.00' });
    const dear = await cost({ amount: '25.01' });
    const receipt = file(100, 'image/jpeg');
    const photographed = await cost({ amount: '30.00', receipt });
    const to = sent(await post(app.gate, t.w1, `/me/files/${receipt.fileId}/upload`), 200);
    const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(97)]);
    expect((await request(app.gate.app).put(to.url).set('Content-Type', 'application/octet-stream').send(bytes)).status).toBe(204);
    sent(await post(app.gate, t.w1, `/me/files/${receipt.fileId}/confirm`), 200);
    for (const id of [small, photographed, dear]) await reviewTokenOf(app, t.p1, 'expenses', id);
    await still(h, s.companyId, async () => {
      for (const id of [small, photographed]) expect((await send(id, { receiptOverrideReason: reason })).body.error?.code).toBe('VALIDATION_ERROR');
      refusal(await send(dear), 'RECEIPT_REASON_REQUIRED');
    });
    for (const id of [small, photographed]) sent(await send(id), 200);
    sent(await send(dear, { receiptOverrideReason: reason }), 200);
    expect(app.effects.of(photographed)[0]!.input.receiptFileId).toBe(receipt.fileId);
    const entry = (await audit(dear)).find((e) => e.entry_type === 'expense_receipt_override')!;
    expect(JSON.stringify(entry.new_value)).toContain(reason);
    expect((await audit(small)).map((e) => e.entry_type)).not.toContain('expense_receipt_override');
  });
});

describe('G4-49 a receipt that never arrived', () => {
  it('G4-49: declared and not uploaded, above 25.00: a reason is required, and the port gets no receipt', async () => {
    const id = await cost({ amount: '30.00', receipt: file(100, 'image/jpeg') });
    const reviewToken = await reviewTokenOf(app, t.p1, 'expenses', id);
    await still(h, s.companyId, async () => refusal(await approve(app, t.p1, 'expenses', id, { reviewToken }), 'RECEIPT_REASON_REQUIRED'));
    sent(await approve(app, t.p1, 'expenses', id, { reviewToken, receiptOverrideReason: 'Gate receipt reason' }), 200);
    const { input } = app.effects.of(id)[0]!;
    expect([input.receiptFileId ?? null, input.receiptOverrideReason]).toEqual([null, 'Gate receipt reason']);
  });
});

describe('G4-77 a removal and a return', () => {
  it('G4-77: hours typed after a removal and a new assignment are priced at the job rate, and the PM approves them', async () => {
    const g = app.gate as unknown as Gate32;
    sent(await call(g, 'post', `/jobs/${s.j1}/assignments/${s.assignments.w2j1}/rate`, t.c, { rate: '27.00' }), 200);
    sent(await call(g, 'post', `/jobs/${s.j1}/assignments/${s.assignments.w2j1}/remove`, t.p1, {}), 200);
    sent(await call(g, 'post', `/jobs/${s.j1}/assignments`, t.p1, { workerId: s.worker2.userId }), 201);
    // Hours that end after the rate was set: an earlier end keeps the rate of its own moment (Phase 3 G3-87).
    const startedAt = await msIso(h, 0);
    await new Promise((done) => setTimeout(done, 1500));
    const body = await handBody(h, s.worker2.userId, { startedAt, endedAt: await msIso(h, 0) });
    expect((await hand(g, t.p1, s.j1, body)).status).toBe(201);
    const [row] = await submissionsOf(h, s.companyId, body.shiftId as string);
    expect(row!.rate).toBe('27.00');
    sent(await approveFresh(app, t.p1, 'timesheets', row!.header.submission_id), 200);
  });
});

describe('G4-79, 84 to 86 the port\'s answer', () => {
  /** 500, nothing written, and the item still pending. */
  const fault = async (kind: Kind, id: string, plan: (answer: any, input: any) => unknown, more: Body = {}) => {
    // Opened before the comparison begins: the first open is a write.
    const reviewToken = await reviewTokenOf(app, t.p1, kind, id);
    await still(h, s.companyId, async () => {
      app.effects.plan.set(id, plan);
      expect((await approve(app, t.p1, kind, id, { reviewToken, ...more })).status).toBe(500);
      app.effects.plan.delete(id);
      expect((await headerRow(h, id)).status).toBe('pending_review');
    });
  };

  it('G4-79: too few records are a fault for each type; a report without lines may answer none', async () => {
    const sheet = (await timesheet(h, s)).id;
    await fault('timesheets', sheet, () => []);
    const plain = await cost();
    await fault('expenses', plain, () => []);
    const two = await written(lines());
    await fault('reports', two, (a) => ({ ...a, records: a.records.slice(1) }));
    const billable = await cost({ billableToClient: true });
    const reviewToken = await reviewTokenOf(app, t.c, 'expenses', billable);
    app.effects.plan.set(billable, (a: any) => a.slice(0, 1));
    await still(h, s.companyId, async () => expect((await approve(app, t.c, 'expenses', billable, { reviewToken })).status).toBe(500));
    const none = await written();
    const res = sent(await approveFresh(app, t.p1, 'reports', none), 200);
    expect(res.applied).toEqual({ stockLines: [], equipmentLines: [] });
  });

  it('G4-86: `applied` with a line missing, twice, one too many, an override ignored or a number for an amount is a fault', async () => {
    const id = await written(lines());
    const stock = (change: (l: any[]) => unknown[]) => (a: any) => ({ ...a, applied: { ...a.applied, stockLines: change(a.applied.stockLines) } });
    await fault('reports', id, stock(() => []));
    await fault('reports', id, stock((l) => [l[0], l[0]]));
    await fault('reports', id, stock((l) => [l[0], { ...l[0], lineNo: 2 }]));
    await fault('reports', id, stock((l) => [{ ...l[0], unitCost: 4321.99 }]));
    await fault('reports', id, stock((l) => [{ ...l[0], locationId: randomUUID() }]), { stockLocations: [{ lineNo: 1, locationId: randomUUID() }] });
    await fault('reports', id, (a) => ({ ...a, applied: { ...a.applied, equipmentLines: [] } }));
  });

  it('G4-84: an override reaches the port and the audit; a refusal is its 422, any other 4xx or error a 500, each leaving the row pending', async () => {
    const id = await written(lines());
    const reviewToken = await reviewTokenOf(app, t.p1, 'reports', id);
    const chosen = randomUUID();
    const send = (locationId: string, lineNo = 1) => approve(app, t.p1, 'reports', id, { reviewToken, stockLocations: [{ lineNo, locationId }] });
    await still(h, s.companyId, async () => {
      const twice = { reviewToken, stockLocations: [{ lineNo: 1, locationId: chosen }, { lineNo: 1, locationId: chosen }] };
      refusal(await approve(app, t.p1, 'reports', id, twice), 'VALIDATION_ERROR');
      refusal(await send(chosen, 9), 'VALIDATION_ERROR');
    });
    const Refused = await reviewExport<new (code: string, lineNos?: number[]) => Error>('ApprovalRefused');
    const thrown: Array<[number, () => unknown]> = [
      [422, () => new Refused('LOCATION_NOT_AVAILABLE', [1])],
      [500, () => new AppError('GATE_OTHER', 409, 'Gate conflict')],
      [500, () => z.string().safeParse(1).error],
      [500, () => new Error('gate: plain')],
    ];
    for (const [status, make] of thrown) {
      app.effects.plan.set(id, () => {
        throw make();
      });
      await still(h, s.companyId, async () => {
        const res = await send(chosen);
        expect(res.status).toBe(status);
        if (status === 422) expect([res.body.error.code, res.body.error.details]).toEqual(['LOCATION_NOT_AVAILABLE', { lineNos: [1] }]);
      });
    }
    app.effects.plan.delete(id);
    const other = randomUUID();
    sent(await send(other), 200);
    expect(app.effects.of(id).at(-1)!.input.stockLines[0].locationId).toBe(other);
    const entry = (await audit(id)).find((e) => e.entry_type === 'report_approved')!;
    expect(JSON.stringify(entry.new_value)).toContain(other);
  });

  it('G4-85: `applied` is in the first answer alone: not in a repeat, a read, a worker route, an event, the audit or a log', async () => {
    const id = await written(lines());
    const reviewToken = await reviewTokenOf(app, t.p1, 'reports', id);
    const first = sent(await approve(app, t.p1, 'reports', id, { reviewToken }), 200);
    expect(JSON.stringify(first.applied)).toMatch(/4321\.99.*8765\.43/);
    expect(JSON.stringify(first.applied)).toContain('GBP');
    const again = sent(await approve(app, t.p1, 'reports', id, { reviewToken }), 200);
    expect(again.applied).toBeNull();
    const elsewhere = [
      again,
      sent(await view(app, t.c, 'reports', id), 200),
      (await get(app.gate, t.c, '/submissions')).body,
      (await get(app.gate, t.w1, '/me/submissions')).body,
      (await get(app.gate, t.w1, `/me/submissions/${id}`)).body,
      await events(id),
      await audit(id),
      h.logs.raw(),
    ];
    for (const where of elsewhere) expect(JSON.stringify(where)).not.toMatch(/4321\.99|8765\.43/);
  });
});

describe('G4-81 a timesheet\'s detail and the shift\'s first hours', () => {
  /** Section 7: `Summary`, the common detail and the timesheet's own. `corrections` and `correctionCount` are M3e's. */
  const FIELDS = [
    'submissionId', 'type', 'job', 'submitter', 'enteredFor', 'submittedAt', 'status', 'requiresCeo', 'arrivedLate', 'opened', 'isCorrection',
    'isDirect', 'decidedAt', 'decidedBy', 'openRequired', 'canDecide', 'canApprove', 'canReenter', 'reviewToken', 'openedBy', 'capturedAt', 'offlineQueued',
    'flags', 'rejectionReason', 'chain', 'chainHasHidden', 'shiftId', 'startedAt', 'endedAt', 'breakMinutes', 'workedSeconds', 'notes',
    'pmClosed', 'pmClosedBy', 'pmCloseReason', 'recordedBy', 'startReceivedAt', 'endReceivedAt', 'pricing', 'heldShiftId', 'firstHours',
  ].sort();
  const read = async (id: string) => sent(await open(app, t.p1, 'timesheets', id), 200);
  const fields = (data: Body) => Object.keys(data).filter((key) => key !== 'corrections' && key !== 'correctionCount').sort();
  const again = async (shiftId: string, ref: string | undefined, workedSeconds: number, breakMinutes: number) => {
    const body = {
      submissionId: randomUUID(), shiftId, ...(ref === undefined ? {} : { rejectedSubmissionRef: ref }), workedSeconds, breakMinutes, offlineQueued: false,
    };
    sent(await post(app.gate, t.w1, '/me/timesheets', body));
    return body.submissionId;
  };

  it('G4-81: the first timesheet has exactly these fields and no `firstHours`; a second correction carries the first\'s, not its predecessor\'s', async () => {
    const sheet = await timesheet(h, s);
    const first = await read(sheet.id);
    expect([fields(first), first.firstHours]).toEqual([FIELDS, null]);
    sent(await reject(app, t.c, 'timesheets', sheet.id), 200);
    const second = await again(sheet.shift.shiftId, sheet.id, 3000, 5);
    sent(await reject(app, t.c, 'timesheets', second), 200);
    const third = await read(await again(sheet.shift.shiftId, second, 2400, 10));
    expect([fields(third), third.firstHours]).toEqual([FIELDS, { submissionId: sheet.id, workedSeconds: 3600, breakMinutes: 0 }]);
  });

  it('G4-81: hours withdrawn unopened and sent again without a reference: only `firstHours` names the earlier entry', async () => {
    const sheet = await timesheet(h, s, { seconds: 7200, breakMinutes: 60, timesheet: { worked_seconds: 3600 }, pricing: { worked_seconds: 3600, billable_seconds: 3600, gross_value: '18.00' } });
    sent(await withdraw(app, t.w1, sheet.id), 200);
    const data = await read(await again(sheet.shift.shiftId, undefined, 7200, 0));
    expect(data.firstHours).toEqual({ submissionId: sheet.id, workedSeconds: 3600, breakMinutes: 60 });
    expect(JSON.stringify({ ...data, firstHours: null })).not.toContain(sheet.id);
  });
});

describe('G4-108 what the review token holds of another cost', () => {
  /** No receipt is asked for at these amounts, so no other flag stands beside the one under test. */
  const on = (day: string, amount: string, token = t.w1) => sentExpense(app, token, s.j1, { dateIncurred: day, amount });
  const detail = async (id: string) => sent(await view(app, t.p1, 'expenses', id), 200);

  it('G4-108: the twin approved after the read makes the token stale; read again it shows approved and its token approves', async () => {
    const day = ownDate();
    const b = await on(day, '20.00');
    const a = await on(day, '20.00', await tokenFor(h, s.worker2));
    const tokenWith = (status: string) => reviewToken(b, s.pm1.userId, [], [{ code: 'same_cost_other_sender', rows: [{ id: a, status }] }]);
    const old = await reviewTokenOf(app, t.p1, 'expenses', b);
    expect(old).toBe(tokenWith('pending_review'));
    sent(await approveFresh(app, t.p1, 'expenses', a), 200);
    await still(h, s.companyId, async () => refusal(await approve(app, t.p1, 'expenses', b, { reviewToken: old }), 'CONTENT_CHANGED'));
    const read = await detail(b);
    expect(read.flags.find((f: any) => f.code === 'same_cost_other_sender').rows.map((r: any) => [r.submissionId, r.status])).toEqual([[a, 'approved']]);
    expect(read.reviewToken).toBe(tokenWith('approved'));
    sent(await approve(app, t.p1, 'expenses', b, { reviewToken: read.reviewToken }), 200);
  });

  it('G4-108: the state of the same sender\'s other cost of that day changes no token', async () => {
    const day = ownDate();
    const first = await on(day, '10.00');
    const second = await on(day, '11.00');
    const old = await reviewTokenOf(app, t.p1, 'expenses', first);
    expect(old).toBe(reviewToken(first, s.pm1.userId, [], [{ code: 'same_day_expenses', ids: [second] }]));
    sent(await approveFresh(app, t.p1, 'expenses', second), 200);
    expect((await detail(first)).reviewToken).toBe(old);
    sent(await approve(app, t.p1, 'expenses', first, { reviewToken: old }), 200);
  });
});
