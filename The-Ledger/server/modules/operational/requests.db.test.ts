import { describe, expect, it } from "vitest";
import { SENT_LIST_MAX } from "./application/inputs";
import { createJobClosureProvider } from "./dependencies";
import { createOperationalModule, jobClosurePort } from "./index";
import { rateRepository } from "./infrastructure/rate-repository";
import { jobWorld, on } from "./jobs-fixture.test";
import { operationalHarness, refusal, uuid, type Person } from "./use-case-harness.test";
import { changeJobPm, cancelJob, getJob } from "./application/job-service";
import type { PendingSubmissions } from "./application/ports";
import { createRequestUseCases } from "./application/request-service";
import { createWorkerRateUseCases } from "./application/worker-rate-service";
import { createWorkerViews } from "./application/worker-view";
import { UNFINISHED_KINDS, type Loss, type PendingCounts, type UnfinishedItem } from "./domain/job";

// UC3-23, 28 and 40 to 43, with the races of §4.13, against the real database.

const h = operationalHarness();
const w = jobWorld(h);
type Company = Awaited<ReturnType<typeof w.company>>;

const review = {
  losses: [] as Loss[],
  issues: [] as string[],
  pending: { timesheet: 0, report: 0, expense: 0 } as PendingCounts,
  failing: false,
  failingIssues: false,
};
const pendingSubmissions: PendingSubmissions = {
  async countForJob() {
    return review.pending;
  },
  async lossesForJob() {
    if (review.failing) throw new Error("planted port failure");
    return review.losses;
  },
  async unacknowledgedSeriousIssues() {
    if (review.failingIssues) throw new Error("planted port failure");
    return review.issues;
  },
};
const limited: string[] = [];
const deps = () => ({ ...h.deps(), pendingSubmissions });
const requests = () => createRequestUseCases(deps(), rateRepository, (userId) => limited.push(userId));

/** Each on its own day, so that one worker on two of them does not clash. */
let day = 0;
/** A scheduled job of the PM's with the first worker on it. */
async function scene(c: Company, ...statuses: Parameters<typeof w.force>[1][]) {
  review.losses = [];
  review.issues = [];
  review.pending = { timesheet: 0, report: 0, expense: 0 };
  review.failing = false;
  review.failingIssues = false;
  const jobId = await w.job(c, { scheduledDate: on((day += 1)) });
  await w.assign(c.pm, jobId, c.worker.userId);
  await w.force(jobId, "scheduled", ...statuses);
  return jobId;
}

const ask = (c: Company, jobId: string, more: Record<string, unknown> = {}) => ({
  requestId: uuid(),
  kind: "normal",
  jobId,
  workerId: c.worker.userId,
  amount: "8822.22",
  ...more,
});
const askRate = (who: Person, sent: unknown) => requests().createRateRequest(h.as(who), sent);
const askCancel = (who: Person, jobId: string, requestId = uuid(), reason = "Client pulled out") =>
  requests().createCancellationRequest(h.as(who), { requestId, jobId, reason });
const seen = async (c: Company, requestId: string) => (await requests().getRateRequest(h.as(c.ceo), requestId)).current!;
/** The body an approval sends for what the CEO was just shown. */
async function shown(c: Company, sent: { requestId: string; kind: unknown }) {
  const current = await seen(c, sent.requestId);
  return {
    normalRateId: current.normalRateId,
    ...(sent.kind === "special" ? { specialRateRowId: current.specialRateRowId } : {}),
  };
}

const state = async (c: Company) => {
  const tables = [];
  for (const table of ["jobs", "worker_rates", "job_worker_rates", "rate_requests", "cancellation_requests"]) {
    tables.push(await h.owner(`SELECT * FROM operational.${table} WHERE company_id = $1 ORDER BY 1, 2`, [c.companyId]));
  }
  return { tables, audit: h.audit(c.companyId).length, events: h.events(c.companyId).length };
};
async function unchanged(c: Company, expected: string, work: () => Promise<unknown>) {
  const before = await state(c);
  expect(await refusal(work())).toBe(expected);
  expect(await state(c)).toEqual(before);
}
const entries = (c: Company, sourceObjectId: string) =>
  h.audit(c.companyId).filter((entry) => entry.sourceObjectId === sourceObjectId);

