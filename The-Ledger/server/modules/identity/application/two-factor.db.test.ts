import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createExecutionContext, toCompanyId } from "../../../platform/testing/index";
import { RecoveryCode } from "../domain/recovery-code";
import { totpCode, totpStep } from "../domain/totp";
import { fakeRequest, identityHarness, PASSWORD, refusal, request } from "../use-case-harness.test";
import { newToken, sha256 } from "./context";
import { resetUserTwoFactor } from "./reset-two-factor";
import { resendSignInCode, submitSecondFactor } from "./second-factor";
import { signIn } from "./sign-in";
import {
  confirmReplacement,
  confirmTwoFactorSetup,
  getOwnTwoFactor,
  regenerateRecoveryCodes,
  startReplacement,
  startTwoFactorSetup,
} from "./two-factor";

// The second step, set-up, replacement, regeneration and reset (§4.12, §4.13, §4.15, §5.5,
// §5.11), against the real database.

const oldKey = { id: "old", key: randomBytes(32) };
const h = identityHarness({ twoFactorKeys: [oldKey] });
/** The same database after a new key has been put first (Phase 0 §4.11.8). */
const rekeyed = identityHarness({ twoFactorKeys: [{ id: "new", key: randomBytes(32) }, oldKey] });
type Person = Awaited<ReturnType<typeof h.user>>;

beforeEach(() => {
  h.state.now = new Date();
});

const hmac = (key: Uint8Array, message: Uint8Array) => createHmac("sha1", key).update(message).digest();
const codeFor = (secret: Uint8Array) => totpCode(secret, totpStep(h.state.now!), hmac);
/** Moves the clock on, so that the next code has not been used. */
const tick = () => {
  h.state.now = new Date(h.state.now!.getTime() + 90_000);
};
const wrongCode = (secret: Uint8Array) => {
  const near = [-1, 0, 1].map((d) => totpCode(secret, totpStep(h.state.now!) + d, hmac));
  return ["000000", "111111", "222222", "333333"].find((code) => !near.includes(code))!;
};
const fromBase32 = (text: string) => {
  const bits = [...text].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from(bits.match(/.{8}/g)!.map((byte) => Number.parseInt(byte, 2)));
};

const contextOf = (user: Person) =>
  createExecutionContext({
    companyId: toCompanyId(user.companyId),
    actor: { kind: "user", userId: user.userId, role: user.role },
  });

async function challenge(user: Person): Promise<string> {
  const answer = await signIn(h.deps(), request(), { email: user.email, password: PASSWORD });
  if (answer.next === "set_up_by_email") throw new Error("not enrolled");
  return answer.challenge.reveal();
}
const submit = (token: string, input: { code?: unknown; recoveryCode?: unknown }) =>
  submitSecondFactor(h.deps(), request(), { challenge: token, ...input });

async function recoveryCodes(user: Person): Promise<string[]> {
  const codes = Array.from({ length: 10 }, () => RecoveryCode.fromRandom(randomBytes(10)));
  await h.inUnit(user.companyId, (uow) =>
    h.deps().twoFactor.insertRecoveryCodes(uow, user.userId, codes.map((code) => sha256(code.reveal()))),
  );
  return codes.map((code) => code.grouped());
}

/** Signs an enrolled user in; the session's id. */
async function signedIn(user: Person): Promise<string> {
  tick();
  await submit(await challenge(user), { code: codeFor(user.secret) });
  const [row] = await h.owner<{ session_id: string }>(
    "SELECT session_id FROM identity.sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
    [user.userId],
  );
  return row.session_id;
}

const count = async (sql: string, user: Person) => (await h.owner(sql, [user.userId])).length;
const liveSessions = (user: Person) =>
  count("SELECT 1 FROM identity.sessions WHERE user_id = $1 AND revoked_at IS NULL", user);
const allSessions = (user: Person) => count("SELECT 1 FROM identity.sessions WHERE user_id = $1", user);
const openChallenges = (user: Person) =>
  count("SELECT 1 FROM identity.sign_in_challenges WHERE user_id = $1 AND ended_at IS NULL", user);
const authenticator = async (user: Person) =>
  (
    await h.owner<{ failures: number; enrolled: boolean; pending: boolean; held: number | null }>(
      `SELECT cardinality(recent_failures) AS failures, secret_box IS NOT NULL AS enrolled,
              pending_box IS NOT NULL AS pending,
              round(extract(epoch FROM changes_held_until - now()) / 3600)::int AS held
         FROM identity.authenticators WHERE user_id = $1`,
      [user.userId],
    )
  )[0];
const credential = async (user: Person) =>
  (
    await h.owner<{ reentry: number; failures: number }>(
      `SELECT reentry_count AS reentry, cardinality(email_code_failures) AS failures
         FROM identity.credentials WHERE user_id = $1`,
      [user.userId],
    )
  )[0];
const entries = (user: Person, type: string) =>
  h.audit(user.companyId).filter((entry) => entry.entryType === type && entry.sourceObjectId === user.userId);
const sessionEntries = (user: Person) =>
  h.audit(user.companyId).filter((e) => e.entryType === "session_started" && e.metadata?.userId === user.userId);
const changes = (user: Person) =>
  h
    .events(user.companyId)
    .filter((e) => e.eventType === "TwoFactorChanged" && e.payload.userId === user.userId)
    .map((e) => e.payload.change);
const logged = (line: string, userId: string) =>
  h.state.logs.filter((text) => text.includes(line) && text.includes(userId)).length;
const aged = (user: Person) =>
  h.owner("UPDATE identity.credentials SET email_code_last_send_at = now() - interval '2 minutes' WHERE user_id = $1", [
    user.userId,
  ]);
const enrolledUser = async (role: "ceo" | "pm", companyId?: string) =>
  h.user(companyId ?? (await h.company()), role, { enrolled: true });

