/**
 * G4-17 and G4-120: who may call the port, what start-up requires, and late hours with no effects provider. Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.7 (late hours), 4.8 and 9.3. Jobs M1b and M1c. G4-17's second half
 * replaces Phase 3's G3-59.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bind, type ModuleDeps, type ModuleRegistration } from '../../../platform/index.ts';
import { createSystemContext } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { at, reviewApp, reviewGate, reviewModules, seedScene, signIn, type Scene } from '../../support/phase4/app.ts';
import { operationalPorts } from '../../support/phase4/seams.ts';
import { endedShift, reviewState, submissionsOf } from '../../support/phase4/seeds.ts';
import { operationalState } from '../../support/phase3/part-1.ts';
import { moveJob, seedAssignment, seedJob } from '../../support/phase3/part-2.ts';
import { decide, refused33, seedHeld, seedShift, stored, worker } from '../../support/phase3/shifts.ts';

let h: Harness;
let s: Scene;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
});
afterAll(async () => {
  await h?.close();
});

/** A test-owned module that takes both ports in its router factory: ports resolve only during start-up. */
async function caller() {
  const ports = await operationalPorts();
  const take = (deps: ModuleDeps) => ({ deps, shiftEnded: deps.ports.get(ports.shiftEnded), pending: deps.ports.get(ports.pending) });
  let taken: ReturnType<typeof take> | undefined;
  const module: ModuleRegistration = {
    name: 'gate_shift_caller',
    requiresPorts: [ports.shiftEnded, ports.pending],
    apiRouters: {
      '/__caller': (deps) => {
        taken = take(deps);
        return Router();
      },
    },
  };
  return { module, taken: () => taken! };
}

/** The argument of the port for an ended shift that has no timesheet yet (Phase 3 §4.9). */
const inputOf = (shift: Awaited<ReturnType<typeof endedShift>>) => ({
  shiftId: shift.shiftId, jobId: shift.jobId, assignmentId: shift.assignmentId, assignedAt: new Date(at(s, -86400)), workerId: shift.workerId,
  startedAt: new Date(shift.startedAt), endedAt: new Date(shift.endedAt), breakMinutes: 0, notes: null, deviceId: null, offlineQueued: false,
  startReceivedAt: new Date(), endReceivedAt: new Date(), pmClosed: false, pmClosedBy: null, pmCloseReason: null, recordedBy: shift.workerId,
  removedAt: null, rate: '18.00', rateCurrency: 'GBP', rateSource: 'worker_profile', rateSetBy: s.ceo.userId, lateAcceptance: null,
});

describe('G4-17 only a person calls the port', () => {
  it('G4-17: a system unit is refused by both ports, and nothing is written', async () => {
    const c = await caller();
    await reviewApp(h, { extraModules: [c.module] });
    const { deps, shiftEnded, pending } = c.taken();
    const shift = await endedShift(h, s);
    const system = createSystemContext(s.companyId, 'script');
    const before = await reviewState(h, s.companyId);
    const calls: Array<[string, (uow: unknown) => Promise<unknown>]> = [
      ['onShiftEnded', (uow) => shiftEnded.onShiftEnded(uow, inputOf(shift))],
      ['countForJob', (uow) => pending.countForJob(uow, s.j1)],
      ['lossesForJob', (uow) => pending.lossesForJob(uow, s.j1)],
      ['unacknowledgedSeriousIssues', (uow) => pending.unacknowledgedSeriousIssues(uow, s.j1)],
    ];
    for (const [name, call] of calls) {
      await expect(deps.runInTransaction(system, call), name).rejects.toMatchObject({ name: 'HumanActorRequiredError' });
    }
    expect(await reviewState(h, s.companyId)).toEqual(before);

    // The control: the same calls in a person's unit reach the module.
    const person = h.userContext({ role: 'ceo', companyId: s.companyId, userId: s.ceo.userId });
    await expect(deps.runInTransaction(person, (uow) => pending.countForJob(uow, s.j2))).resolves.toEqual({ timesheet: 0, report: 0, expense: 0 });
    const id = await deps.runInTransaction(person, (uow) => shiftEnded.onShiftEnded(uow, inputOf(shift)));
    expect((await submissionsOf(h, s.companyId, shift.shiftId)).map((r) => r.header.submission_id)).toEqual([id]);
  });

  it('G4-17: a subscriber cannot hold the port: the worker refuses to hand it over, by name', async () => {
    const ports = await operationalPorts();
    const modules = await reviewModules();
    const control = await h.createTestWorker({ modules: modules(), emailTransport: recordingEmail().transport });
    await control.stop();
    for (const token of [ports.shiftEnded, ports.pending]) {
      const taker: ModuleRegistration = {
        name: 'gate_shift_subscriber',
        requiresPorts: [token],
        producesEvents: [{ type: 'GateShiftAsked', jobRequired: false }],
        subscribers: (deps) => {
          deps.ports.get(token as never);
          return [];
        },
      };
      await expect(h.createTestWorker({ modules: [...modules(), taker], emailTransport: recordingEmail().transport })).rejects.toThrow(
        new RegExp(`human-only port "${token.name}"`),
      );
    }
  });
});

