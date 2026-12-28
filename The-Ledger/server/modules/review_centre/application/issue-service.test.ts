import { describe, expect, it } from "vitest";
import { encodeCursor, type ExecutionContext } from "../../../platform";
import type { ReviewDependencies } from "./context";
import { createIssueService } from "./issue-service";

// The list's cursor is checked before anything is read.

const context = {
  actor: { kind: "user", userId: "8f14e45f-ceea-4167-a5b3-4f2f9c1d2a10", role: "ceo" },
  causation: null,
} as unknown as ExecutionContext;
const issueId = "3c59dc04-8e88-4024-a1b8-16a6a4c4f5b1";
const reached = new Error("the query was reached");
const service = createIssueService({ run: () => Promise.reject(reached) } as unknown as ReviewDependencies);

const list = (createdAt: string) =>
  service.list(context, { cursor: encodeCursor({ createdAt, issueId }) });

describe("the cursor of the issue list", () => {
  it.each([
    "2026-99-99T99:99:99.000000Z",
    "2026-02-30T12:00:00.000000Z",
    "2026-03-02T24:00:00.000000Z",
    "0000-01-01T00:00:00.000000Z",
  ])("refuses %s as 400", async (createdAt) => {
    await expect(list(createdAt)).rejects.toMatchObject({ status: 400 });
  });

  it("takes a real time to the microsecond", async () => {
    await expect(list("2028-02-29T23:59:59.999999Z")).rejects.toBe(reached);
  });
});