describe("UC2-28 with an authenticator", () => {
  it("makes one session for a right code, once", async () => {
    const ceo = await enrolledUser("ceo");
    const token = await challenge(ceo);
    const answer = await submit(token, { code: codeFor(ceo.secret) });
    expect(answer.user).toMatchObject({ userId: ceo.userId, role: "ceo" });
    tick();
    expect(await refusal(submit(token, { code: codeFor(ceo.secret) }))).toBe("INVALID_CHALLENGE");
    expect(await allSessions(ceo)).toBe(1);
    expect(sessionEntries(ceo)).toMatchObject([{ actorRole: "ceo", metadata: { method: "code" } }]);
    expect(await openChallenges(ceo)).toBe(0);
  });

  it("lets one of two simultaneous answers to a challenge through", async () => {
    const pm = await enrolledUser("pm");
    const token = await challenge(pm);
    const code = codeFor(pm.secret);
    const answers = await Promise.all([refusal(submit(token, { code })), refusal(submit(token, { code }))]);
    expect(answers.sort()).toEqual(["INVALID_CHALLENGE", "ok"]);
    expect(await allSessions(pm)).toBe(1);
    expect(sessionEntries(pm)).toHaveLength(1);
  });

  it("accepts one code once across two challenges, and does not count the reuse", async () => {
    const pm = await enrolledUser("pm");
    const [first, second] = [await challenge(pm), await challenge(pm)];
    const code = codeFor(pm.secret);
    const answers = await Promise.all([refusal(submit(first, { code })), refusal(submit(second, { code }))]);
    expect(answers.sort()).toEqual(["CODE_INCORRECT", "ok"]);
    expect(await allSessions(pm)).toBe(1);
    expect((await authenticator(pm)).failures).toBe(0);
  });

  it("locks after five wrong codes, says so once, and counts no malformed one", async () => {
    const ceo = await enrolledUser("ceo");
    const token = await challenge(ceo);
    expect(await refusal(submit(token, { code: "abc" }))).toBe("CODE_INCORRECT");
    const code = wrongCode(ceo.secret);
    for (let i = 0; i < 5; i += 1) expect(await refusal(submit(token, { code }))).toBe("CODE_INCORRECT");
    await expect(submit(token, { code: codeFor(ceo.secret) })).rejects.toMatchObject({ code: "TWO_FACTOR_LOCKED" });
    expect((await authenticator(ceo)).failures).toBe(5);
    expect(entries(ceo, "two_factor_locked").map((e) => e.metadata)).toEqual([{ window: "short" }]);
    expect(changes(ceo)).toEqual(["locked"]);
    expect(logged("two_factor_limit_reached", ceo.userId)).toBe(1);
    expect(await allSessions(ceo)).toBe(0);
  });

  it("takes a recovery code once, on one of two challenges at the same moment", async () => {
    const pm = await enrolledUser("pm");
    const [code] = await recoveryCodes(pm);
    const [first, second] = [await challenge(pm), await challenge(pm)];
    const answers = await Promise.all([
      refusal(submit(first, { recoveryCode: code })),
      refusal(submit(second, { recoveryCode: code.toLowerCase() })),
    ]);
    expect(answers.sort()).toEqual(["CODE_INCORRECT", "ok"]);
    expect(await allSessions(pm)).toBe(1);
    expect(entries(pm, "recovery_code_used").map((e) => e.metadata)).toEqual([{ remaining: 9 }]);
    expect(sessionEntries(pm)).toMatchObject([{ metadata: { method: "recovery_code" } }]);
    expect(changes(pm)).toEqual(["recovery_code_used"]);
    expect(await h.owner("SELECT may_replace_authenticator AS may FROM identity.sessions WHERE user_id = $1", [pm.userId]))
      .toEqual([{ may: true }]);
  });

  it("ends a challenge at the fifth wrong recovery code", async () => {
    const pm = await enrolledUser("pm");
    const token = await challenge(pm);
    for (let i = 0; i < 5; i += 1) expect(await refusal(submit(token, { recoveryCode: "nope" }))).toBe("CODE_INCORRECT");
    expect(await refusal(submit(token, { code: codeFor(pm.secret) }))).toBe("INVALID_CHALLENGE");
    expect((await authenticator(pm)).failures).toBe(0);
  });

  it.each([
    ["the password was set again", "UPDATE identity.credentials SET password_set_at = now() WHERE user_id = $1"],
    ["the user is now a worker", "UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1"],
    ["the user is archived", "UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1"],
  ])("refuses once %s", async (_case, change) => {
    const pm = await enrolledUser("pm");
    const token = await challenge(pm);
    await h.owner(change, [pm.userId]);
    expect(await refusal(submit(token, { code: codeFor(pm.secret) }))).toBe("INVALID_CHALLENGE");
    expect(await allSessions(pm)).toBe(0);
  });
});

