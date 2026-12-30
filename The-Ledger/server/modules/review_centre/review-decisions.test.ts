import { describe, expect, it } from "vitest";
import type { ExecutionContext } from "../../platform";
import { createReviewCommands, type ReviewCommandDependencies } from "./application/review-commands";
import { withdrawSubmission } from "./application/withdraw-submission";
import { rowsToDecide, type ReviewActor } from "./application/review-context";
import { canDecide } from "./domain/approval-policy";
import type { SubmissionHeader } from "./domain/repositories";

// What a rejection and a withdrawal write, whom they refuse, and the only-CEO facts of §4.16. The
// withdrawal answers as the sender reads the item.

const context = (userId: string) =>
  ({ actor: { kind: "user", userId, role: "worker" }, causation: null }) as unknown as ExecutionContext;

const S = "0b9d9d2e-6a0f-4f53-9a0a-000000000001";

function world(change: Partial<SubmissionHeader> = {}, { jobStatus = "closed", ceos = ["c"] } = {}) {
  let header = {
    submissionId: S, type: "expense", jobId: "j", submitterId: "w", status: "pending_review", openedAt: null,
    requiresCeo: false, arrivedLate: false, workOf: null, ...change,
  } as unknown as SubmissionHeader;
  const written: unknown[] = [];
  const read: string[] = [];
  const uow = {
    audit: {
      append: async (entry: { entryType: string; newValue: unknown }) =>
        void written.push([entry.entryType, entry.newValue]),
    },
    events: {
      record: async (event: { eventType: string; payload: unknown }) =>
        void written.push([event.eventType, event.payload]),
    },
  };
  const users = {
    listActiveUsers: async () => (read.push("ceos"), ceos.map((userId) => ({ userId }))),
    getUserContexts: async (_uow: unknown, ids: string[]) => (
      read.push("managers"), ids.map((userId) => ({ userId, role: "pm", status: "active" }))
    ),
  };
  const deps = {
    run: (_context: ExecutionContext, work: (unit: unknown) => Promise<unknown>) => work(uow),
    authority: { lockAndConfirm: async () => undefined },
    users,
    jobs: { lockJobForSubmission: async () => jobStatus, getJobContexts: async () => [{ jobId: header.jobId, status: jobStatus }] },
    mine: {
      listSubmissions: async () => [{ ...header }],
      contentsOf: async () => ({ expenses: new Map([[S, {}]]), files: new Map() }),
      correctionFacts: async () => ({ lineages: new Map(), corrected: new Set() }),
    },
    reads: { inScope: async () => ({ assignedPmId: "m" }), detailOf: async () => ({ answered: true }) },
    reviews: {
      findHeader: async () => header,
      lockHeader: async () => header,
      markWithdrawn: async () => {
        header = { ...header, status: "withdrawn" };
        written.push("row");
      },
      markRejected: async (_uow: unknown, _id: string, by: string, reason: string) => {
        header = { ...header, status: "rejected" };
        written.push(["row", by, reason]);
      },
    },
  } as unknown as ReviewCommandDependencies;
  const commands = createReviewCommands(deps);
  const withdraw = (as: ExecutionContext) => withdrawSubmission(deps, as, S);
  return { commands, withdraw, written, read, users, uow };
}

const manager = (userId: string, role: "ceo" | "pm") =>
  ({ actor: { kind: "user", userId, role }, causation: null }) as unknown as ExecutionContext;
const REASON = "The receipt is not ours.";
const reject = (w: ReturnType<typeof world>, as: ExecutionContext) => w.commands.reject(as, "expense", S, REASON);

