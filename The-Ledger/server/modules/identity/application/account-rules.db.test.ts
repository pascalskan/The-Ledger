import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createExecutionContext, toCompanyId } from "../../../platform/testing/index";
import { RecoveryCode } from "../domain/recovery-code";
import { Sensitive } from "../domain/sensitive";
import type { DoctrineRole } from "../domain/user";
import { totpCode, totpStep } from "../domain/totp";
import { getDisplayNames, getUserContexts } from "../index";
import { fakeHash, identityHarness, PASSWORD, refusal, request } from "../use-case-harness.test";
import { changeRole, deactivateUser, getReactivationCheck, reactivateUser } from "./account-changes";
import { boxAad, newToken, type IdentityDependencies } from "./context";
import { setPasswordByLink } from "./links";
import { resetUserTwoFactor } from "./reset-two-factor";
import { submitSecondFactor } from "./second-factor";
import { revokeUserSessions } from "./sessions";
import { signIn } from "./sign-in";
import { createUser, getUser, listUsers, resendInvitation } from "./users";

// The rules of the account actions that nothing else would notice the loss of (§4.3, §4.12,
// §4.14, §5.7): who may act, what a proof is worth by the time it is used, what an archive and a
// reactivation leave dead, and the daily limit.

const h = identityHarness();
type Person = Awaited<ReturnType<typeof h.user>>;

beforeEach(() => {
  h.state.now = new Date();
});

const hmac = (key: Uint8Array, message: Uint8Array) => createHmac("sha1", key).update(message).digest();
const codeFor = (secret: Uint8Array) => totpCode(secret, totpStep(h.state.now!), hmac);
/** The password and a code not used before. */
const again = (ceo: Person) => {
  h.state.now = new Date(h.state.now!.getTime() + 90_000);
  return { currentPassword: PASSWORD, code: codeFor(ceo.secret) };
};
const contextOf = (user: Person, role: DoctrineRole = user.role) =>
  createExecutionContext({
    companyId: toCompanyId(user.companyId),
    actor: { kind: "user", userId: user.userId, role },
  });
const address = () => `r${randomUUID().slice(0, 12)}@example.test`;
const hashOf = (email: string) => createHash("sha256").update(email).digest();

/** A company with two CEOs, a worker, an enrolled project manager and an archived worker. */
async function stage() {
  const companyId = await h.company();
  const ceo = await h.user(companyId, "ceo", { enrolled: true });
  const other = await h.user(companyId, "ceo", { enrolled: true });
  const worker = await h.user(companyId, "worker");
  const pm = await h.user(companyId, "pm", { enrolled: true });
  const archived = await h.user(companyId, "worker");
  await deactivateUser(h.deps(), request(), contextOf(ceo), archived.userId, undefined);
  return { companyId, ceo, other, worker, pm, archived };
}
type Stage = Awaited<ReturnType<typeof stage>>;

/** Everything an account action could write. */
const written = async (companyId: string) => ({
  users: await h.owner(
    `SELECT u.user_id, u.status, r.role, a.email, a.released_at, t.confirmed_at
       FROM identity.users u
       JOIN identity.user_roles r USING (company_id, user_id)
       JOIN identity.sign_in_addresses a USING (company_id, user_id)
       LEFT JOIN identity.authenticators t USING (company_id, user_id)
      WHERE u.company_id = $1 ORDER BY u.user_id`,
    [companyId],
  ),
  audit: h.audit(companyId).length,
  events: h.events(companyId).length,
});