describe('G4-17 start-up requires the Review Centre', () => {
  it('G4-17: operationalModule with no Review Centre is refused, naming a port', async () => {
    await expect(reviewApp(h, { review: false })).rejects.toThrow(/operational\.(shiftEnded|pendingSubmissions)/);
  });

  it.each(['shiftEnded', 'pending'] as const)('G4-17: with every port but %s provided, start-up names that one', async (missing) => {
    const ports = await operationalPorts();
    const given = missing === 'shiftEnded' ? ports.pending : ports.shiftEnded;
    const other: ModuleRegistration = { name: 'gate_half_review', providesPorts: [bind(given as never, () => ({}) as never)] };
    const name = ports[missing].name;
    await expect(reviewApp(h, { review: false, extraModules: [other] })).rejects.toThrow(new RegExp(name.replace('.', '\\.')));
  });
});

describe('G4-120 late hours with no effects provider', () => {
  it('G4-120: the port itself, called with lateAcceptance by a CEO on a closed job, answers 503 and writes nothing', async () => {
    const c = await caller();
    await reviewApp(h, { extraModules: [c.module] });
    const { deps, shiftEnded } = c.taken();
    const jobId = await seedJob(h, s.companyId, { clientId: s.clientId, siteId: s.siteId, createdBy: s.ceo.userId, assignedPmId: s.pm1.userId, status: 'draft' });
    const assignmentId = await seedAssignment(h, s.companyId, jobId, s.worker1.userId, s.ceo.userId, { assignedAt: at(s, -86400) });
    for (const status of ['scheduled', 'active'] as const) await moveJob(h, s.companyId, jobId, status, s.ceo.userId);
    // The shift row is written first, as Operational does it (4.8).
    const made = { companyId: s.companyId, jobId, workerId: s.worker1.userId, assignmentId, startedAt: at(s, 700_000), endedAt: at(s, 703_600) };
    const shift = { ...made, shiftId: await seedShift(h, made) };
    for (const status of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, jobId, status, s.ceo.userId);
    const input = { ...inputOf(shift), lateAcceptance: { heldShiftId: shift.shiftId, acceptedBy: s.ceo.userId, acceptedAt: new Date(), confirmedOverlaps: [] } };
    const person = h.userContext({ role: 'ceo', companyId: s.companyId, userId: s.ceo.userId });
    const before = await reviewState(h, s.companyId);
    await expect(deps.runInTransaction(person, (uow) => shiftEnded.onShiftEnded(uow, input))).rejects.toMatchObject({
      code: 'APPROVAL_UNAVAILABLE', status: 503,
    });
    expect(await reviewState(h, s.companyId)).toEqual(before);
  });

  it('G4-120: accepting answers 503 APPROVAL_UNAVAILABLE, the record stays held, and nothing is written', async () => {
    const g: Gate = await reviewGate(h);
    const [ceo, sender] = await signIn(g, [s.ceo, s.worker1]);

    // The control: on this app an ordinary shift end makes a timesheet, so the Review Centre is the port behind it.
    const normal = { shiftId: randomUUID(), jobId: s.j1, startedAt: at(s, 500_000), endedAt: at(s, 503_600), breakMinutes: 0, offlineQueued: false };
    expect((await worker.start(g, sender!, normal)).status).toBeLessThan(300);
    expect((await submissionsOf(h, s.companyId, normal.shiftId)).length).toBe(1);

    const jobId = await seedJob(h, s.companyId, { clientId: s.clientId, siteId: s.siteId, createdBy: s.ceo.userId, assignedPmId: s.pm1.userId, status: 'draft' });
    const assignmentId = await seedAssignment(h, s.companyId, jobId, s.worker1.userId, s.ceo.userId, { assignedAt: at(s, -86400) });
    for (const status of ['scheduled', 'active', 'pending_closure', 'closed'] as const) await moveJob(h, s.companyId, jobId, status, s.ceo.userId);
    const shiftId = await seedHeld(h, {
      companyId: s.companyId, jobId, workerId: s.worker1.userId, assignmentId, startedAt: at(s, 600_000), endedAt: at(s, 603_600),
    });

    const before = { operational: await operationalState(h, s.companyId), review: await reviewState(h, s.companyId) };
    refused33(await decide(g, ceo!, shiftId, 'accept'), 'APPROVAL_UNAVAILABLE');
    expect({ operational: await operationalState(h, s.companyId), review: await reviewState(h, s.companyId) }).toEqual(before);
    expect((await stored(h, 'held_shifts', s.companyId, shiftId))?.status).toBe('held');
    expect(await stored(h, 'shifts', s.companyId, shiftId)).toBeUndefined();
  });
});