describe("UC2-28 and UC2-37 for a site worker", () => {
  const worker = async () => h.user(await h.company(), "worker");
  const wrongEmailed = () => (h.codeSent() === "000000" ? "111111" : "000000");

  it("makes a session for the e-mailed code, and counts a wrong one", async () => {
    const person = await worker();
    const token = await challenge(person);
    const right = h.codeSent();
    await expect(submit(token, { code: wrongEmailed() })).rejects.toMatchObject({
      code: "CODE_INCORRECT",
      emailCode: true,
    });
    expect(await refusal(submit(token, { recoveryCode: "AAAA-AAAA-AAAA-AAAA" }))).toBe("CODE_INCORRECT");
    expect((await credential(person)).failures).toBe(1);
    await submit(token, { code: right });
    expect(sessionEntries(person)).toMatchObject([{ metadata: { method: "email_code" } }]);
  });

  it("looks at no code past the limit, and says so once", async () => {
    const person = await worker();
    const token = await challenge(person);
    const right = h.codeSent();
    const wrong = wrongEmailed();
    for (let i = 0; i < 5; i += 1) await refusal(submit(token, { code: wrong }));
    await expect(submit(token, { code: right })).rejects.toMatchObject({ code: "TOO_MANY_ATTEMPTS", emailCode: true });
    expect(entries(person, "two_factor_locked")).toHaveLength(1);
    expect(changes(person)).toEqual(["locked"]);
    expect(await allSessions(person)).toBe(0);
  });

  /** A challenge's times never change, so an old one is a copy with other times; the first is ended. */
  async function oldChallenge(person: Person, times: { expires: string; checked: string }): Promise<string> {
    const { token, hash } = newToken(person.companyId);
    await h.owner(
      `WITH first AS (
         UPDATE identity.sign_in_challenges SET ended_at = now() WHERE user_id = $1 AND ended_at IS NULL RETURNING *
       )
       INSERT INTO identity.sign_in_challenges (company_id, user_id, token_hash, method, password_set_at,
         password_checked_at, code_box, code_nonce, code_key_id, expires_at)
       SELECT company_id, user_id, $2, method, password_set_at, ${times.checked}, code_box, code_nonce,
         code_key_id, ${times.expires} FROM first`,
      [person.userId, hash],
    );
    return token.reveal();
  }

  it("says an expired code has expired while a new one can be asked for, and sends it", async () => {
    const person = await worker();
    await challenge(person);
    const token = await oldChallenge(person, { expires: "now() + interval '1 microsecond'", checked: "now()" });
    expect(await refusal(submit(token, { code: h.codeSent() }))).toBe("CODE_EXPIRED");
    await aged(person);
    let during = 0;
    h.state.duringSend = async () => void (during = await openChallenges(person));
    try {
      const answer = await resendSignInCode(h.deps(), request(), { challenge: token });
      // The old one ends only after the send.
      expect(during).toBe(2);
      expect(await openChallenges(person)).toBe(1);
      expect(await refusal(submit(token, { code: h.codeSent() }))).toBe("INVALID_CHALLENGE");
      await submit(answer.challenge.reveal(), { code: h.codeSent() });
    } finally {
      h.state.duringSend = undefined;
    }
    expect(await allSessions(person)).toBe(1);
  });

  it("keeps the old code when the send fails", async () => {
    const person = await worker();
    const token = await challenge(person);
    const code = h.codeSent();
    await aged(person);
    h.state.send = "unknown";
    try {
      expect(await refusal(resendSignInCode(h.deps(), request(), { challenge: token }))).toBe("EMAIL_UNAVAILABLE");
    } finally {
      h.state.send = "ok";
    }
    expect(await openChallenges(person)).toBe(1);
    await submit(token, { code });
  });

  it("ends the new one too if the old was used while the send was out", async () => {
    const person = await worker();
    const token = await challenge(person);
    const code = h.codeSent();
    await aged(person);
    h.state.duringSend = async () => {
      h.state.duringSend = undefined;
      await submit(token, { code });
    };
    expect(await refusal(resendSignInCode(h.deps(), request(), { challenge: token }))).toBe("INVALID_CHALLENGE");
    expect(await openChallenges(person)).toBe(0);
    expect(await allSessions(person)).toBe(1);
  });

  it("sends once for two simultaneous requests", async () => {
    const person = await worker();
    const token = await challenge(person);
    await aged(person);
    const sent = h.state.sent.length;
    const ask = () => refusal(resendSignInCode(h.deps(), request(), { challenge: token }));
    const answers = await Promise.all([ask(), ask()]);
    // The second finds the first's send, or the challenge the first has already ended.
    expect(answers.filter((a) => a === "ok")).toHaveLength(1);
    expect(h.state.sent.length).toBe(sent + 1);
    expect(await openChallenges(person)).toBe(1);
  });

  it("refuses 30 minutes after the password", async () => {
    const person = await worker();
    await challenge(person);
    const token = await oldChallenge(person, {
      expires: "now() + interval '5 minutes'",
      checked: "now() - interval '31 minutes'",
    });
    expect(await refusal(resendSignInCode(h.deps(), request(), { challenge: token }))).toBe("INVALID_CHALLENGE");
  });
});

async function setupToken(user: Person): Promise<string> {
  const { token, hash } = newToken(user.companyId);
  await h.inUnit(user.companyId, (uow) =>
    h.deps().links.insertLinkToken(uow, {
      userId: user.userId,
      purpose: "two_factor",
      tokenHash: hash,
      addressHash: createHash("sha256").update(user.email).digest(),
    }),
  );
  return token.reveal();
}
const startSetup = (token: string, password = PASSWORD) =>
  startTwoFactorSetup(h.deps(), request(), { setupToken: token, password });
const confirmSetup = (token: string, secret: Uint8Array) =>
  confirmTwoFactorSetup(h.deps(), request(), { setupToken: token, password: PASSWORD, code: codeFor(secret) });

describe("UC2-29 and UC2-30, set-up", () => {
  it("enrols the device and signs the person in", async () => {
    const ceo = await h.user(await h.company(), "ceo");
    const token = await setupToken(ceo);
    const other = await setupToken(ceo);
    const shown = await startSetup(token);
    expect(shown.otpauthUri).toContain(`secret=${shown.secret}`);
    expect(shown.otpauthUri).toContain(encodeURIComponent(`${ceo.email} (Acme Ltd)`));
    const answer = await confirmSetup(token, fromBase32(shown.secret));
    expect(answer.recoveryCodes).toHaveLength(10);
    expect(await authenticator(ceo)).toMatchObject({ enrolled: true, pending: false, held: null });
    expect(entries(ceo, "two_factor_enabled")).toHaveLength(1);
    expect(sessionEntries(ceo)).toMatchObject([{ metadata: { method: "setup" } }]);
    expect(changes(ceo)).toEqual(["enabled"]);
    expect(await liveSessions(ceo)).toBe(1);
    for (const spent of [token, other]) expect(await refusal(startSetup(spent))).toBe("INVALID_LINK");
    expect((await credential(ceo)).reentry).toBe(0);
  });

  it("counts a wrong password, and takes a right one back whatever follows", async () => {
    const pm = await h.user(await h.company(), "pm");
    const token = await setupToken(pm);
    expect(await refusal(startSetup(token, "a wrong password!"))).toBe("INVALID_CREDENTIALS");
    expect((await credential(pm)).reentry).toBe(1);
    const secret = fromBase32((await startSetup(token)).secret);
    expect((await credential(pm)).reentry).toBe(1);
    const bad = { setupToken: token, password: PASSWORD, code: wrongCode(secret) };
    expect(await refusal(confirmTwoFactorSetup(h.deps(), request(), bad))).toBe("CODE_INCORRECT");
    expect(await authenticator(pm)).toMatchObject({ enrolled: false, failures: 1 });
    expect((await credential(pm)).reentry).toBe(1);
    expect(await allSessions(pm)).toBe(0);
  });

  it("confirms once for two simultaneous calls with one token", async () => {
    const pm = await h.user(await h.company(), "pm");
    const token = await setupToken(pm);
    const secret = fromBase32((await startSetup(token)).secret);
    const answers = await Promise.all([refusal(confirmSetup(token, secret)), refusal(confirmSetup(token, secret))]);
    expect(answers.sort()).toEqual(["INVALID_LINK", "ok"]);
    expect(await allSessions(pm)).toBe(1);
    expect(entries(pm, "two_factor_enabled")).toHaveLength(1);
    expect(changes(pm)).toEqual(["enabled"]);
  });

  it.each(["worker", "ceo"] as const)("has no link for a %s who needs none", async (role) => {
    const user = await h.user(await h.company(), role, { enrolled: role === "ceo" });
    expect(await refusal(startSetup(await setupToken(user)))).toBe("INVALID_LINK");
  });

  it("does not confirm a secret more than an hour old", async () => {
    const pm = await h.user(await h.company(), "pm");
    const token = await setupToken(pm);
    const secret = fromBase32((await startSetup(token)).secret);
    await h.owner("UPDATE identity.authenticators SET pending_created_at = now() - interval '61 minutes' WHERE user_id = $1", [
      pm.userId,
    ]);
    expect(await refusal(confirmSetup(token, secret))).toBe("CODE_INCORRECT");
    expect((await authenticator(pm)).failures).toBe(0);
  });
});

