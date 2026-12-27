import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UnitOfWork } from "../../../platform";
import { identityHarness, refusal } from "../use-case-harness.test";
import {
  clearSignInBlock,
  CompanyNotFoundError,
  correctInvitedAddress,
  countTwoFactorKeys,
  createInitialCeo,
  createRecoveryCeo,
  deactivateUserByOperator,
  listCeos,
  resendInvitationByOperator,
  resetTwoFactorByOperator,
  type PlatformAdminRecord,
} from "./operator";

// UC2-15 to UC2-18, UC2-22 and UC2-23 against the database. The script runtime's brand cannot be
// made from a module's test, so the check of it is stubbed, as the tenant module's tests do.

const brand = vi.hoisted(() => ({ isScriptRuntimeContext: vi.fn() }));
vi.mock("../../../platform", async (importOriginal) => ({ ...(await importOriginal<object>()), ...brand }));
beforeEach(() => {
  brand.isScriptRuntimeContext.mockReturnValue(true);
});

const h = identityHarness();
const platformAdmin: PlatformAdminRecord = {
  operator: "Test operator",
  hostAccount: "host",
  scriptRunId: randomUUID(),
  command: "create-first-ceo",
};
const address = () => `o${randomUUID().slice(0, 12)}@example.test`;
const initial = (companyId: string, email = address()) =>
  h.inUnit(companyId, (uow) => createInitialCeo(h.deps(), uow, { name: "Cy", email, platformAdmin }));
const status = async (userId: string) =>
  (
    await h.owner<{ status: string; email: string; released: boolean }>(
      `SELECT u.status, a.email, a.released_at IS NOT NULL AS released
         FROM identity.users u JOIN identity.sign_in_addresses a USING (company_id, user_id) WHERE u.user_id = $1`,
      [userId],
    )
  )[0];
const suspend = (companyId: string) =>
  h.owner(
    "UPDATE tenant.companies SET status = 'suspended', status_changed_at = now(), lifecycle_version = lifecycle_version + 1 WHERE company_id = $1",
    [companyId],
  );

