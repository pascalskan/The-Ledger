import { describe, expect, it } from "vitest";
import type { UnitOfWork } from "../../../platform";
import { personRefs } from "./people";

// §6.3: the ids of an answer are deduplicated and asked of Identity in blocks of at most 200.

describe("personRefs", () => {
  const ids = Array.from({ length: 401 }, (_, i) => `u${i}`);
  const asked: number[] = [];
  const users = {
    getDisplayNames: async (_uow: UnitOfWork, block: readonly string[]) => {
      asked.push(block.length);
      return block.filter((id) => id !== "gone").map((userId) => ({ userId, displayName: `Name ${userId}` }));
    },
    getUserContexts: async (_uow: UnitOfWork, block: readonly string[]) =>
      block.map((userId) => ({ userId, status: userId === "u1" ? "deactivated" : "active", role: "worker" })),
  } as unknown as Parameters<typeof personRefs>[0];

  it("asks once for each person, in blocks, and marks the archived", async () => {
    const of = await personRefs(users, {} as UnitOfWork, [...ids, "u0", null]);
    expect(asked).toEqual([200, 200, 1]);
    expect(of("u1")).toEqual({ userId: "u1", displayName: "Name u1", archived: true });
    expect(of("u400")).toEqual({ userId: "u400", displayName: "Name u400", archived: false });
  });

  it("treats a person Identity does not know as a fault", async () => {
    const of = await personRefs(users, {} as UnitOfWork, ["gone"]);
    expect(() => of("gone")).toThrow("Identity does not know");
  });
});