const proof = (user: Person) => {
  tick();
  return { currentPassword: PASSWORD, code: codeFor(user.secret) };
};
const replace = (user: Person, sessionId: string, body: unknown) =>
  startReplacement(h.deps(), request(), contextOf(user), sessionId, body);
const finish = (user: Person, sessionId: string, shown: { secret: string }) => {
  tick();
  return confirmReplacement(h.deps(), contextOf(user), sessionId, { code: codeFor(fromBase32(shown.secret)) });
};

describe("UC2-31, replacing one's authenticator", () => {
  it("with a code: keeps this session, ends the others, holds nothing", async () => {
    const ceo = await enrolledUser("ceo");
    await signedIn(ceo);
    const current = await signedIn(ceo);
    await challenge(ceo);
    const shown = await replace(ceo, current, proof(ceo));
    expect((await finish(ceo, current, shown)).recoveryCodes).toHaveLength(10);
    expect(await h.owner("SELECT session_id FROM identity.sessions WHERE user_id = $1 AND revoked_at IS NULL", [ceo.userId]))
      .toEqual([{ session_id: current }]);
    expect(await openChallenges(ceo)).toBe(0);
    expect((await authenticator(ceo)).held).toBeNull();
    expect(entries(ceo, "two_factor_replaced")[0].metadata).toEqual({ method: "code", revokedSessions: 1 });
    expect((await credential(ceo)).reentry).toBe(0);
  });

  it("with a recovery code: holds the changes for 24 hours, and a later code change does not lift it", async () => {
    const pm = await enrolledUser("pm");
    const current = await signedIn(pm);
    const [code] = await recoveryCodes(pm);
    const shown = await replace(pm, current, { currentPassword: PASSWORD, recoveryCode: code });
    await finish(pm, current, shown);
    expect((await authenticator(pm)).held).toBe(24);
    expect(entries(pm, "recovery_code_used")).toHaveLength(1);
    const again = await replace(pm, current, proof({ ...pm, secret: fromBase32(shown.secret) }));
    await finish(pm, current, again);
    expect((await authenticator(pm)).held).toBe(24);
  });

  it("by the right of a recovery-code session, once", async () => {
    const pm = await enrolledUser("pm");
    const ordinary = await signedIn(pm);
    expect(await refusal(replace(pm, ordinary, { currentPassword: PASSWORD }))).toBe("CODE_REQUIRED");
    expect((await credential(pm)).reentry).toBe(0);
    const [code] = await recoveryCodes(pm);
    await submit(await challenge(pm), { recoveryCode: code });
    const [{ session_id: recovered }] = await h.owner<{ session_id: string }>(
      "SELECT session_id FROM identity.sessions WHERE user_id = $1 AND may_replace_authenticator",
      [pm.userId],
    );
    const shown = await replace(pm, recovered, { currentPassword: PASSWORD });
    await finish(pm, recovered, shown);
    expect((await authenticator(pm)).held).toBe(24);
    expect(await refusal(replace(pm, recovered, { currentPassword: PASSWORD }))).toBe("CODE_REQUIRED");
  });

  it("asks for the password, and refuses a worker before any password work", async () => {
    const pm = await enrolledUser("pm");
    const current = await signedIn(pm);
    expect(await refusal(replace(pm, current, { code: "000000" }))).toBe("PASSWORD_REQUIRED");
    const worker = await h.user(await h.company(), "worker");
    const before = h.state.turns;
    expect(await refusal(replace(worker, randomUUID(), { currentPassword: PASSWORD, code: "000000" }))).toBe("FORBIDDEN");
    expect(h.state.turns).toBe(before);
  });
});

describe("UC2-32 and UC2-33", () => {
  it("makes ten new codes and revokes the old, then says how many are left", async () => {
    const pm = await enrolledUser("pm");
    const [old] = await recoveryCodes(pm);
    const done = await regenerateRecoveryCodes(h.deps(), request(), contextOf(pm), proof(pm));
    expect(done.recoveryCodes).toHaveLength(10);
    expect(await refusal(submit(await challenge(pm), { recoveryCode: old }))).toBe("CODE_INCORRECT");
    await submit(await challenge(pm), { recoveryCode: done.recoveryCodes[0] });
    expect(await getOwnTwoFactor(h.deps(), contextOf(pm))).toEqual({ enabled: true, required: true, recoveryCodesLeft: 9 });
    expect(entries(pm, "recovery_codes_regenerated")).toHaveLength(1);
    const worker = await h.user(pm.companyId, "worker");
    expect(await getOwnTwoFactor(h.deps(), contextOf(worker))).toEqual({
      enabled: false,
      required: false,
      recoveryCodesLeft: 0,
    });
  });

  it("does not take a recovery code in place of the authenticator's", async () => {
    const pm = await enrolledUser("pm");
    const [code] = await recoveryCodes(pm);
    const body = { currentPassword: PASSWORD, recoveryCode: code };
    expect(await refusal(regenerateRecoveryCodes(h.deps(), request(), contextOf(pm), body))).toBe("CODE_REQUIRED");
  });
});

const reset = (ceo: Person, userId: string, body: unknown = proof(ceo)) =>
  resetUserTwoFactor(h.deps(), request(), contextOf(ceo), userId, body);