describe("rejecting", () => {
  it("writes the row with its reason, two entries and one event; a repeat writes nothing", async () => {
    const w = world({}, { jobStatus: "active" });
    await reject(w, manager("m", "pm"));
    const value = { status: "rejected", reason: REASON };
    expect(w.written).toEqual([
      ["row", "m", REASON],
      ["expense_rejected", value],
      ["submission_rejected", value],
      ["ExpenseRejected", { submissionId: S, jobId: "j", submitterId: "w", requiresCeo: false, rejectedBy: "m" }],
    ]);
    w.written.length = 0;
    await reject(w, manager("c", "ceo"));
    expect(w.written).toEqual([]);
    expect(w.read).toEqual([]);
  });

  it("marks the event of a direct cost", async () => {
    const w = world({ submitterId: "w", isDirect: true, requiresCeo: true }, { jobStatus: "active" });
    await reject(w, manager("c", "ceo"));
    expect(w.written.at(-1)).toMatchObject(["ExpenseRejected", { isDirect: true }]);
  });

  it("refuses on a closed job, but for a cost that arrived after it closed", async () => {
    await expect(reject(world(), manager("m", "pm"))).rejects.toMatchObject({ code: "JOB_NOT_OPEN" });
    const late = world({ arrivedLate: true });
    await reject(late, manager("m", "pm"));
    expect(late.written).toHaveLength(4);
  });

  it("lets the only CEO decide their own re-entry, and says so in both entries", async () => {
    const w = world({ submitterId: "c", workOf: "author", requiresCeo: true }, { jobStatus: "active" });
    await reject(w, manager("c", "ceo"));
    const value = { status: "rejected", reason: REASON, onlyCeo: true };
    expect(w.written.slice(1, 3)).toEqual([
      ["expense_rejected", value],
      ["submission_rejected", value],
    ]);
  });

  it("does not while another CEO may", async () => {
    const w = world({ submitterId: "c", workOf: "author", requiresCeo: true }, { ceos: ["c", "d"] });
    await expect(reject(w, manager("c", "ceo"))).rejects.toMatchObject({ code: "OWN_SUBMISSION" });
    expect(w.written).toEqual([]);
  });

  it("reads the only-CEO facts once for all the rows of a list, and not at all without such a row", async () => {
    const w = world();
    const actor: ReviewActor = { kind: "user", causationId: null, userId: "c", role: "ceo" };
    const row = (submitterId: string, workOf: string | null) => ({
      header: { status: "pending_review", openedAt: null, requiresCeo: true, submitterId, workOf } as SubmissionHeader,
      managerId: "m",
    });
    await rowsToDecide(w.users as never, w.uow as never, actor, [row("w", null), row("c", null)]);
    expect(w.read).toEqual([]);
    const rows = await rowsToDecide(w.users as never, w.uow as never, actor, [row("c", "a"), row("c", "b"), row("c", null)]);
    expect(w.read).toEqual(["ceos", "managers"]);
    expect(rows.map((decided) => canDecide(actor, decided))).toEqual([true, true, false]);
  });
});

describe("withdrawing", () => {
  it("marks the event of a direct cost", async () => {
    const { withdraw, written } = world({ isDirect: true });
    await withdraw(context("w"));
    expect(written.at(-1)).toEqual([
      "ExpenseWithdrawn", { submissionId: S, jobId: "j", submitterId: "w", isDirect: true },
    ]);
  });

  it("writes the row, one entry and one event for the sender, whatever the job's state", async () => {
    const { withdraw, written } = world();
    expect((await withdraw(context("w"))).status).toBe("withdrawn");
    expect(written).toEqual([
      "row",
      ["submission_withdrawn", { status: "withdrawn" }],
      ["ExpenseWithdrawn", { submissionId: S, jobId: "j", submitterId: "w" }],
    ]);
    written.length = 0;
    expect((await withdraw(context("w"))).status).toBe("withdrawn");
    expect(written).toEqual([]);
  });

  it("does not exist for anyone else, the person whose work it is included", async () => {
    const { withdraw, written } = world({ workOf: "author" });
    for (const userId of ["other", "author"]) {
      await expect(withdraw(context(userId))).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(written).toEqual([]);
  });

  it("is refused once a review has started or a decision is made", async () => {
    await expect(world({ openedAt: new Date() }).withdraw(context("w"))).rejects.toMatchObject({
      code: "REVIEW_STARTED",
    });
    await expect(world({ status: "rejected" }).withdraw(context("w"))).rejects.toMatchObject({
      code: "ALREADY_DECIDED",
    });
  });
});