describe("asking for a rate", () => {
  it("writes a pending request and one entry; a repeat, another's id and a second are told apart", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const sent = ask(c, jobId, { note: "Night work" });
    const made = await askRate(c.pm, sent);
    expect(made).toMatchObject({
      created: true,
      request: { requestId: sent.requestId, status: "pending", amount: "8822.22", currency: "GBP", blocker: null },
    });
    expect(entries(c, sent.requestId).map((e) => [e.entryType, e.jobId, e.newValue])).toEqual([
      [
        "rate_requested",
        jobId,
        { kind: "normal", workerId: c.worker.userId, amount: "8822.22", currency: "GBP", status: "pending" },
      ],
    ]);

    const before = await state(c);
    expect((await askRate(c.pm, sent)).created).toBe(false);
    expect(await state(c)).toEqual(before);
    await unchanged(c, "ID_IN_USE", () => askRate(c.pm, { ...sent, workerId: c.worker2.userId }));
    await unchanged(c, "ID_IN_USE", () => askRate(c.otherPm, sent));
    await unchanged(c, "REQUEST_PENDING", () => askRate(c.pm, ask(c, jobId)));
    // The same id for another of their own targets is in use, though that target has one pending.
    const special = ask(c, jobId, { kind: "special" });
    await askRate(c.pm, special);
    await unchanged(c, "ID_IN_USE", () => askRate(c.pm, { ...special, requestId: sent.requestId }));
  });

  it("is refused for a job or worker it cannot be asked about, and for one's own pay", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    await unchanged(c, "FORBIDDEN", () => askRate(c.otherPm, ask(c, jobId)));
    await unchanged(c, "NOT_FOUND", () => askRate(c.pm, ask(c, uuid())));
    await unchanged(c, "NOT_FOUND", () => askRate(c.pm, ask(c, jobId, { workerId: uuid() })));
    await unchanged(c, "NOT_ASSIGNED", () => askRate(c.pm, ask(c, jobId, { workerId: c.worker2.userId })));
    await unchanged(c, "OWN_PAY", () => askRate(c.pm, ask(c, jobId, { workerId: c.pm.userId })));
    await unchanged(c, "InvalidValueError amount out_of_range", () => askRate(c.pm, ask(c, jobId, { amount: "0" })));
    await unchanged(c, "FORBIDDEN", () => askRate(c.ceo, ask(c, jobId)));
    await w.force(jobId, "active", "pending_closure", "closed");
    await unchanged(c, "JOB_NOT_OPEN", () => askRate(c.pm, ask(c, jobId)));
  });

  it("answers a repeat after the job has moved to another PM", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const sent = ask(c, jobId);
    await askRate(c.pm, sent);
    await changeJobPm(h.deps(), h.as(c.ceo), jobId, { assignedPmId: c.otherPm.userId });
    expect(await askRate(c.pm, sent)).toMatchObject({ created: false, request: { blocker: "requester_not_manager" } });
  });
});

describe("approving a rate", () => {
  it("writes a base rate as the CEO and ties it to the request", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const sent = ask(c, jobId);
    await askRate(c.pm, sent);
    const body = await shown(c, sent);
    const view = await requests().approveRateRequest(h.as(c.ceo), sent.requestId, { ...body, note: "Agreed" });
    expect(view).toMatchObject({ status: "approved", decisionNote: "Agreed", decidedBy: { userId: c.ceo.userId } });
    const current = await seen(c, sent.requestId);
    expect(current.normalRate).toBe("8822.22");
    const [approval] = entries(c, sent.requestId).filter((e) => e.entryType === "rate_request_approved");
    expect([approval!.metadata, approval!.previousValue]).toEqual([{ rateId: current.normalRateId }, { status: "pending" }]);
    expect(entries(c, sent.requestId)[0]).not.toHaveProperty("previousValue");
    const rate = entries(c, c.worker.userId).at(-1)!;
    expect([rate.entryType, rate.metadata, rate.previousValue]).toEqual([
      "worker_rate_changed",
      { rateRequestId: sent.requestId },
      { rate: "7391.17", currency: "GBP" },
    ]);
    // The same decision again, with what is no longer current, answers the row.
    const before = await state(c);
    expect((await requests().approveRateRequest(h.as(c.ceo), sent.requestId, body)).status).toBe("approved");
    expect(await state(c)).toEqual(before);
    await unchanged(c, "REQUEST_NOT_PENDING", () =>
      requests().endRateRequest(h.as(c.ceo), sent.requestId, "declined", {}),
    );
  });

  it("writes a special rate, even one equal to the base rate; an amount in force writes none", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const special = ask(c, jobId, { kind: "special", amount: "7391.17" });
    await askRate(c.pm, special);
    await requests().approveRateRequest(h.as(c.ceo), special.requestId, await shown(c, special));
    expect((await seen(c, special.requestId)).specialRate).toBe("7391.17");
    const written = h.audit(c.companyId).filter((e) => e.entryType === "job_assignment_rate_changed");
    expect(written.map((e) => e.metadata)).toMatchObject([{ rateRequestId: special.requestId }]);

    const same = ask(c, jobId, { amount: "7391.17" });
    await askRate(c.pm, same);
    const rows = (await state(c)).tables[1];
    await requests().approveRateRequest(h.as(c.ceo), same.requestId, await shown(c, same));
    expect((await state(c)).tables[1]).toEqual(rows);
    const [linked] = await h.owner<{ rate_id: string | null }>(
      "SELECT rate_id FROM operational.rate_requests WHERE request_id = $1",
      [same.requestId],
    );
    expect(linked!.rate_id).toBe((await seen(c, same.requestId)).normalRateId);
  });

  it("is refused when what was shown has changed, is missing or is of the wrong kind", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const sent = ask(c, jobId, { kind: "special" });
    await askRate(c.pm, sent);
    const body = await shown(c, sent);
    const approve = (input: unknown) => () => requests().approveRateRequest(h.as(c.ceo), sent.requestId, input);
    await unchanged(c, "InvalidValueError specialRateRowId type", approve({ normalRateId: body.normalRateId }));
    await unchanged(c, "RATE_CHANGED", approve({ ...body, specialRateRowId: uuid() }));
    await unchanged(c, "RATE_CHANGED", approve({ ...body, normalRateId: uuid() }));
    await unchanged(c, "FORBIDDEN", () => requests().approveRateRequest(h.as(c.pm), sent.requestId, body));
    await unchanged(c, "NOT_FOUND", () => requests().approveRateRequest(h.as(c.ceo), uuid(), body));
    const normal = ask(c, jobId);
    await askRate(c.pm, normal);
    await unchanged(c, "InvalidValueError specialRateRowId type", () =>
      requests().approveRateRequest(h.as(c.ceo), normal.requestId, { ...body, specialRateRowId: null }),
    );
  });

  it("shows a blocked request, refuses to approve it and lets it be declined", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const sent = ask(c, jobId);
    await askRate(c.pm, sent);
    const body = await shown(c, sent);
    await h.owner("UPDATE operational.job_assignments SET removed_at = now(), removed_by = $2, items_until = now() WHERE job_id = $1", [
      jobId,
      c.ceo.userId,
    ]);
    const page = await requests().listRateRequests(h.as(c.ceo), { status: "pending" });
    expect(page.data.map((r) => r.blocker)).toEqual(["worker_removed"]);
    await unchanged(c, "REQUEST_BLOCKED", () =>
      requests().approveRateRequest(h.as(c.ceo), sent.requestId, body),
    );
    expect(await requests().endRateRequest(h.as(c.ceo), sent.requestId, "declined", { note: "Gone" })).toMatchObject({
      status: "declined",
      blocker: null,
    });
  });

  it("leaves nothing when the audit fails", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const sent = ask(c, jobId);
    await askRate(c.pm, sent);
    const body = await shown(c, sent);
    h.state.failing = "audit";
    try {
      await unchanged(c, "Error", () => requests().approveRateRequest(h.as(c.ceo), sent.requestId, body));
    } finally {
      h.state.failing = undefined;
    }
  });
});