describe("UC2-34 with §4.12", () => {
  async function team() {
    const companyId = await h.company();
    const ceo = await enrolledUser("ceo", companyId);
    const pm = await enrolledUser("pm", companyId);
    return { companyId, ceo, pm };
  }

  it("clears the authenticator, the codes, the tokens, the sessions and the challenges", async () => {
    const { ceo, pm } = await team();
    await signedIn(pm);
    await recoveryCodes(pm);
    await setupToken(pm);
    await challenge(pm);
    let idle = -1;
    h.state.duringCompare = async () => void (idle = await h.idleInTransaction());
    try {
      await reset(ceo, pm.userId);
    } finally {
      h.state.duringCompare = undefined;
    }
    expect(idle).toBe(0);
    expect(await authenticator(pm)).toMatchObject({ enrolled: false, failures: 0 });
    expect(await liveSessions(pm)).toBe(0);
    expect(await openChallenges(pm)).toBe(0);
    expect(await count("SELECT 1 FROM identity.recovery_codes WHERE user_id = $1 AND revoked_at IS NULL", pm)).toBe(0);
    expect(await count("SELECT 1 FROM identity.password_tokens WHERE user_id = $1 AND superseded_at IS NULL", pm)).toBe(0);
    expect(entries(pm, "two_factor_reset")).toMatchObject([{ actorRole: "ceo", metadata: { revokedSessions: 1 } }]);
    expect(changes(pm)).toEqual(["reset"]);
    expect((await credential(ceo)).reentry).toBe(0);
    // With nothing left to clear, nothing more is written.
    await reset(ceo, pm.userId);
    expect(entries(pm, "two_factor_reset")).toHaveLength(1);
  });

  it("kills a set-up token when nothing is stored yet, writing nothing else", async () => {
    const { companyId, ceo } = await team();
    const newcomer = await h.user(companyId, "pm");
    const token = await setupToken(newcomer);
    await reset(ceo, newcomer.userId);
    expect(await refusal(startSetup(token))).toBe("INVALID_LINK");
    expect(entries(newcomer, "two_factor_reset")).toEqual([]);
    expect(changes(newcomer)).toEqual([]);
  });

  it("lets a locked-out worker back in", async () => {
    const { companyId, ceo } = await team();
    const worker = await h.user(companyId, "worker");
    await h.owner(
      "UPDATE identity.credentials SET email_code_failures = array_fill(now() - interval '1 minute', ARRAY[5]) WHERE user_id = $1",
      [worker.userId],
    );
    await reset(ceo, worker.userId);
    expect((await credential(worker)).failures).toBe(0);
    expect(entries(worker, "two_factor_reset")).toHaveLength(1);
    await challenge(worker);
  });

  it("answers what needs no password first", async () => {
    const { companyId, ceo, pm } = await team();
    const before = h.state.turns;
    expect(await refusal(reset(ceo, randomUUID(), {}))).toBe("NOT_FOUND");
    expect(await refusal(reset(ceo, ceo.userId, {}))).toBe("OperatorOnlyError");
    const gone = await h.user(companyId, "worker");
    await h.owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [gone.userId]);
    expect(await refusal(reset(ceo, gone.userId, {}))).toBe("UserDeactivatedError");
    expect(await refusal(reset(pm, gone.userId, {}))).toBe("FORBIDDEN");
    expect(await refusal(reset(ceo, pm.userId, {}))).toBe("PASSWORD_REQUIRED");
    expect(await refusal(reset(ceo, pm.userId, { currentPassword: PASSWORD }))).toBe("CODE_REQUIRED");
    await h.owner("UPDATE identity.authenticators SET changes_held_until = now() + interval '1 hour' WHERE user_id = $1", [ceo.userId]);
    expect(await refusal(reset(ceo, pm.userId, {}))).toBe("RECOVERY_WAIT");
    expect(h.state.turns).toBe(before);
  });

  it("counts a wrong password, not a right one with a wrong code, and blocks at five", async () => {
    const { ceo, pm } = await team();
    tick();
    const wrong = { currentPassword: PASSWORD, code: wrongCode(ceo.secret) };
    expect(await refusal(reset(ceo, pm.userId, wrong))).toBe("CODE_INCORRECT");
    expect((await credential(ceo)).reentry).toBe(0);
    expect((await authenticator(ceo)).failures).toBe(1);
    const guess = { currentPassword: "a wrong password!", code: "000000" };
    for (let i = 0; i < 5; i += 1) expect(await refusal(reset(ceo, pm.userId, guess))).toBe("PASSWORD_INCORRECT");
    expect(await refusal(reset(ceo, pm.userId))).toBe("TOO_MANY_ATTEMPTS");
    expect(logged("reentry_blocked", ceo.userId)).toBe(1);
    expect((await authenticator(pm)).enrolled).toBe(true);
  });

  it("refuses if the CEO's password changed after the comparison", async () => {
    const { ceo, pm } = await team();
    h.state.duringCompare = async () =>
      void (await h.owner("UPDATE identity.credentials SET password_hash = '$2b$12$' || repeat('a', 53) WHERE user_id = $1", [ceo.userId]));
    try {
      expect(await refusal(reset(ceo, pm.userId))).toBe("PASSWORD_INCORRECT");
    } finally {
      h.state.duringCompare = undefined;
    }
    expect((await authenticator(pm)).enrolled).toBe(true);
    expect(entries(pm, "two_factor_reset")).toEqual([]);
  });

  it("leaves no session behind a sign-in running beside it", async () => {
    for (let i = 0; i < 3; i += 1) {
      const { ceo, pm } = await team();
      const token = await challenge(pm);
      const body = proof(ceo);
      const [signed] = await Promise.all([
        refusal(submit(token, { code: codeFor(pm.secret) })),
        reset(ceo, pm.userId, body),
      ]);
      expect(["ok", "INVALID_CHALLENGE"]).toContain(signed);
      expect(await liveSessions(pm)).toBe(0);
      expect(await allSessions(pm)).toBe(signed === "ok" ? 1 : 0);
      expect(entries(pm, "two_factor_reset")).toHaveLength(1);
    }
  });
});

const demote = (user: Person) =>
  h.owner("UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1", [user.userId]);
const suspend = (companyId: string) =>
  h.owner(
    "UPDATE tenant.companies SET status = 'suspended', lifecycle_version = 2, status_changed_at = now() WHERE company_id = $1",
    [companyId],
  );