describe("the operator's use cases", () => {
  it("refuse a context that is not a script runtime's own, and a command with no operator", async () => {
    const companyId = await h.company();
    const input = { name: "Cy", email: address(), platformAdmin };
    brand.isScriptRuntimeContext.mockReturnValue(false);
    expect(await refusal(h.inUnit(companyId, (uow) => createInitialCeo(h.deps(), uow, input)))).toBe("FORBIDDEN");
    expect(await refusal(h.inUnit(companyId, async (uow) => listCeos(h.deps(), uow)))).toBe("FORBIDDEN");
    brand.isScriptRuntimeContext.mockReturnValue(true);
    expect(
      await refusal(
        h.inUnit(companyId, (uow) =>
          createInitialCeo(h.deps(), uow, { ...input, platformAdmin: { ...platformAdmin, operator: "" } }),
        ),
      ),
    ).toBe("InvalidValueError");
  });

  const commands = (userId: string): Record<string, (uow: UnitOfWork) => Promise<unknown>> => {
    const target = { userId, platformAdmin };
    const named = { name: "Cy", email: address(), platformAdmin };
    return {
      "create-first-ceo": (uow: UnitOfWork) => createInitialCeo(h.deps(), uow, named),
      "create-recovery-ceo": (uow: UnitOfWork) =>
        createRecoveryCeo(h.deps(), uow, { ...named, replaceUserId: userId }),
      "correct-address": (uow: UnitOfWork) => correctInvitedAddress(h.deps(), uow, { ...target, email: address() }),
      "resend-invitation": (uow: UnitOfWork) => resendInvitationByOperator(h.deps(), uow, target),
      "list-ceos": (uow: UnitOfWork) => listCeos(h.deps(), uow),
      "clear-block": (uow: UnitOfWork) => clearSignInBlock(h.deps(), uow, target),
      "deactivate-user": (uow: UnitOfWork) => deactivateUserByOperator(h.deps(), uow, target),
      "reset-two-factor": (uow: UnitOfWork) => resetTwoFactorByOperator(h.deps(), uow, target),
      "two-factor-keys": (uow: UnitOfWork) => countTwoFactorKeys(h.deps(), uow),
    };
  };
  const message = (work: Promise<unknown>) =>
    work.then(
      () => "ok",
      (error: Error) => error.message,
    );

  it("answer every command for an unknown company that the company was not found", async () => {
    for (const userId of [randomUUID(), "not-a-uuid"]) {
      for (const [name, command] of Object.entries(commands(userId))) {
        const error = await h.inUnit(randomUUID(), command).catch((thrown: unknown) => thrown);
        // The class, not the sentence: the tenant module's error says the same, and passed through
        // unrecognised (were it renamed) it would read as a fault in the script.
        expect([name, error instanceof CompanyNotFoundError, (error as Error).message]).toEqual([
          name,
          true,
          "The company was not found.",
        ]);
      }
    }
  });

  it("answer an unknown user of a known company that the user was not found", async () => {
    const companyId = await h.company();
    const all = commands(randomUUID());
    for (const name of [
      "create-recovery-ceo",
      "correct-address",
      "resend-invitation",
      "clear-block",
      "deactivate-user",
      "reset-two-factor",
    ] as const) {
      expect([name, await message(h.inUnit(companyId, all[name]!))]).toEqual([
        name,
        "The user was not found.",
      ]);
    }
  });

  it("make the first CEO once, with the operator in the audit entry only", async () => {
    const companyId = await h.company();
    const email = address();
    const { userId } = await initial(companyId, email);
    expect(await status(userId)).toMatchObject({ status: "invited", email });
    expect(h.audit(companyId)[0]).toMatchObject({ entryType: "user_created", metadata: { platformAdmin } });
    expect(JSON.stringify(h.events(companyId))).not.toContain("Test operator");
    expect(await h.counted(email, "invitation")).toBeUndefined();
    expect(await refusal(initial(companyId))).toBe("CEO_EXISTS");
    await expect(h.inUnit(companyId, async (uow) => listCeos(h.deps(), uow))).resolves.toEqual([
      expect.objectContaining({ userId, status: "invited", activatedAt: null }),
    ]);
  });

  it("make no CEO for a suspended company", async () => {
    const companyId = await h.company();
    await suspend(companyId);
    expect(await refusal(initial(companyId))).toBe("TENANT_SUSPENDED");
  });

  it("replace the last active CEO in one transaction", async () => {
    const companyId = await h.company();
    const old = await h.user(companyId, "ceo");
    const email = address();
    const { userId } = await h.inUnit(companyId, (uow) =>
      createRecoveryCeo(h.deps(), uow, { name: "Di", email, replaceUserId: old.userId, platformAdmin }),
    );
    expect(await status(old.userId)).toMatchObject({ status: "deactivated", released: false });
    expect(await status(userId)).toMatchObject({ status: "invited", email });
    const [deactivated, created] = h.audit(companyId);
    expect(deactivated).toMatchObject({ entryType: "user_deactivated", metadata: { platformAdmin } });
    expect(created).toMatchObject({ entryType: "user_created", metadata: { replacedUserId: old.userId, platformAdmin } });
  });

  it("replace only a CEO who is not archived, and keep nothing when the address is held", async () => {
    const companyId = await h.company();
    const old = await h.user(companyId, "ceo");
    const pm = await h.user(companyId, "pm");
    const recover = (replaceUserId: string, email = address()) =>
      h.inUnit(companyId, (uow) => createRecoveryCeo(h.deps(), uow, { name: "Di", email, replaceUserId, platformAdmin }));
    expect(await refusal(recover(pm.userId))).toBe("NotACeoError");
    expect(await refusal(recover(randomUUID()))).toBe("NOT_FOUND");
    expect(await refusal(recover(old.userId, pm.email))).toBe("ADDRESS_IN_USE");
    expect(await status(old.userId)).toMatchObject({ status: "active" });
  });

  it("deactivate anyone but the last active CEO, whatever the company's status", async () => {
    const companyId = await h.company();
    const ceo = await h.user(companyId, "ceo");
    const worker = await h.user(companyId, "worker");
    await suspend(companyId);
    const deactivate = (userId: string) =>
      h.inUnit(companyId, (uow) => deactivateUserByOperator(h.deps(), uow, { userId, platformAdmin }));
    expect(await refusal(deactivate(ceo.userId))).toBe("LastActiveCeoError");
    await expect(deactivate(worker.userId)).resolves.toEqual({ changed: true });
    await expect(deactivate(worker.userId)).resolves.toEqual({ changed: false });
    // An unknown company answers as an unknown user, and no guard row is attempted for it.
    const input = { userId: worker.userId, platformAdmin };
    expect(await refusal(h.inUnit(randomUUID(), (uow) => deactivateUserByOperator(h.deps(), uow, input)))).toBe(
      "NOT_FOUND",
    );
  });

  it("correct an invited address, with the history, a new invitation and no address in the log", async () => {
    const companyId = await h.company();
    const invited = await h.user(companyId, "worker", { active: false });
    const active = await h.user(companyId, "worker");
    const email = address();
    const correct = (userId: string, to: string) =>
      h.inUnit(companyId, (uow) => correctInvitedAddress(h.deps(), uow, { userId, email: to, platformAdmin }));
    expect(await refusal(correct(active.userId, email))).toBe("NotInvitedError");
    expect(await refusal(correct(invited.userId, active.email))).toBe("ADDRESS_IN_USE");
    await correct(invited.userId, email);
    expect(await status(invited.userId)).toMatchObject({ email });
    expect(h.audit(companyId).at(-1)).toMatchObject({ entryType: "user_address_corrected", metadata: { platformAdmin } });
    expect(JSON.stringify([h.audit(companyId), h.events(companyId)])).not.toContain(email);
    const history = await h.owner("SELECT previous_email, changed_by FROM identity.address_history WHERE user_id = $1", [
      invited.userId,
    ]);
    expect(history).toEqual([{ previous_email: invited.email, changed_by: null }]);
  });

  it("resend an invitation in the same count as the CEO's, and clear every block", async () => {
    const companyId = await h.company();
    const invited = await h.user(companyId, "worker", { active: false });
    const input = { userId: invited.userId, platformAdmin };
    const resend = () => h.inUnit(companyId, (uow) => resendInvitationByOperator(h.deps(), uow, input));
    await resend();
    expect(await refusal(resend())).toBe("INVITATION_LIMIT");
    await h.inUnit(companyId, (uow) => clearSignInBlock(h.deps(), uow, input));
    await resend();
    expect(await h.counted(invited.email, "invitation")).toBe(1);
    const [counter] = await h.owner("SELECT blocked_until FROM identity.sign_in_attempts WHERE address_hash = $1", [
      createHash("sha256").update(invited.email).digest(),
    ]);
    expect(counter).toBeDefined();
  });

  it("supersede a CEO's set-up token when nothing is stored yet", async () => {
    const companyId = await h.company();
    const ceo = await h.user(companyId, "ceo");
    await h.inUnit(companyId, (uow) =>
      h.deps().links.insertLinkToken(uow, {
        userId: ceo.userId,
        purpose: "two_factor",
        tokenHash: randomBytes(32),
        addressHash: createHash("sha256").update(ceo.email).digest(),
      }),
    );
    await expect(
      h.inUnit(companyId, (uow) => resetTwoFactorByOperator(h.deps(), uow, { userId: ceo.userId, platformAdmin })),
    ).resolves.toEqual({ changed: false });
    const [token] = await h.owner(
      "SELECT superseded_at IS NOT NULL AS superseded FROM identity.password_tokens WHERE user_id = $1",
      [ceo.userId],
    );
    expect(token).toEqual({ superseded: true });
    expect(h.audit(companyId)).toEqual([]);
    expect(h.events(companyId)).toEqual([]);
  });

  it("make one first CEO when two runs are started at once", async () => {
    const companyId = await h.company();
    await h.owner("INSERT INTO identity.company_guards (company_id) VALUES ($1)", [companyId]);
    let runs: Promise<string>[] = [];
    await h.withOwner(async (holder) => {
      await holder("BEGIN");
      try {
        await holder("SELECT 1 FROM identity.company_guards WHERE company_id = $1 FOR UPDATE", [companyId]);
        runs = [address(), address()].map((email) =>
          refusal(h.inUnit(companyId, (uow) => createInitialCeo(h.deps(), uow, { name: "Di", email, platformAdmin }))),
        );
        await vi.waitFor(
          async () => {
            const waiting = await h.owner(
              "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
            );
            expect(waiting).toHaveLength(2);
          },
          { timeout: 4_000, interval: 25 },
        );
      } finally {
        await holder("ROLLBACK");
      }
    });
    expect((await Promise.all(runs)).sort()).toEqual(["CEO_EXISTS", "ok"]);
    const ceos = await h.inUnit(companyId, (uow) => listCeos(h.deps(), uow));
    expect(ceos).toHaveLength(1);
  });

  it("keep a used address with the account it is being replaced on, and free an unused one", async () => {
    const companyId = await h.company();
    const used = await h.user(companyId, "ceo");
    const invited = await h.user(companyId, "ceo", { active: false });
    const replace = (userId: string, email: string) =>
      h.inUnit(companyId, (uow) =>
        createRecoveryCeo(h.deps(), uow, { name: "Di", email, replaceUserId: userId, platformAdmin }),
      );
    expect(await refusal(replace(used.userId, used.email.toUpperCase()))).toBe("ADDRESS_IN_USE");
    expect(await status(used.userId)).toMatchObject({ status: "active" });
    await expect(replace(invited.userId, invited.email)).resolves.toMatchObject({ replacedUserId: invited.userId });
  });

  it("take the operator's name and the host account by Phase 1's rule", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    for (const [change, field] of [
      [{ operator: "Op <1>" }, "operator"],
      [{ operator: "o".repeat(101) }, "operator"],
      [{ hostAccount: "h".repeat(101) }, "hostAccount"],
      [{ hostAccount: "a\u0000b" }, "hostAccount"],
    ] as const) {
      const run = h.inUnit(companyId, (uow) =>
        clearSignInBlock(h.deps(), uow, { userId: worker.userId, platformAdmin: { ...platformAdmin, ...change } }),
      );
      await expect(run).rejects.toMatchObject({ field });
    }
    expect(h.audit(companyId)).toEqual([]);
  });

  it.each(["suspended", "terminated"] as const)("write nothing that needs an active company to a %s one", async (state) => {
    const companyId = await h.company();
    const old = await h.user(companyId, "ceo");
    const invited = await h.user(companyId, "worker", { active: false });
    await h.owner(
      `UPDATE tenant.companies SET status = $2::text, status_changed_at = now(), lifecycle_version = lifecycle_version + 1,
        terminated_at = CASE WHEN $2::text = 'terminated' THEN now() END
        WHERE company_id = $1`,
      [companyId, state],
    );
    const code = `TENANT_${state.toUpperCase()}`;
    const target = { userId: invited.userId, platformAdmin };
    const before = await status(invited.userId);
    const commands: ((uow: UnitOfWork) => Promise<unknown>)[] = [
      (uow: UnitOfWork) =>
        createRecoveryCeo(h.deps(), uow, { name: "Di", email: address(), replaceUserId: old.userId, platformAdmin }),
      (uow: UnitOfWork) => correctInvitedAddress(h.deps(), uow, { ...target, email: address() }),
      (uow: UnitOfWork) => resendInvitationByOperator(h.deps(), uow, target),
    ];
    for (const work of commands) {
      expect(await refusal(h.inUnit(companyId, work))).toBe(code);
    }
    expect(await status(invited.userId)).toEqual(before);
    expect(await status(old.userId)).toMatchObject({ status: "active" });
    expect(h.audit(companyId)).toEqual([]);
    expect(h.events(companyId)).toEqual([]);
  });

  it("clear every counter of an address, the password count and the e-mailed codes' records", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const hash = createHash("sha256").update(worker.email).digest();
    for (const purpose of ["sign_in", "reset", "invitation", "two_factor"]) {
      await h.owner(
        `INSERT INTO identity.sign_in_attempts (address_hash, purpose, failure_count, window_started_at, blocked_until)
         VALUES ($1, $2, 5, now(), now() + interval '1 hour')`,
        [hash, purpose],
      );
    }
    await h.owner(
      `UPDATE identity.credentials SET reentry_count = 5, reentry_blocked_until = now() + interval '1 hour',
         email_code_sends = ARRAY[now()], email_code_failures = ARRAY[now()], email_code_refunds = ARRAY[now()],
         email_code_last_send_at = now()
       WHERE user_id = $1`,
      [worker.userId],
    );
    await h.inUnit(companyId, (uow) => clearSignInBlock(h.deps(), uow, { userId: worker.userId, platformAdmin }));
    expect(
      await h.owner(
        `SELECT purpose FROM identity.sign_in_attempts
          WHERE address_hash = $1 AND failure_count = 0 AND blocked_until IS NULL ORDER BY purpose`,
        [hash],
      ),
    ).toEqual(["invitation", "reset", "sign_in", "two_factor"].map((purpose) => ({ purpose })));
    await h.inUnit(companyId, async (uow) => {
      const record = await h.deps().credentials.lockCredential(uow, worker.userId);
      expect(record).toMatchObject({ sends: [], failures: [], refunds: [], lastSendAt: null });
    });
    const [reentry] = await h.owner(
      "SELECT reentry_count AS count, reentry_blocked_until AS until FROM identity.credentials WHERE user_id = $1",
      [worker.userId],
    );
    expect(reentry).toEqual({ count: 0, until: null });
  });
});