describe("asking to cancel a job, and the decision", () => {
  it("asks about an active job or one with losses; says when there is no need or no way", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    await unchanged(c, "REQUEST_NOT_NEEDED", () => askCancel(c.pm, jobId));
    await unchanged(c, "FORBIDDEN", () => askCancel(c.otherPm, jobId));
    // A problem is no loss: the PM can acknowledge it and cancel their own draft (§4.13).
    const draft = await w.job(c, { scheduledDate: on((day += 1)) });
    review.issues = [uuid()];
    await unchanged(c, "REQUEST_NOT_NEEDED", () => askCancel(c.pm, draft));
    review.issues = [];
    review.losses = [{ submissionId: uuid(), type: "report" }];
    const id = uuid();
    expect((await askCancel(c.pm, jobId, id)).created).toBe(true);
    expect((await askCancel(c.pm, jobId, id)).created).toBe(false);
    await unchanged(c, "REQUEST_PENDING", () => askCancel(c.pm, jobId));
    const other = await scene(c, "active");
    await unchanged(c, "ID_IN_USE", () => askCancel(c.pm, other, id));
    await unchanged(c, "ID_IN_USE", () => askCancel(c.otherPm, jobId, id));
    await w.force(other, "pending_closure");
    await unchanged(c, "INVALID_TRANSITION", () => askCancel(c.pm, other));
  });

  it("cancels as the CEO only once every present loss is named, and keeps the request pending until then", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    const id = uuid();
    await askCancel(c.pm, jobId, id, "Asked reason");
    const loss = { submissionId: uuid(), type: "expense" };
    review.losses = [loss];
    const approve = (input: unknown) => () => requests().approveCancellationRequest(h.as(c.ceo), id, input);
    await unchanged(c, "UNRESOLVED_LOSSES", approve({}));
    review.pending = { timesheet: 0, report: 1, expense: 0 };
    await unchanged(c, "PENDING_SUBMISSIONS", approve({ acknowledgedLosses: [loss.submissionId] }));
    review.pending = { timesheet: 0, report: 0, expense: 0 };
    review.issues = [uuid()];
    await unchanged(c, "ISSUE_UNACKNOWLEDGED", approve({ acknowledgedLosses: [loss.submissionId] }));
    await unchanged(c, "ISSUE_UNACKNOWLEDGED", approve({}));
    expect((await requests().getCancellationRequest(h.as(c.ceo), id)).current).toMatchObject({
      unacknowledgedIssues: review.issues,
    });
    review.issues = [];
    review.failing = true;
    await unchanged(c, "Error", approve({ acknowledgedLosses: [loss.submissionId] }));
    review.failing = false;
    review.failingIssues = true;
    await unchanged(c, "Error", approve({ acknowledgedLosses: [loss.submissionId] }));
    review.failingIssues = false;
    const read = await requests().getCancellationRequest(h.as(c.ceo), id);
    expect(read.current).toEqual({ jobStatus: "active", shiftsInProgress: 0, losses: [loss], pending: review.pending, unacknowledgedIssues: [] });
    expect(await requests().getCancellationRequest(h.as(c.pm), id)).not.toHaveProperty("current");

    const events = h.events(c.companyId).length;
    const view = await approve({ acknowledgedLosses: [loss.submissionId.toUpperCase()], reason: "CEO reason" })();
    expect(view).toMatchObject({ status: "approved", reason: "Asked reason" });
    expect(await getJob(h.deps(), h.as(c.ceo), jobId)).toMatchObject({
      status: "cancelled",
      cancellationReason: "CEO reason",
    });
    const [cancelled] = entries(c, jobId).filter((e) => e.entryType === "job_cancelled");
    expect([cancelled!.actorId, cancelled!.newValue, cancelled!.metadata]).toEqual([
      c.ceo.userId,
      { status: "cancelled", acknowledgedLosses: [loss.submissionId], acknowledgedTotal: 1, reason: "CEO reason" },
      { cancellationRequestId: id },
    ]);
    expect(h.events(c.companyId).slice(events)).toEqual([
      { eventType: "JobCancelled", payload: { jobId, previousStatus: "active" } },
    ]);
  });

  it("is declined by the CEO or withdrawn by its requester alone", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    const id = uuid();
    await askCancel(c.pm, jobId, id);
    const end = (who: Person, decision: "declined" | "withdrawn") => () =>
      requests().endCancellationRequest(h.as(who), id, decision, {});
    await unchanged(c, "NOT_FOUND", end(c.otherPm, "withdrawn"));
    await unchanged(c, "FORBIDDEN", end(c.pm, "declined"));
    await unchanged(c, "NOT_FOUND", () => requests().getCancellationRequest(h.as(c.otherPm), id));
    expect((await requests().listCancellationRequests(h.as(c.otherPm), {})).data).toEqual([]);
    expect((await end(c.pm, "withdrawn")()).status).toBe("withdrawn");
    expect(entries(c, id).map((e) => [e.previousValue, e.newValue])).toEqual([
      [undefined, { status: "pending" }],
      [{ status: "pending" }, { status: "withdrawn" }],
    ]);
    const before = await state(c);
    expect((await end(c.pm, "withdrawn")()).status).toBe("withdrawn");
    expect(await state(c)).toEqual(before);
    await unchanged(c, "REQUEST_NOT_PENDING", end(c.ceo, "declined"));
  });
});