async function whileComparing<T>(change: () => Promise<unknown>, work: () => Promise<T>): Promise<T> {
  h.state.duringCompare = async () => void (await change());
  try {
    return await work();
  } finally {
    h.state.duringCompare = undefined;
  }
}

describe("the role read again under the lock (§5.11)", () => {
  it.each(["start", "confirm"] as const)("makes no %s of a set-up for a user demoted meanwhile", async (step) => {
    const pm = await h.user(await h.company(), "pm");
    const token = await setupToken(pm);
    const secret = step === "confirm" ? fromBase32((await startSetup(token)).secret) : null;
    const answer = await whileComparing(
      () => demote(pm),
      () => refusal(secret === null ? startSetup(token) : confirmSetup(token, secret)),
    );
    expect(answer).toBe("INVALID_LINK");
    expect(await allSessions(pm)).toBe(0);
    expect((await authenticator(pm))?.enrolled ?? false).toBe(false);
    expect((await authenticator(pm))?.pending ?? false).toBe(secret !== null);
    expect(await count("SELECT 1 FROM identity.recovery_codes WHERE user_id = $1", pm)).toBe(0);
  });

  it.each(["replacement", "regeneration"] as const)("refuses a %s for a user demoted meanwhile", async (kind) => {
    const pm = await enrolledUser("pm");
    const current = await signedIn(pm);
    const body = proof(pm);
    const answer = await whileComparing(
      () => demote(pm),
      () =>
        refusal(
          kind === "replacement"
            ? replace(pm, current, body)
            : regenerateRecoveryCodes(h.deps(), request(), contextOf(pm), body),
        ),
    );
    expect(answer).toBe("FORBIDDEN");
    expect((await authenticator(pm)).pending).toBe(false);
    expect(await count("SELECT 1 FROM identity.recovery_codes WHERE user_id = $1", pm)).toBe(0);
  });
});

describe("a company suspended after the challenge was made", () => {
  it("makes no session", async () => {
    const pm = await enrolledUser("pm");
    const token = await challenge(pm);
    await suspend(pm.companyId);
    expect(await refusal(submit(token, { code: codeFor(pm.secret) }))).toBe("TENANT_SUSPENDED");
    expect(await allSessions(pm)).toBe(0);
  });

  it("sends no code again", async () => {
    const worker = await h.user(await h.company(), "worker");
    const token = await challenge(worker);
    await aged(worker);
    await suspend(worker.companyId);
    const sent = h.state.sent.length;
    expect(await refusal(resendSignInCode(h.deps(), request(), { challenge: token }))).toBe("TENANT_SUSPENDED");
    expect(h.state.sent).toHaveLength(sent);
  });
});

describe("limits and keys", () => {
  it("refunds a refused resend, keeps the spacing and keeps the old code", async () => {
    const worker = await h.user(await h.company(), "worker");
    const token = await challenge(worker);
    const code = h.codeSent();
    await aged(worker);
    h.state.send = "refused";
    try {
      expect(await refusal(resendSignInCode(h.deps(), request(), { challenge: token }))).toBe("EMAIL_UNAVAILABLE");
    } finally {
      h.state.send = "ok";
    }
    expect(
      await h.owner(
        `SELECT cardinality(email_code_sends) AS sends, cardinality(email_code_refunds) AS refunds
           FROM identity.credentials WHERE user_id = $1`,
        [worker.userId],
      ),
    ).toEqual([{ sends: 1, refunds: 1 }]);
    expect(await refusal(resendSignInCode(h.deps(), request(), { challenge: token }))).toBe("EMAIL_CODE_WAIT");
    await submit(token, { code });
  });

  it("names the month when the thirtieth wrong code in 30 days locks", async () => {
    const pm = await enrolledUser("pm");
    const token = await challenge(pm);
    await h.owner(
      "UPDATE identity.authenticators SET recent_failures = array_fill(now() - interval '1 hour', ARRAY[29]) WHERE user_id = $1",
      [pm.userId],
    );
    expect(await refusal(submit(token, { code: wrongCode(pm.secret) }))).toBe("CODE_INCORRECT");
    expect(await refusal(submit(token, { code: codeFor(pm.secret) }))).toBe("TWO_FACTOR_LOCKED");
    expect(entries(pm, "two_factor_locked").map((e) => e.metadata)).toEqual([{ window: "month" }]);
  });

  it("seals a secret again under a newer key at the next right code", async () => {
    const pm = await enrolledUser("pm");
    const keyOf = () => h.owner("SELECT key_id FROM identity.authenticators WHERE user_id = $1", [pm.userId]);
    expect(await keyOf()).toEqual([{ key_id: "old" }]);
    const signInAgain = async () => {
      tick();
      const answer = await signIn(rekeyed.deps(), request(), { email: pm.email, password: PASSWORD });
      if (answer.next !== "code") throw new Error("expected an app challenge");
      rekeyed.state.now = h.state.now;
      await submitSecondFactor(rekeyed.deps(), request(), { challenge: answer.challenge.reveal(), code: codeFor(pm.secret) });
    };
    await signInAgain();
    expect(await keyOf()).toEqual([{ key_id: "new" }]);
    await signInAgain();
    expect(await allSessions(pm)).toBe(2);
  });
});

