import { describe, expect, it, vi } from "vitest";
import type { UnitOfWork } from "../../../platform";
import { rowsToDecide, type ManagedHeader, type ReviewActor } from "./review-context";

describe("who may decide a page of rows", () => {
  it("asks Identity for the managers in blocks of at most 200", async () => {
    const actor = { userId: "ceo", role: "ceo" } as ReviewActor;
    // A CEO's own re-entries need the facts of each job's manager.
    const rows = Array.from({ length: 201 }, (_, n) => ({
      header: { submissionId: `s${n}`, submitterId: actor.userId, rejectedSubmissionRef: "r", requiresCeo: false, workOf: "worker" },
      managerId: `pm${n}`,
    })) as unknown as ManagedHeader[];
    const users = {
      listActiveUsers: vi.fn(async () => []),
      getUserContexts: vi.fn(async (_uow: UnitOfWork, _ids: readonly string[]) => []),
    };

    await rowsToDecide(users, {} as UnitOfWork, actor, rows);
    expect(users.getUserContexts.mock.calls.map((call) => call[1].length)).toEqual([200, 1]);
  });
});