describe("cancelling a job directly", () => {
  it("lets a PM cancel their own draft with nothing to lose, and no more", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const cancel = (who: Person, input: unknown = {}) => () => cancelJob(deps(), h.as(who), jobId, input);
    const loss = { submissionId: uuid(), type: "timesheet" };
    review.losses = [loss];
    await unchanged(c, "FORBIDDEN", cancel(c.pm, { acknowledgedLosses: [loss.submissionId] }));
    await unchanged(c, "UNRESOLVED_LOSSES", cancel(c.ceo, { acknowledgedLosses: [uuid()] }));
    review.losses = [];
    review.issues = [uuid()];
    await unchanged(c, "ISSUE_UNACKNOWLEDGED", cancel(c.pm));
    await unchanged(c, "ISSUE_UNACKNOWLEDGED", cancel(c.ceo));
    review.issues = [];
    review.failingIssues = true;
    await unchanged(c, "Error", cancel(c.pm));
    review.failingIssues = false;
    await unchanged(c, "FORBIDDEN", cancel(c.otherPm));
    expect((await cancel(c.pm)()).status).toBe("cancelled");
    const before = await state(c);
    expect((await cancel(c.pm)()).status).toBe("cancelled");
    expect(await state(c)).toEqual(before);
    const [entry] = entries(c, jobId).filter((e) => e.entryType === "job_cancelled");
    expect(entry!.newValue).toEqual({ status: "cancelled", acknowledgedLosses: [], acknowledgedTotal: 0 });
  });

  /** What a committed cancellation appended about the job, in the order it did. */
  const appended = (c: Company, jobId: string) =>
    entries(c, jobId)
      .filter((e) => e.entryType === "job_cancelled" || e.entryType === "job_acknowledged_items")
      .map((e) => ({ entryType: e.entryType, jobId: e.jobId, newValue: e.newValue }));

  it.each([500, 501, 1700, 5000])("records %i acknowledged losses, 500 to an entry, in order", async (count) => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    review.losses = Array.from({ length: count }, () => ({ submissionId: uuid(), type: "expense" as const }));
    const ids = review.losses.map((loss) => loss.submissionId);
    await cancelJob(deps(), h.as(c.ceo), jobId, { reason: "Client pulled out", acknowledgedLosses: ids });

    const [main, ...parts] = appended(c, jobId);
    expect(main).toEqual({
      entryType: "job_cancelled",
      jobId,
      newValue: {
        status: "cancelled",
        reason: "Client pulled out",
        acknowledgedLosses: ids.slice(0, 500),
        acknowledgedTotal: count,
      },
    });
    const expected = [];
    for (let from = 500; from < count; from += 500) {
      expected.push({
        entryType: "job_acknowledged_items",
        jobId,
        newValue: { of: "job_cancelled", part: from / 500 + 1, items: ids.slice(from, from + 500) },
      });
    }
    expect(parts).toEqual(expected);
    // Every part is about the job, its site and its client, as the act itself is.
    const about = entries(c, jobId)
      .filter((e) => e.entryType === "job_cancelled" || e.entryType === "job_acknowledged_items")
      .map((e) => [e.sourceObjectType, e.sourceObjectId, e.siteId, e.clientId]);
    expect(about).toEqual(about.map(() => ["Job", jobId, c.siteId, c.clientId]));
  });

  it("writes nothing when a later part cannot be appended", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    review.losses = Array.from({ length: 1100 }, () => ({ submissionId: uuid(), type: "expense" as const }));
    const ids = review.losses.map((loss) => loss.submissionId);
    const real = deps();
    const failing: typeof real = {
      ...real,
      run: (context, work) =>
        real.run(context, (uow) => {
          let parts = 0;
          const append = uow.audit.append.bind(uow.audit);
          // Replaced on the unit itself: the authority port knows a unit by identity.
          Object.assign(uow.audit, {
            async append(entry: Parameters<typeof append>[0]) {
              if (entry.entryType === "job_acknowledged_items" && (parts += 1) === 2) {
                throw new Error("planted failure on part 3");
              }
              return append(entry);
            },
          });
          return work(uow);
        }),
    };
    const before = await state(c);
    const sent = { reason: "Client pulled out", acknowledgedLosses: ids };
    expect(await refusal(cancelJob(failing, h.as(c.ceo), jobId, sent))).toBe("Error");
    // The rows of the module; the gate reads the stored entries (G3-193).
    expect(await state(c)).toEqual(before);
  });
});