type Action = (deps: IdentityDependencies, s: Stage) => Promise<unknown>;
const ACTIONS: Record<string, Action> = {
  "create a CEO": (deps, { ceo }) =>
    createUser(deps, request(), contextOf(ceo), { displayName: "Bo", email: address(), role: "ceo", ...again(ceo) }),
  "change a role": (deps, { ceo, worker }) =>
    changeRole(deps, request(), contextOf(ceo), worker.userId, { role: "pm", ...again(ceo) }),
  "archive a CEO": (deps, { ceo, other }) => deactivateUser(deps, request(), contextOf(ceo), other.userId, again(ceo)),
  reactivate: (deps, { ceo, archived }) =>
    reactivateUser(deps, request(), contextOf(ceo), archived.userId, { role: "worker", ...again(ceo) }),
};
const PROVED: Record<string, Action> = {
  ...ACTIONS,
  "reset two-factor": (deps, { ceo, pm }) =>
    resetUserTwoFactor(deps, request(), contextOf(ceo), pm.userId, again(ceo)),
};

/** The real dependencies, with something done after a unit of a use case has committed. */
function after(hook: (result: unknown, unit: number) => Promise<void>): IdentityDependencies {
  const { run } = h.deps();
  let units = 0;
  return {
    ...h.deps(),
    run: (async (context, work) => {
      const result = await run(context, work);
      await hook(result, (units += 1));
      return result;
    }) as typeof run,
  };
}
/** The unit of §4.12 that checked the code: what follows it is the writing unit. */
const provenIn = (result: unknown) => typeof result === "object" && result !== null && "enrolment" in result;

const hold = (user: Person) =>
  h.owner("UPDATE identity.authenticators SET changes_held_until = now() + interval '1 day' WHERE user_id = $1", [
    user.userId,
  ]);

describe("the 24-hour hold (§4.13)", () => {
  it.each(Object.keys(ACTIONS))("refuses to %s", async (name) => {
    const s = await stage();
    await hold(s.ceo);
    const before = await written(s.companyId);
    expect(await refusal(ACTIONS[name]!(h.deps(), s))).toBe("RECOVERY_WAIT");
    expect(await written(s.companyId)).toEqual(before);
  });

  it.each(Object.keys(ACTIONS))("refuses to %s when the hold appears after the code check", async (name) => {
    const s = await stage();
    const before = await written(s.companyId);
    const deps = after(async (result) => {
      if (provenIn(result)) await hold(s.ceo);
    });
    expect(await refusal(ACTIONS[name]!(deps, s))).toBe("RECOVERY_WAIT");
    expect(await written(s.companyId)).toEqual(before);
  });
});

describe("a proof used later than it was made", () => {
  it.each(Object.keys(PROVED))("does not %s once the password has changed", async (name) => {
    const s = await stage();
    const before = await written(s.companyId);
    const deps = after(async (result) => {
      if (!provenIn(result)) return;
      await h.owner("UPDATE identity.credentials SET password_hash = $2 WHERE user_id = $1", [
        s.ceo.userId,
        fakeHash("another password altogether"),
      ]);
    });
    expect(await refusal(PROVED[name]!(deps, s))).toBe("PASSWORD_INCORRECT");
    expect(await written(s.companyId)).toEqual(before);
  });

  it.each(Object.keys(PROVED))("does not %s once the authenticator has changed", async (name) => {
    const s = await stage();
    const deps = after(async (result) => {
      if (!provenIn(result)) return;
      await h.owner(
        "UPDATE identity.authenticators SET confirmed_at = confirmed_at + interval '1 second' WHERE user_id = $1",
        [s.ceo.userId],
      );
    });
    const before = await written(s.companyId);
    expect(await refusal(PROVED[name]!(deps, s))).toBe("CODE_REQUIRED");
    // The actor's own authenticator is the change made here.
    const rest = (all: Awaited<ReturnType<typeof written>>) => ({
      ...all,
      users: all.users.filter((user) => user.user_id !== s.ceo.userId),
    });
    expect(rest(await written(s.companyId))).toEqual(rest(before));
  });
});