describe("the order of session locks in a replacement (§5.4)", () => {
  it("takes the lower id first, the request's own included", async () => {
    const pm = await enrolledUser("pm");
    const ids = [await signedIn(pm), await signedIn(pm)].sort();
    const [current, other] = ids;
    const shown = await replace(pm, current, proof(pm));
    const lock = "SELECT 1 FROM identity.sessions WHERE session_id = $1 FOR UPDATE";
    const waiting = () =>
      h.owner("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");

    const done = await h.withOwner(async (holder) => {
      await holder("BEGIN");
      await holder(lock, [current]);
      const confirming = finish(pm, current, shown);
      for (let i = 0; i < 100 && (await waiting()).length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      try {
        expect(await waiting()).not.toHaveLength(0);
        // The higher one is still free while it waits for the lower.
        await h.owner(`${lock} NOWAIT`, [other]);
      } finally {
        await holder("ROLLBACK");
      }
      return confirming;
    });
    expect(done.recoveryCodes).toHaveLength(10);
    expect(await liveSessions(pm)).toBe(1);
  });
});

describe("a request that waits for a turn holds only its fields", () => {
  it.each([
    ["an unknown key", { email: "a@example.test", password: PASSWORD, more: "x".repeat(1000) }],
    ["an oversized password", { email: "a@example.test", password: "x".repeat(257) }],
    ["an oversized address", { email: `${"a".repeat(260)}@example.test`, password: PASSWORD }],
    ["a wrong type", { email: "a@example.test", password: [PASSWORD] }],
    ["no body", undefined],
  ])("never joins the queue with %s", async (_case, body) => {
    const before = h.state.turns;
    expect(await refusal(signIn(h.deps(), request(), body))).toBe("VALIDATION_ERROR");
    expect(h.state.turns).toBe(before);
  });

  it("nor with the other routes that compare a password", async () => {
    const pm = await enrolledUser("pm");
    const ceo = await enrolledUser("ceo", pm.companyId);
    const huge = "x".repeat(1_000_000);
    const before = h.state.turns;
    const work = [
      startTwoFactorSetup(h.deps(), request(), { setupToken: huge, password: PASSWORD }),
      confirmTwoFactorSetup(h.deps(), request(), { setupToken: "t", password: huge, code: "000000" }),
      replace(pm, randomUUID(), { currentPassword: PASSWORD, code: huge }),
      regenerateRecoveryCodes(h.deps(), request(), contextOf(pm), { currentPassword: huge, code: "000000" }),
      reset(ceo, pm.userId, { currentPassword: PASSWORD, code: "000000", extra: huge }),
      reset(ceo, randomUUID(), { currentPassword: huge }),
    ];
    const answers = await Promise.all(work.map(refusal));
    expect(answers).toEqual(Array(6).fill("VALIDATION_ERROR"));
    expect(h.state.turns).toBe(before);
  });

  it("drops the parsed body before it joins", async () => {
    const ceo = await enrolledUser("ceo");
    const { req } = fakeRequest();
    const body = { email: ceo.email, password: PASSWORD };
    Object.assign(req, { body });
    let held: unknown = body;
    h.state.duringCompare = async () => void (held = (req as { body?: unknown }).body);
    try {
      await signIn(h.deps(), req, body);
    } finally {
      h.state.duringCompare = undefined;
    }
    expect(held).toBeUndefined();
  });
});

describe("what is written down (INV2-4, INV2-5)", () => {
  it("has no secret, code or token in a log, an entry, an event or an error", async () => {
    const pm = await h.user(await h.company(), "pm");
    const token = await setupToken(pm);
    h.state.logs.length = 0;
    const shown = await startSetup(token);
    const secret = fromBase32(shown.secret);
    const thrown: unknown[] = [];
    const wrong = wrongCode(secret);
    for (let i = 0; i < 6; i += 1) {
      const bad = { setupToken: token, password: PASSWORD, code: wrong };
      await confirmTwoFactorSetup(h.deps(), request(), bad).catch((e) => thrown.push(e));
    }
    await h.owner("UPDATE identity.authenticators SET recent_failures = '{}' WHERE user_id = $1", [pm.userId]);
    const code = codeFor(secret);
    const done = await confirmSetup(token, secret);
    const worker = await h.user(pm.companyId, "worker");
    const emailed = await challenge(worker);
    const written = JSON.stringify([
      h.state.logs,
      h.audit(pm.companyId),
      h.events(pm.companyId),
      thrown.map((e) => [String(e), (e as Error).message, String((e as Error).cause)]),
    ]);
    expect(thrown).toHaveLength(6);
    const secrets = [
      shown.secret,
      shown.otpauthUri,
      token.split(".")[1],
      emailed.split(".")[1],
      h.codeSent(),
      code,
      wrong,
      PASSWORD,
      pm.email,
      worker.email,
      done.refresh.token.reveal().split(".")[1],
      ...done.recoveryCodes,
      ...done.recoveryCodes.map((c) => c.replace(/-/g, "")),
    ];
    for (const value of secrets) expect(written.includes(value), value.slice(0, 4)).toBe(false);
  });
});

/** Holds the user's row as a revocation would, lets `work` queue behind it, then writes and commits. */
async function behindTheUserLock<T>(userId: string, work: () => Promise<T>, meanwhile: string): Promise<T> {
  return h.withOwner(async (holder) => {
    await holder("BEGIN");
    await holder("SELECT 1 FROM identity.users WHERE user_id = $1 FOR NO KEY UPDATE", [userId]);
    const pending = work();
    pending.catch(() => undefined);
    await expect
      .poll(async () => (await h.owner("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")).length)
      .toBeGreaterThan(0);
    await holder(meanwhile, [userId]);
    await holder("COMMIT");
    return pending;
  });
}
const revokeAllSessions =
  "UPDATE identity.sessions SET revoked_at = now(), revoke_reason = 'revoke_all' WHERE user_id = $1 AND revoked_at IS NULL";

/** Runs `after` once, when a unit answers as the code check of §4.12 does. */
function afterCodeCheck(after: () => Promise<unknown>) {
  const { run } = h.deps();
  let done = false;
  return {
    ...h.deps(),
    run: (async (context, work) => {
      const result = await run(context, work);
      if (!done && typeof result === "object" && result !== null && "enrolment" in result) {
        done = true;
        await after();
      }
      return result;
    }) as typeof run,
  };
}
const secretOf = async (userId: string) =>
  (await h.owner<{ box: string; step: string }>(
    "SELECT encode(secret_box, 'hex') AS box, last_used_step::text AS step FROM identity.authenticators WHERE user_id = $1",
    [userId],
  ))[0];

describe("a session revoked while a replacement waits (UC2-31)", () => {
  it("installs nothing at the confirm", async () => {
    const pm = await h.user(await h.company(), "pm", { enrolled: true });
    const sessionId = await signedIn(pm);
    tick();
    const next = await startReplacement(h.deps(), request(), contextOf(pm), sessionId, {
      currentPassword: PASSWORD,
      code: codeFor(pm.secret),
    });
    const before = await secretOf(pm.userId);
    const answer = await behindTheUserLock(
      pm.userId,
      () =>
        refusal(confirmReplacement(h.deps(), contextOf(pm), sessionId, { code: codeFor(fromBase32(next.secret)) })),
      revokeAllSessions,
    );
    expect(answer).toBe("UNAUTHENTICATED");
    expect(await secretOf(pm.userId)).toEqual(before);
    expect(await h.owner("SELECT 1 FROM identity.recovery_codes WHERE user_id = $1", [pm.userId])).toHaveLength(0);
  });

  it("starts nothing, by a code or by the session's right", async () => {
    const pm = await h.user(await h.company(), "pm", { enrolled: true });
    const [code] = await recoveryCodes(pm);
    await submit(await challenge(pm), { recoveryCode: code });
    const [{ session_id: sessionId }] = await h.owner<{ session_id: string }>(
      "SELECT session_id FROM identity.sessions WHERE user_id = $1",
      [pm.userId],
    );
    const answer = await behindTheUserLock(
      pm.userId,
      () =>
        refusal(
          startReplacement(h.deps(), request(), contextOf(pm), sessionId, { currentPassword: PASSWORD }),
        ),
      revokeAllSessions,
    );
    expect(answer).toBe("UNAUTHENTICATED");
    tick();
    expect(
      await refusal(
        startReplacement(h.deps(), request(), contextOf(pm), sessionId, {
          currentPassword: PASSWORD,
          code: codeFor(pm.secret),
        }),
      ),
    ).toBe("UNAUTHENTICATED");
    expect(
      await h.owner("SELECT 1 FROM identity.authenticators WHERE user_id = $1 AND pending_box IS NOT NULL", [pm.userId]),
    ).toHaveLength(0);
  });
});

describe("rules of §4.12, §4.13 and §4.15 under change", () => {
  const sessionsOf = async (userId: string) =>
    (await h.owner("SELECT 1 FROM identity.sessions WHERE user_id = $1", [userId])).length;

  it("opens a sealed code for its own challenge and user only", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const other = await h.user(companyId, "worker");
    await challenge(worker);
    const code = h.codeSent();
    for (const target of [worker, other]) {
      const { token, hash } = newToken(companyId);
      await h.owner(
        `INSERT INTO identity.sign_in_challenges (company_id, user_id, token_hash, method, password_set_at,
           password_checked_at, code_box, code_nonce, code_key_id, expires_at)
         SELECT c.company_id, $2, $3, c.method, p.password_set_at, c.password_checked_at, c.code_box, c.code_nonce,
           c.code_key_id, c.expires_at
           FROM identity.sign_in_challenges c, identity.credentials p
          WHERE c.user_id = $1 AND p.user_id = $2 LIMIT 1`,
        [worker.userId, target.userId, hash],
      );
      await expect(submit(token.reveal(), { code })).rejects.toThrow();
      expect(await sessionsOf(target.userId)).toBe(0);
    }
  });

  async function ceoAndWorker() {
    const companyId = await h.company();
    const ceo = await h.user(companyId, "ceo", { enrolled: true });
    const worker = await h.user(companyId, "worker");
    return { ceo, worker };
  }
  const reset = (deps: ReturnType<typeof h.deps>, ceo: Person, worker: Person) => {
    tick();
    return refusal(
      resetUserTwoFactor(deps, request(), contextOf(ceo), worker.userId, {
        currentPassword: PASSWORD,
        code: codeFor(ceo.secret),
      }),
    );
  };
  const hold = (userId: string) =>
    h.owner("UPDATE identity.authenticators SET changes_held_until = now() + interval '1 day' WHERE user_id = $1", [
      userId,
    ]);

  it("refuses a proof whose authenticator has changed since", async () => {
    const { ceo, worker } = await ceoAndWorker();
    const deps = afterCodeCheck(() =>
      h.owner("UPDATE identity.authenticators SET confirmed_at = now() + interval '1 second' WHERE user_id = $1", [
        ceo.userId,
      ]),
    );
    expect(await reset(deps, ceo, worker)).toBe("CODE_REQUIRED");
  });

  it("uses up no code for an actor held since the first check", async () => {
    const { ceo, worker } = await ceoAndWorker();
    const before = await secretOf(ceo.userId);
    h.state.duringCompare = async () => {
      h.state.duringCompare = undefined;
      await hold(ceo.userId);
    };
    expect(await reset(h.deps(), ceo, worker)).toBe("RECOVERY_WAIT");
    expect((await secretOf(ceo.userId)).step).toBe(before.step);
  });

  it("refuses an actor held after the code was checked", async () => {
    const { ceo, worker } = await ceoAndWorker();
    expect(await reset(afterCodeCheck(() => hold(ceo.userId)), ceo, worker)).toBe("RECOVERY_WAIT");
  });

  it("starts no set-up if the password changes while it is compared", async () => {
    const pm = await h.user(await h.company(), "pm");
    const { token, hash } = newToken(pm.companyId);
    await h.inUnit(pm.companyId, (uow) =>
      h.deps().links.insertLinkToken(uow, {
        userId: pm.userId,
        purpose: "two_factor",
        tokenHash: hash,
        addressHash: sha256(pm.email),
      }),
    );
    h.state.duringCompare = async () => {
      h.state.duringCompare = undefined;
      await h.owner(
        "UPDATE identity.credentials SET password_hash = '$2b$12$' || repeat('a', 53), password_set_at = now() WHERE user_id = $1",
        [pm.userId],
      );
    };
    expect(
      await refusal(startTwoFactorSetup(h.deps(), request(), { setupToken: token.reveal(), password: PASSWORD })),
    ).toBe("INVALID_LINK");
  });

  // Every supersede of a set-up link holds the user's lock, so this cannot happen today: forced.
  it("keeps nothing of a set-up whose link could not be marked used", async () => {
    const pm = await h.user(await h.company(), "pm");
    const { token, hash } = newToken(pm.companyId);
    await h.inUnit(pm.companyId, (uow) =>
      h.deps().links.insertLinkToken(uow, {
        userId: pm.userId,
        purpose: "two_factor",
        tokenHash: hash,
        addressHash: sha256(pm.email),
      }),
    );
    const input = { setupToken: token.reveal(), password: PASSWORD };
    const next = await startTwoFactorSetup(h.deps(), request(), input);
    const deps = { ...h.deps(), links: { ...h.deps().links, markLinkUsed: async () => false } };
    expect(
      await refusal(confirmTwoFactorSetup(deps, request(), { ...input, code: codeFor(fromBase32(next.secret)) })),
    ).toBe("INVALID_LINK");
    expect(await sessionsOf(pm.userId)).toBe(0);
    expect(
      await h.owner("SELECT 1 FROM identity.authenticators WHERE user_id = $1 AND confirmed_at IS NOT NULL", [pm.userId]),
    ).toHaveLength(0);
  });
});