describe("the closure port", () => {
  const closure = createJobClosureProvider();
  const run = <T>(who: Person, work: (port: typeof closure, uow: Parameters<typeof closure.close>[0]) => Promise<T>) =>
    h.deps().run(h.as(who), (uow) => work(closure, uow));

  it("closes a completed job once, recording what it was given", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active", "pending_closure");
    const items: UnfinishedItem[] = [{ kind: "issue", id: uuid() }];
    const events = h.events(c.companyId).length;
    await run(c.ceo, async (port, uow) => {
      expect(await port.lockForClosure(uow, jobId)).toMatchObject({ jobId, status: "pending_closure" });
      await port.recordBlocked(uow, jobId, { timesheet: 1, report: 0, expense: 2 });
      await port.close(uow, jobId, "Done", items);
    });
    expect(await getJob(h.deps(), h.as(c.ceo), jobId)).toMatchObject({ status: "closed", closureNotes: "Done" });
    expect(entries(c, jobId).slice(-2).map((e) => [e.entryType, e.newValue])).toEqual([
      ["job_closure_blocked", { timesheet: 1, report: 0, expense: 2 }],
      ["job_closed", { status: "closed", acknowledged: items, acknowledgedTotal: 1 }],
    ]);
    expect(h.events(c.companyId).slice(events).map((e) => e.eventType)).toEqual(["JobClosed"]);
    await unchanged(c, "JOB_NOT_OPEN", () => run(c.ceo, (port, uow) => port.close(uow, jobId, null, [])));
  });

  it("refuses, through the module's port, notes too long and items that are not items or too many", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active", "pending_closure");
    const binding = createOperationalModule({ exposeClosurePort: true }).providesPorts!.find(
      (port) => port.token.name === jobClosurePort.name,
    )!;
    const port = binding.create(undefined as never) as typeof closure;
    const close = (notes: string | null, items: readonly unknown[]) => () =>
      h.deps().run(h.as(c.ceo), (uow) => port.close(uow, jobId, notes, items as UnfinishedItem[]));
    await unchanged(c, "VALIDATION_ERROR", close("x".repeat(4001), []));
    for (const item of [null, "7391.17", { kind: "issue", id: "7391.17" }, { kind: "invoice", id: uuid() }, { id: uuid() }]) {
      await unchanged(c, "VALIDATION_ERROR", close(null, [item]));
    }
    const tooMany = Array.from({ length: SENT_LIST_MAX + 1 }, () => ({ kind: "issue", id: uuid() }));
    await unchanged(c, "VALIDATION_ERROR", close(null, tooMany));
  });

  it("lists the job's unfinished milestones, deliverables and pending requests, by kind and then id (D-39)", async () => {
    const c = await w.company();
    const [jobId, other] = [await scene(c, "active"), await scene(c, "active")];
    const list = () => run(c.ceo, (port, uow) => port.unfinishedForJob(uow, jobId));
    expect(await list()).toEqual([]);

    const item = async (table: "milestone" | "deliverable", status: string, on = jobId, removed = false) => {
      const id = uuid();
      await h.owner(
        `INSERT INTO operational.job_${table}s (company_id, ${table}_id, job_id, title, status, created_by, removed_at, removed_by)
         VALUES ($1, $2, $3, 'Item', $4, $5, CASE WHEN $6::boolean THEN now() END, CASE WHEN $6::boolean THEN $5::uuid END)`,
        [c.companyId, id, on, status, c.ceo.userId, removed],
      );
      return id;
    };
    const ask2 = async (table: "rate" | "cancellation", status: string, on = jobId, kind = "normal") => {
      const id = uuid();
      const decided = status === "pending" ? null : c.ceo.userId;
      const [columns, values] =
        table === "rate"
          ? ["kind, worker_id, amount, currency", `'${kind}', '${c.worker.userId}', 1, 'GBP'`]
          : ["reason", "'Why'"];
      await h.owner(
        `INSERT INTO operational.${table}_requests
           (company_id, request_id, job_id, requested_by, status, decided_by, decided_at, ${columns})
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6::uuid IS NULL THEN NULL ELSE now() END, ${values})`,
        [c.companyId, id, on, table === "rate" && kind === "special" ? c.otherPm.userId : c.pm.userId, status, decided],
      );
      return id;
    };

    const milestones = [await item("milestone", "upcoming"), await item("milestone", "in_progress"), await item("milestone", "delayed")];
    await item("milestone", "completed");
    await item("milestone", "upcoming", jobId, true);
    await item("milestone", "upcoming", other);
    const deliverables = [await item("deliverable", "pending"), await item("deliverable", "submitted")];
    await item("deliverable", "approved");
    await item("deliverable", "pending", jobId, true);
    await item("deliverable", "pending", other);
    await ask2("rate", "pending", other, "special");
    const rates = [await ask2("rate", "pending"), await ask2("rate", "pending", jobId, "special")];
    const cancellations = [await ask2("cancellation", "pending")];
    for (const status of ["approved", "declined", "withdrawn"]) {
      await ask2("cancellation", status);
      // An approved rate request names the row it wrote, which these have not.
      if (status !== "approved") await ask2("rate", status);
    }
    await ask2("cancellation", "pending", other);

    const of = (kind: string, ids: string[]) => [...ids].sort().map((id) => ({ kind, id }));
    const found = await list();
    expect(found).toEqual([
      ...of("milestone", milestones),
      ...of("deliverable", deliverables),
      ...of("rate_request", rates),
      ...of("cancellation_request", cancellations),
    ]);
    expect(found.map((one) => UNFINISHED_KINDS.indexOf(one.kind))).toEqual(
      found.map((one) => UNFINISHED_KINDS.indexOf(one.kind)).sort((a, b) => a - b),
    );
    // A read on a job already closed answers its list still.
    await w.force(jobId, "pending_closure", "closed");
    expect(await list()).toEqual(found);
    // Another company's job is no job of this one's, and only a CEO asks.
    const b = await w.company();
    await unchanged(c, "NOT_FOUND", () => run(b.ceo, (port, uow) => port.unfinishedForJob(uow, jobId)));
    for (const id of [uuid(), "not-an-id"]) {
      await unchanged(c, "NOT_FOUND", () => run(c.ceo, (port, uow) => port.unfinishedForJob(uow, id)));
    }
    await unchanged(c, "FORBIDDEN", () => run(c.pm, (port, uow) => port.unfinishedForJob(uow, jobId)));
  });

  it("records of an item its kind and its id in lower case, and nothing else", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active", "pending_closure");
    const id = uuid();
    const sent = [{ kind: "issue", id: id.toUpperCase(), note: "7391.17" }] as unknown as UnfinishedItem[];
    await run(c.ceo, (port, uow) => port.close(uow, jobId, null, sent));
    expect(entries(c, jobId).at(-1)!.newValue).toStrictEqual({
      status: "closed",
      acknowledged: [{ kind: "issue", id }],
      acknowledgedTotal: 1,
    });
  });

  it("records more than 500 confirmed items across several entries", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active", "pending_closure");
    const items: UnfinishedItem[] = Array.from({ length: 501 }, () => ({ kind: "milestone", id: uuid() }));
    const before = h.audit(c.companyId).length;
    await run(c.ceo, (port, uow) => port.close(uow, jobId, null, items));
    expect(h.audit(c.companyId).slice(before).map((e) => [e.entryType, e.jobId, e.newValue])).toEqual([
      ["job_closed", jobId, { status: "closed", acknowledged: items.slice(0, 500), acknowledgedTotal: 501 }],
      ["job_acknowledged_items", jobId, { of: "job_closed", part: 2, items: items.slice(500) }],
    ]);
  });

  it("refuses a job that is not completed, an unknown one and anyone but a CEO", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    await unchanged(c, "INVALID_TRANSITION", () => run(c.ceo, (port, uow) => port.lockForClosure(uow, jobId)));
    for (const id of [uuid(), "not-an-id"]) {
      await unchanged(c, "NOT_FOUND", () => run(c.ceo, (port, uow) => port.close(uow, id, null, [])));
    }
    await unchanged(c, "FORBIDDEN", () => run(c.pm, (port, uow) => port.lockForClosure(uow, jobId)));
  });
});

