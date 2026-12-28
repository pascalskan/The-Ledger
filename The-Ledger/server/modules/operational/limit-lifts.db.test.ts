import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../../platform";
import type { ApiRequest, CeoReentry, ReentryProof } from "../identity";
import { limitLiftRepository } from "./infrastructure/lift-repository";
import { operationalHarness, refusal, uuid, type Person } from "./use-case-harness.test";
import { createLimitLiftUseCases } from "./application/limit-lift-service";

// UC3-46 against the real database. The password and code check is a fake that notes its calls;
// Identity's own is behind the route (routes.db.test.ts).

const h = operationalHarness();

/** What was called, in order, and what `compare` was given. */
let calls: unknown[] = [];
/** The step of the check that refuses, and what runs between the comparison and the writing unit. */
let failing: "compare" | "confirm" | undefined;
let between: (() => Promise<unknown>) | undefined;

const refuse = (step: "compare" | "confirm") => {
  if (failing === step) throw new AppError("PASSWORD_INCORRECT", 403, "planted");
};
const reentry: CeoReentry = {
  async prepare() {
    calls.push("prepare");
    return {
      async compare(_req, input) {
        calls.push(["compare", input]);
        refuse("compare");
        await between?.();
        return Object.freeze<ReentryProof>({});
      },
    };
  },
  async confirm() {
    calls.push("confirm");
    refuse("confirm");
  },
};
beforeEach(() => {
  calls = [];
  failing = undefined;
  between = undefined;
});

const useCases = () => createLimitLiftUseCases(h.deps(), limitLiftRepository, reentry);
const SECRETS = { currentPassword: "correct horse battery", code: "483920" };
const req = {} as ApiRequest;
const lift = (who: Person, sent: object) => useCases().liftLimits(h.as(who), req, sent);
const rows = (companyId: string) =>
  h.owner<{ lift_id: string; user_id: string; lifted_by: string }>(
    "SELECT lift_id, user_id, lifted_by FROM operational.limit_lifts WHERE company_id = $1 ORDER BY lifted_at",
    [companyId],
  );

describe("lifting an account's limits (§4.15)", () => {
  it("writes the lift and one entry, after the check, and keeps neither value", async () => {
    const c = await h.company();
    const sent = { liftId: uuid(), userId: c.worker.userId };
    const answer = await lift(c.ceo, { ...sent, liftId: sent.liftId.toUpperCase(), ...SECRETS });
    expect(answer).toMatchObject({
      created: true,
      lift: { ...sent, liftedBy: { userId: c.ceo.userId, displayName: "Ada", archived: false } },
    });
    expect(answer.lift.liftedAt).toBeInstanceOf(Date);
    expect(calls).toEqual(["prepare", ["compare", SECRETS], "confirm"]);
    expect(await rows(c.companyId)).toEqual([{ lift_id: sent.liftId, user_id: c.worker.userId, lifted_by: c.ceo.userId }]);
    expect(h.audit(c.companyId)).toEqual([
      {
        companyId: c.companyId,
        actorId: c.ceo.userId,
        entryType: "submission_limit_lifted",
        sourceObjectType: "User",
        sourceObjectId: c.worker.userId,
        newValue: { liftId: sent.liftId },
      },
    ]);
    expect(h.events(c.companyId)).toEqual([]);
  });

  it("answers a repeat with no check, and refuses the id for another account or another CEO", async () => {
    const c = await h.company();
    const sent = { liftId: uuid(), userId: c.worker.userId };
    await lift(c.ceo, { ...sent, ...SECRETS });
    calls = [];
    expect((await lift(c.ceo, sent)).created).toBe(false);
    expect(await refusal(lift(c.ceo, { ...sent, userId: c.pm.userId }))).toBe("ID_IN_USE");
    const second = await h.user(c.companyId, "ceo");
    expect(await refusal(lift(second, sent))).toBe("ID_IN_USE");
    expect(calls).toEqual([]);
    expect(await rows(c.companyId)).toHaveLength(1);
  });

  it("lifts one's own account and an archived one, and no unknown or other company's", async () => {
    const [c, other] = [await h.company(), await h.company()];
    const gone = await h.user(c.companyId, "worker", "deactivated");
    for (const userId of [c.ceo.userId, gone.userId]) {
      expect((await lift(c.ceo, { liftId: uuid(), userId })).created).toBe(true);
    }
    calls = [];
    for (const userId of [uuid(), other.worker.userId]) {
      expect(await refusal(lift(c.ceo, { liftId: uuid(), userId }))).toBe("NOT_FOUND");
    }
    expect(calls).toEqual([]);
  });

  it("is the CEO's alone, and refuses a body that is not the route's", async () => {
    const c = await h.company();
    const sent = { liftId: uuid(), userId: c.worker.userId };
    for (const who of [c.pm, c.worker]) expect(await refusal(lift(who, sent))).toBe("FORBIDDEN");
    for (const bad of [
      { ...sent, liftId: "7" },
      { ...sent, userId: "7" },
      { ...sent, recoveryCode: "x" },
      { ...sent, currentPassword: "" },
      { ...sent, code: "1".repeat(33) },
    ]) {
      expect(await refusal(lift(c.ceo, bad))).toMatch(/VALIDATION_ERROR|InvalidValueError/);
    }
    expect(calls).toEqual([]);
  });

  it.each(["compare", "confirm"] as const)("writes nothing when %s refuses", async (step) => {
    const c = await h.company();
    failing = step;
    expect(await refusal(lift(c.ceo, { liftId: uuid(), userId: c.worker.userId, ...SECRETS }))).toBe("PASSWORD_INCORRECT");
    expect(await rows(c.companyId)).toEqual([]);
    expect(h.audit(c.companyId)).toEqual([]);
  });

  it("refuses the id that another CEO's lift took while its own was being written", async () => {
    const c = await h.company();
    const second = await h.user(c.companyId, "ceo");
    const sent = { liftId: uuid(), userId: c.worker.userId };
    // The other CEO's lift commits after this one's unit has found none, and before its insert.
    const losing = createLimitLiftUseCases(
      h.deps(),
      {
        ...limitLiftRepository,
        async insertLift(uow, row) {
          // As owner: a second unit cannot open inside this one.
          await h.owner(
            "INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by) VALUES ($1, $2, $3, $4)",
            [c.companyId, sent.liftId, sent.userId, second.userId],
          );
          return limitLiftRepository.insertLift(uow, row);
        },
      },
      reentry,
    );
    expect(await refusal(losing.liftLimits(h.as(c.ceo), req, sent))).toBe("ID_IN_USE");
    expect(await rows(c.companyId)).toEqual([{ lift_id: sent.liftId, user_id: sent.userId, lifted_by: second.userId }]);
    // The other row was written as owner, so it has no entry; the loser wrote none.
    expect(h.audit(c.companyId)).toEqual([]);
  });

  it("answers as a repeat a lift written while its own was being checked, and only after confirm", async () => {
    const c = await h.company();
    const sent = { liftId: uuid(), userId: c.worker.userId };
    between = () =>
      h.owner(
        "INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by) VALUES ($1, $2, $3, $4)",
        [c.companyId, sent.liftId, sent.userId, c.ceo.userId],
      );
    expect((await lift(c.ceo, sent)).created).toBe(false);
    expect(calls).toEqual(["prepare", ["compare", { currentPassword: undefined, code: undefined }], "confirm"]);
    expect(await rows(c.companyId)).toHaveLength(1);
    expect(h.audit(c.companyId)).toEqual([]);
  });
});
