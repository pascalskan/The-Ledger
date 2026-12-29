import { describe, expect, it } from "vitest";
import type { ExecutionContext, UnitOfWork } from "../../../platform";
import type { ReviewDependencies } from "./context";
import { canReenterNow } from "./re-entry";
import { createReviewCommands, type ReviewCommandDependencies } from "./review-commands";

// The only-CEO exception (§4.16) through open and reject, with no database.

const CEO = "11111111-1111-4111-8111-111111111111";
const context = { companyId: "c", actor: { kind: "user", userId: CEO, role: "ceo" }, causation: null } as unknown as ExecutionContext;

/** A re-entry the only CEO sent of another's cost, on a job this person manages. */
function world(managerId: string, requiresCeo: boolean) {
  const audit: Record<string, unknown>[] = [];
  const opened: string[] = [];
  const header = {
    submissionId: "s", type: "expense", jobId: "j", submitterId: CEO, workOf: "w", status: "pending_review",
    openedAt: null, requiresCeo, arrivedLate: false,
  };
  const uow = {
    audit: { append: async (entry: Record<string, unknown>) => void audit.push(entry) },
    events: { record: async () => {} },
  } as unknown as UnitOfWork;
  const deps = {
    run: (_context: unknown, work: (unit: UnitOfWork) => Promise<unknown>) => work(uow),
    authority: { lockAndConfirm: async () => {} },
    jobs: { lockJobForSubmission: async () => "active" },
    users: {
      listActiveUsers: async () => [{ userId: CEO }],
      getUserContexts: async () => [{ userId: managerId, status: "active", role: "pm" }],
    },
    reviews: {
      findHeader: async () => header,
      lockHeader: async () => header,
      markOpened: async () => void opened.push("s"),
      markRejected: async () => {},
    },
    reads: { inScope: async () => ({ assignedPmId: managerId }), detailOf: async () => ({}) },
  } as unknown as ReviewCommandDependencies;
  return { commands: createReviewCommands(deps), audit, opened };
}

describe("the only CEO's own re-entry", () => {
  it("is refused while an active PM who is neither of them manages the job", async () => {
    const { commands, audit, opened } = world("pm", false);
    await expect(commands.open(context, "expense", "s")).rejects.toMatchObject({ code: "OWN_SUBMISSION" });
    await expect(commands.reject(context, "expense", "s", "Not this one")).rejects.toMatchObject({
      code: "OWN_SUBMISSION",
    });
    expect([audit, opened]).toEqual([[], []]);
  });

  it("is opened and rejected when nobody else could, and both rejection entries say so", async () => {
    const { commands, audit, opened } = world("pm", true);
    await commands.open(context, "expense", "s");
    await commands.reject(context, "expense", "s", "Not this one");
    expect(opened).toEqual(["s"]);
    expect(audit.map((entry) => (entry.newValue as { onlyCeo?: boolean }).onlyCeo)).toEqual([true, true]);
  });
});

describe("canReenter of a report's detail", () => {
  const row = { submissionId: "s", type: "report", status: "rejected", jobId: "j", shiftId: "h", submitterId: "w", workOf: null };
  const ask = (status: string, lineage: { live: boolean; latestRejected: string }) =>
    canReenterNow(
      {
        jobs: { getJobContext: async () => ({ status }) },
        users: { getUserContexts: async () => [{ userId: "w", status: "deactivated" }] },
        intake: { hasCorrection: async () => false, lineageOfShift: async () => ({ ...lineage, latest: null }) },
      } as unknown as ReviewDependencies,
      {} as UnitOfWork,
      { userId: CEO, role: "ceo" },
      row as never,
    );

  it("reads the job's state and the shift's reports", async () => {
    const latest = { live: false, latestRejected: "s" };
    expect(await ask("active", latest)).toBe(true);
    expect(await ask("closed", latest)).toBe(false);
    expect(await ask("active", { ...latest, live: true })).toBe(false);
    expect(await ask("active", { ...latest, latestRejected: "later" })).toBe(false);
  });
});
