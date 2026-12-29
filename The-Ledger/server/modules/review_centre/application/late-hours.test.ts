import { describe, expect, it } from "vitest";
import type { UnitOfWork } from "../../../platform";
import type { ShiftEndedInput } from "../../operational";
import { createLateAcceptance, type LateHoursDependencies } from "./late-hours";
import { createPublicReads, type PublicReadDependencies } from "./public-reads";

// Who may accept late hours (§4.7), before anything is written, and who may ask the public reads. The
// acceptance itself, through Operational's route, is in approval.db.test.ts.

const unit = (userId: string, role: string) =>
  ({ context: { actor: { kind: "user", userId, role }, causation: null } }) as unknown as UnitOfWork;
const late = { heldShiftId: "s", acceptedBy: "C", acceptedAt: new Date(), confirmedOverlaps: [] };
const shift = { workerId: "w" } as unknown as ShiftEndedInput;

function acceptance(provided = true) {
  const done: unknown[] = [];
  const deps = {
    authority: { lockAndConfirm: async (_uow: unknown, roles: unknown) => void done.push(roles) },
    workerTime: { lockWorkerTime: async (_uow: unknown, id: string) => void done.push(id) },
    effects: provided ? {} : null,
  } as unknown as LateHoursDependencies;
  return { admit: createLateAcceptance(deps), done };
}

describe("admitting a late acceptance", () => {
  it("confirms the CEO who accepts, then takes the worker's time", async () => {
    const { admit, done } = acceptance();
    await admit(unit("c", "ceo"), shift, late);
    expect(done).toEqual([["ceo"], "w"]);
  });

  it.each([
    ["a manager", unit("c", "pm"), shift, true, { status: 403 }],
    ["a CEO's own hours", unit("c", "ceo"), { workerId: "C" }, true, { code: "OWN_SUBMISSION" }],
    ["no provider of the port", unit("c", "ceo"), shift, false, { code: "APPROVAL_UNAVAILABLE" }],
    ["another CEO's name", unit("d", "ceo"), shift, true, { message: expect.stringContaining("acceptor") }],
  ] as const)("refuses %s", async (_name, uow, of, provided, failure) => {
    const { admit, done } = acceptance(provided);
    await expect(admit(uow, of as ShiftEndedInput, late)).rejects.toMatchObject(failure);
    expect(done).not.toContain("w");
  });
});

describe("the public reads", () => {
  const row = (submissionId: string, submitterId: string, heldShiftId: string | null) => ({
    submissionId, submitterId, workOf: null, heldShiftId,
  });
  const reads = createPublicReads({
    jobs: { getJobContext: async (_uow: unknown, id: string) => (id === "j" ? { assignedPmId: "m" } : null) },
    reviewFacts: {
      listTimesheetsOfJob: async () => [row("plain", "w", null), row("own", "m", null), row("late", "w", "h")],
    },
    workerTime: {
      lockWorkerTime: async () => undefined,
      findApprovedOverlaps: async () => [],
      findEnteredByActor: async (_uow: unknown, actor: string) => [actor],
    },
  } as unknown as PublicReadDependencies);

  it("show a price to the CEO, and to the job's manager but not on late hours or their own", async () => {
    expect(await reads.findPriceVisible(unit("c", "ceo"), "j")).toEqual(["plain", "own", "late"]);
    expect(await reads.findPriceVisible(unit("m", "pm"), "j")).toEqual(["plain"]);
    expect(await reads.findPriceVisible(unit("n", "pm"), "j")).toEqual([]);
    expect(await reads.findPriceVisible(unit("c", "ceo"), "other")).toEqual([]);
    expect(await reads.findEnteredByActor(unit("M", "pm"), ["plain"])).toEqual(["m"]);
  });

  it("are for a CEO or a PM in person", async () => {
    const nobody = [unit("w", "worker"), { context: { actor: { kind: "system" }, causation: null } } as unknown as UnitOfWork];
    for (const uow of nobody) {
      for (const ask of [
        () => reads.lockWorkerTime(uow, "w"),
        () => reads.findApprovedOverlaps(uow, "s"),
        () => reads.findEnteredByActor(uow, ["s"]),
        () => reads.findPriceVisible(uow, "j"),
      ]) {
        await expect(ask()).rejects.toMatchObject({ status: 403 });
      }
    }
  });
});