describe("how many requests one account may make", () => {
  /** Declined rows, asked an hour ago or, with `present`, at the database's time now. */
  const past = (c: Company, jobId: string, count: number, present = false) =>
    h.owner(
      `INSERT INTO operational.cancellation_requests
         (company_id, request_id, job_id, reason, requested_by, requested_at, status, decided_by, decided_at)
       SELECT $1, gen_random_uuid(), $2, 'old', $3,
              CASE WHEN $6::boolean THEN clock_timestamp() ELSE now() - interval '1 hour' END, 'declined', $4, now()
         FROM generate_series(1, $5::int)`,
      [c.companyId, jobId, c.pm.userId, c.ceo.userId, count, present],
    );

  it("counts both kinds, refuses a new id only and says how long to wait", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    await past(c, jobId, 49);
    const fiftieth = ask(c, jobId);
    await askRate(c.pm, fiftieth);
    const error = await askCancel(c.pm, jobId).catch((caught: { code: string; details: unknown }) => caught);
    expect(error).toMatchObject({ code: "REQUEST_LIMIT" });
    // The day's window frees a place 23 hours after the oldest, by the database's clock.
    const { retryAfterSeconds } = (error as { details: { retryAfterSeconds: number } }).details;
    expect(retryAfterSeconds).toBeGreaterThan(22 * 3600);
    expect(retryAfterSeconds).toBeLessThanOrEqual(23 * 3600);
    expect(limited).toContain(c.pm.userId);
    await unchanged(c, "REQUEST_LIMIT", () => askRate(c.pm, ask(c, jobId, { kind: "special" })));
    expect((await askRate(c.pm, fiftieth)).created).toBe(false);
    // Every other check comes before the limit.
    await unchanged(c, "REQUEST_PENDING", () => askRate(c.pm, ask(c, jobId)));
  });

  it("counts from the database's clock", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    await past(c, jobId, 50);
    await unchanged(c, "REQUEST_LIMIT", () => askRate(c.pm, ask(c, jobId)));
    // Two days on by that clock, the day's window is empty; the week's still has room.
    const real = deps();
    const later = createRequestUseCases(
      {
        ...real,
        cancellationRequests: {
          ...real.cancellationRequests,
          readClock: async (uow) => new Date((await real.cancellationRequests.readClock(uow)).getTime() + 2 * 86_400_000),
        },
      },
      rateRepository,
      () => {},
    );
    expect((await later.createRateRequest(h.as(c.pm), ask(c, jobId))).created).toBe(true);
  });

  it("counts, of both kinds, only what was made after the account's latest limit lift (D-41)", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    const pastRates = () =>
      h.owner(
        `INSERT INTO operational.rate_requests
           (company_id, request_id, kind, job_id, worker_id, amount, currency, requested_by, status, decided_by, decided_at)
         SELECT $1, gen_random_uuid(), 'normal', $2, $3, 1, 'GBP', $4, 'declined', $5, now() FROM generate_series(1, 25)`,
        [c.companyId, jobId, c.worker.userId, c.pm.userId, c.ceo.userId],
      );
    const lift = (userId: string) =>
      h.owner(
        "INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by) VALUES ($1, gen_random_uuid(), $2, $3)",
        [c.companyId, userId, c.ceo.userId],
      );
    await pastRates();
    await past(c, jobId, 25);
    await lift(c.otherPm.userId);
    await unchanged(c, "REQUEST_LIMIT", () => askRate(c.pm, ask(c, jobId)));
    await lift(c.pm.userId);
    expect((await askRate(c.pm, ask(c, jobId))).created).toBe(true);
    // Full again at the whole figure: 1 made, then 25 and 23 stored after the lift.
    await pastRates();
    await past(c, jobId, 23, true);
    expect((await askRate(c.pm, ask(c, jobId, { kind: "special" }))).created).toBe(true);
    await unchanged(c, "REQUEST_LIMIT", () => askCancel(c.pm, jobId));
  });

  it("lets one of two new requests at 49 through", async () => {
    const c = await w.company();
    const [first, second] = [await scene(c, "active"), await scene(c, "active")];
    await past(c, first, 49);
    const outcomes = await Promise.all([refusal(askCancel(c.pm, first)), refusal(askCancel(c.pm, second))]);
    expect(outcomes.sort()).toEqual(["REQUEST_LIMIT", "accepted"]);
  });
});