describe("the actor, read again under the lock", () => {
  const onAWorker: Record<string, Action> = {
    "change a role": ACTIONS["change a role"]!,
    archive: (deps, { ceo, worker }) => deactivateUser(deps, request(), contextOf(ceo), worker.userId, undefined),
    reactivate: ACTIONS.reactivate!,
    "reset two-factor": PROVED["reset two-factor"]!,
  };

  it.each(Object.keys(onAWorker))("does not %s for a CEO demoted after the first read", async (name) => {
    const s = await stage();
    let after_: Awaited<ReturnType<typeof written>> | undefined;
    const deps = after(async (_result, unit) => {
      if (unit !== 1) return;
      await h.owner("UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [s.ceo.userId]);
      after_ = await written(s.companyId);
    });
    expect(await refusal(onAWorker[name]!(deps, s))).toBe("FORBIDDEN");
    expect(await written(s.companyId)).toEqual(after_);
  });

  const activeCeos = (companyId: string) =>
    h.owner(
      `SELECT 1 FROM identity.users u JOIN identity.user_roles r USING (company_id, user_id)
        WHERE u.company_id = $1 AND u.status = 'active' AND r.role = 'ceo'`,
      [companyId],
    );

  /** Both have proved themselves before either writes. */
  function together(): IdentityDependencies["run"] {
    let waiting = 0;
    let open!: () => void;
    const both = new Promise<void>((resolve) => (open = resolve));
    return after(async (result) => {
      if (!provenIn(result)) return;
      if ((waiting += 1) === 2) open();
      await both;
    }).run;
  }

  it.each(["demote", "archive"] as const)("lets one of two CEOs %s themselves", async (change) => {
    const { companyId, ceo, other } = await stage();
    const deps = { ...h.deps(), run: together() };
    const bodies = [again(ceo), { currentPassword: PASSWORD, code: codeFor(other.secret) }];
    const own = (actor: Person, body: object) =>
      change === "demote"
        ? changeRole(deps, request(), contextOf(actor), actor.userId, { role: "pm", ...body })
        : deactivateUser(deps, request(), contextOf(actor), actor.userId, body);
    const answers = await Promise.all([refusal(own(ceo, bodies[0]!)), refusal(own(other, bodies[1]!))]);
    expect(answers.sort()).toEqual(["LastActiveCeoError", "ok"]);
    expect(await activeCeos(companyId)).toHaveLength(1);
  });
});

describe("only an active CEO (§5.2)", () => {
  const calls: Record<string, (context: ReturnType<typeof contextOf>, s: Stage) => Promise<unknown>> = {
    getUser: (context, s) => getUser(h.deps(), context, s.worker.userId),
    listUsers: (context) => listUsers(h.deps(), context, {}),
    resendInvitation: (context, s) => resendInvitation(h.deps(), context, s.worker.userId),
    changeRole: (context, s) =>
      changeRole(h.deps(), request(), context, s.worker.userId, { role: "pm", ...again(s.ceo) }),
    deactivateUser: (context, s) => deactivateUser(h.deps(), request(), context, s.worker.userId, undefined),
    reactivateUser: (context, s) =>
      reactivateUser(h.deps(), request(), context, s.archived.userId, { role: "worker", ...again(s.ceo) }),
    getReactivationCheck: (context, s) => getReactivationCheck(h.deps(), context, s.archived.userId),
    revokeUserSessions: (context, s) => revokeUserSessions(h.deps(), context, s.worker.userId),
    resetUserTwoFactor: (context, s) =>
      resetUserTwoFactor(h.deps(), request(), context, s.pm.userId, again(s.ceo)),
  };

  const actors: Record<string, (s: Stage) => Promise<ReturnType<typeof contextOf>>> = {
    "a project manager": async (s) => contextOf(s.pm),
    "a site worker": async (s) => contextOf(s.worker),
    "a CEO since demoted": async (s) => contextOf(s.pm, "ceo"),
    "a CEO since archived": async (s) => {
      await deactivateUser(h.deps(), request(), contextOf(s.ceo), s.other.userId, again(s.ceo));
      return contextOf(s.other);
    },
  };

  it.each(Object.keys(actors))("refuses %s everything, writing nothing", async (actor) => {
    const s = await stage();
    const context = await actors[actor]!(s);
    const before = await written(s.companyId);
    const turns = h.state.turns;
    for (const [name, call] of Object.entries(calls)) {
      expect([name, await refusal(call(context, s))]).toEqual([name, "FORBIDDEN"]);
    }
    expect(await written(s.companyId)).toEqual(before);
    expect(h.state.turns).toBe(turns);
  });
});

describe("what an archive and a reactivation leave dead (§4.14)", () => {
  /** A live set-password link, a sign-in challenge and recovery codes, whatever the account's state. */
  async function plant(user: Person) {
    const link = newToken(user.companyId);
    const challenge = newToken(user.companyId);
    const code = RecoveryCode.fromRandom(randomBytes(10));
    await h.inUnit(user.companyId, async (uow) => {
      const deps = h.deps();
      const now = await deps.users.readNow(uow);
      await deps.twoFactor.insertChallenge(uow, {
        challengeId: randomUUID(),
        userId: user.userId,
        tokenHash: challenge.hash,
        method: "app",
        passwordCheckedAt: now,
        code: null,
      });
      await deps.links.insertLinkToken(uow, {
        userId: user.userId,
        purpose: "reset",
        tokenHash: link.hash,
        addressHash: hashOf(user.email),
      });
      await deps.twoFactor.insertRecoveryCodes(uow, user.userId, [createHash("sha256").update(code.reveal()).digest()]);
    });
    return { link: link.token.reveal(), challenge: challenge.token.reveal(), recoveryCode: code.grouped(), hashes: [link.hash, challenge.hash] };
  }

  async function assertDead(user: Person, planted: Awaited<ReturnType<typeof plant>>) {
    expect(
      await refusal(setPasswordByLink(h.deps(), request(), { token: planted.link, password: "a quite new password" })),
    ).toBe("INVALID_LINK");
    expect(
      await refusal(
        submitSecondFactor(h.deps(), request(), {
          challenge: planted.challenge,
          recoveryCode: planted.recoveryCode,
        }),
      ),
    ).toBe("INVALID_CHALLENGE");
    await h.inUnit(user.companyId, async (uow) => {
      expect(await h.deps().twoFactor.countRecoveryCodes(uow, user.userId)).toBe(0);
    });
    // The rows themselves: an account that is not active refuses both whether or not they were ended.
    expect(
      await h.owner(
        `SELECT superseded_at IS NOT NULL AS ended FROM identity.password_tokens WHERE token_hash = $1
         UNION ALL
         SELECT ended_at IS NOT NULL FROM identity.sign_in_challenges WHERE token_hash = $2`,
        planted.hashes,
      ),
    ).toEqual([{ ended: true }, { ended: true }]);
  }

  it("after an archive", async () => {
    const { ceo, pm } = await stage();
    const planted = await plant(pm);
    await deactivateUser(h.deps(), request(), contextOf(ceo), pm.userId, undefined);
    await assertDead(pm, planted);
  });

  it("after a reactivation, whatever was put on the archived account", async () => {
    const { ceo, pm } = await stage();
    await deactivateUser(h.deps(), request(), contextOf(ceo), pm.userId, undefined);
    await h.inUnit(pm.companyId, async (uow) => {
      const deps = h.deps();
      const now = await deps.users.readNow(uow);
      await deps.credentials.savePassword(uow, pm.userId, new Sensitive(fakeHash(PASSWORD)), now);
      await deps.twoFactor.savePendingSecret(uow, pm.userId, deps.auth.seal(pm.secret, boxAad(pm.userId)), false, now);
      await deps.twoFactor.confirmSecret(uow, pm.userId, { step: 1, holdUntil: null, now });
    });
    const planted = await plant(pm);
    await reactivateUser(h.deps(), request(), contextOf(ceo), pm.userId, { role: "pm", ...again(ceo) });
    await assertDead(pm, planted);
    const [left] = await h.owner(
      `SELECT c.password_hash, t.confirmed_at, t.secret_box FROM identity.users u
         LEFT JOIN identity.credentials c USING (company_id, user_id)
         LEFT JOIN identity.authenticators t USING (company_id, user_id) WHERE u.user_id = $1`,
      [pm.userId],
    );
    expect(left).toEqual({ password_hash: null, confirmed_at: null, secret_box: null });
    expect(await refusal(signIn(h.deps(), request(), { email: pm.email, password: PASSWORD }))).toBe(
      "INVALID_CREDENTIALS",
    );
  });
});

describe("the 200 accounts of 24 hours (§5.7)", () => {
  /** Accounts as the API makes them, or with no creator as the script does. */
  const accounts = (companyId: string, createdBy: string | null, howMany: number, age = "1 hour") =>
    h.owner(
      `INSERT INTO identity.users (company_id, display_name, created_by, created_at)
       SELECT $1, 'Seeded', $2, now() - $4::interval FROM generate_series(1, $3)`,
      [companyId, createdBy, howMany, age],
    );
  const create = (ceo: Person) =>
    createUser(h.deps(), request(), contextOf(ceo), { displayName: "Bo", email: address(), role: "worker" });
  async function company() {
    const companyId = await h.company();
    return { companyId, ceo: await h.user(companyId, "ceo") };
  }
  const total = async (companyId: string) =>
    (await h.owner<{ n: number }>("SELECT count(*)::int AS n FROM identity.users WHERE company_id = $1", [companyId]))[0]!
      .n;

  it("lets the 200th through and refuses the next with when to try again, writing nothing", async () => {
    const { companyId, ceo } = await company();
    await accounts(companyId, ceo.userId, 1, "23 hours");
    await accounts(companyId, ceo.userId, 198);
    await create(ceo);
    const before = { users: await total(companyId), audit: h.audit(companyId).length, events: h.events(companyId).length };
    const logs = h.state.logs.length;
    const refused = await create(ceo).catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: "ACCOUNT_LIMIT" });
    // The oldest of the 200 is 23 hours old.
    const { retryAfterSeconds } = refused as { retryAfterSeconds: number };
    expect(retryAfterSeconds).toBeGreaterThan(3500);
    expect(retryAfterSeconds).toBeLessThanOrEqual(3600);
    expect({ users: await total(companyId), audit: h.audit(companyId).length, events: h.events(companyId).length }).toEqual(
      before,
    );
    expect(h.state.logs.slice(logs).join("")).toContain("link_limit_reached");
  });

  it("counts neither one that has aged out, nor the script's, nor another company's", async () => {
    const { companyId, ceo } = await company();
    const elsewhere = await company();
    await accounts(companyId, ceo.userId, 199);
    await accounts(companyId, ceo.userId, 5, "24 hours 1 minute");
    await accounts(companyId, null, 5);
    await accounts(elsewhere.companyId, elsewhere.ceo.userId, 200);
    await expect(create(ceo)).resolves.toHaveProperty("userId");
    expect(await refusal(create(ceo))).toBe("ACCOUNT_LIMIT");
  });
});

describe("what other modules ask about many users (§4.10)", () => {
  it("takes more ids than a statement has parameters for", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const ids = [...Array.from({ length: 70_000 }, () => randomUUID()), worker.userId];
    await h.inUnit(companyId, async (uow) => {
      expect(await getDisplayNames(uow, ids)).toEqual([{ userId: worker.userId, displayName: "Ada" }]);
    });
    const statements = await h.statementsDuring(() =>
      h.inUnit(companyId, (uow) => getUserContexts(uow, [worker.userId, randomUUID()])),
    );
    expect(statements.filter((statement) => statement.includes("= ANY("))).toHaveLength(1);
  });
});