describe("a request decided twice at once", () => {
  const outcomes = async (...work: Promise<unknown>[]) => (await Promise.all(work.map(refusal))).sort();
  const decisions = (c: Company, id: string) =>
    entries(c, id).filter((e) => /_(approved|declined|withdrawn)$/.test(e.entryType));

  async function pendingRate() {
    const c = await w.company();
    const jobId = await scene(c);
    const sent = ask(c, jobId);
    await askRate(c.pm, sent);
    return { c, id: sent.requestId, body: await shown(c, sent), ceo2: await h.user(c.companyId, "ceo") };
  }
  async function pendingCancellation() {
    const c = await w.company();
    const jobId = await scene(c, "active");
    const id = uuid();
    await askCancel(c.pm, jobId, id);
    return { c, jobId, id, ceo2: await h.user(c.companyId, "ceo") };
  }
  const rateRows = async (c: Company) => (await state(c)).tables[1]!.length;

  it("two approvals of a rate: one writes", async () => {
    const { c, id, body, ceo2 } = await pendingRate();
    const rows = await rateRows(c);
    const approve = (who: Person) => requests().approveRateRequest(h.as(who), id, body);
    expect(await outcomes(approve(c.ceo), approve(ceo2))).toEqual(["REQUEST_NOT_PENDING", "accepted"]);
    expect(await rateRows(c)).toBe(rows + 1);
    expect(decisions(c, id)).toHaveLength(1);
  });

  it.each(["declined", "withdrawn"] as const)("a rate approved while it is %s: one decision stands", async (other) => {
    const { c, id, body, ceo2 } = await pendingRate();
    const rows = await rateRows(c);
    const result = await outcomes(
      requests().approveRateRequest(h.as(c.ceo), id, body),
      requests().endRateRequest(h.as(other === "declined" ? ceo2 : c.pm), id, other, {}),
    );
    expect(result).toEqual(["REQUEST_NOT_PENDING", "accepted"]);
    const [decision] = decisions(c, id);
    expect(decisions(c, id)).toHaveLength(1);
    expect(decision!.previousValue).toEqual({ status: "pending" });
    expect(await rateRows(c)).toBe(decision!.entryType === "rate_request_approved" ? rows + 1 : rows);
  });

  it("an approval while the CEO sets the rate directly: it sees the change, or goes first", async () => {
    const { c, id, body, ceo2 } = await pendingRate();
    const views = createWorkerViews(h.deps(), rateRepository);
    const direct = createWorkerRateUseCases(h.deps(), rateRepository, views);
    const [approval, change] = await Promise.all([
      refusal(requests().approveRateRequest(h.as(c.ceo), id, body)),
      refusal(direct.setBaseRate(h.as(ceo2), c.worker.userId, { rate: "8855.55" })),
    ]);
    expect(change).toBe("accepted");
    expect(["accepted", "RATE_CHANGED"]).toContain(approval);
    expect((await seen(c, id)).normalRate).toBe("8855.55");
  });

  it("two approvals of a cancellation: one cancels", async () => {
    const { c, jobId, id, ceo2 } = await pendingCancellation();
    const approve = (who: Person) => requests().approveCancellationRequest(h.as(who), id, {});
    expect(await outcomes(approve(c.ceo), approve(ceo2))).toEqual(["REQUEST_NOT_PENDING", "accepted"]);
    expect(entries(c, jobId).filter((e) => e.entryType === "job_cancelled")).toHaveLength(1);
    expect(decisions(c, id)).toHaveLength(1);
  });

  it.each(["declined", "withdrawn"] as const)("a cancellation approved while it is %s: one stands", async (other) => {
    const { c, jobId, id, ceo2 } = await pendingCancellation();
    const result = await outcomes(
      requests().approveCancellationRequest(h.as(c.ceo), id, {}),
      requests().endCancellationRequest(h.as(other === "declined" ? ceo2 : c.pm), id, other, {}),
    );
    expect(result).toEqual(["REQUEST_NOT_PENDING", "accepted"]);
    expect(decisions(c, id)).toHaveLength(1);
    const approved = decisions(c, id)[0]!.entryType === "job_cancellation_approved";
    expect((await getJob(h.deps(), h.as(c.ceo), jobId)).status).toBe(approved ? "cancelled" : "active");
  });

  it("a cancellation approved while another CEO cancels the job: it is cancelled once", async () => {
    const { c, jobId, id, ceo2 } = await pendingCancellation();
    const [approval, direct] = await Promise.all([
      refusal(requests().approveCancellationRequest(h.as(c.ceo), id, {})),
      refusal(cancelJob(deps(), h.as(ceo2), jobId, { reason: "Direct" })),
    ]);
    expect(direct).toBe("accepted");
    expect(["accepted", "REQUEST_BLOCKED"]).toContain(approval);
    expect(entries(c, jobId).filter((e) => e.entryType === "job_cancelled")).toHaveLength(1);
  });

  it("no amount is in an event, a refusal, or an entry of another type", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const sent = ask(c, jobId);
    await askRate(c.pm, sent);
    const pending = await askRate(c.pm, ask(c, jobId)).catch((error: object) => JSON.stringify(error));
    await requests().approveRateRequest(h.as(c.ceo), sent.requestId, await shown(c, sent));
    const amounts = /8822\.22|7391\.17/;
    expect(String(pending)).not.toMatch(amounts);
    expect(JSON.stringify(h.events(c.companyId))).not.toMatch(amounts);
    const holding = h.audit(c.companyId).filter((e) => amounts.test(JSON.stringify(e)));
    expect([...new Set(holding.map((e) => e.entryType))].sort()).toEqual([
      "rate_request_approved",
      "rate_requested",
      "worker_rate_changed",
    ]);
  });
});
