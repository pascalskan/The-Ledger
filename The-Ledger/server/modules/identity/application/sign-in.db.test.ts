import { describe, expect, it, vi } from "vitest";
import { createExecutionContext, toCompanyId, verifyPlatformToken } from "../../../platform/testing/index";
import { fakeRequest, identityHarness, PASSWORD, refusal, request } from "../use-case-harness.test";
import { signIn } from "./sign-in";
import { lockSessionTheCapEnds, makeSession, refreshSession, revokeOwnSessions, revokeUserSessions, sessionAnswer, signOut } from "./sessions";

// The password step, making a session, refresh, sign-out, revocation and the cap (§4.5, §4.6,
// §4.15, §5.5), against the real database.

const h = identityHarness();
const attempt = (email: string, password: string = PASSWORD, req = request()) => signIn(h.deps(), req, { email, password });
const userContext = (user: { companyId: string; userId: string; role: "ceo" | "pm" | "worker" }) =>
  createExecutionContext({ companyId: toCompanyId(user.companyId), actor: { kind: "user", userId: user.userId, role: user.role } });

async function session(user: { companyId: string; userId: string }) {
  return h.inUnit(user.companyId, async (uow) => {
    await h.deps().users.lockUsers(uow, [user.userId]);
    const endedSessionId = await lockSessionTheCapEnds(h.deps(), uow, user.userId);
    return makeSession(h.deps(), uow, {
      userId: user.userId,
      method: "email_code",
      lifecycleVersion: 1,
      mayReplaceAuthenticator: false,
      endedSessionId,
    });
  });
}
const cookieOf = async (user: { companyId: string; userId: string }) => (await session(user)).refresh.token.reveal();
const refresh = (cookie: string | undefined) => refreshSession(h.deps(), request(), cookie);

const sessionsOf = (userId: string) =>
  h.owner<{ session_id: string; revoke_reason: string | null }>(
    "SELECT session_id, revoke_reason FROM identity.sessions WHERE user_id = $1 ORDER BY created_at",
    [userId],
  );
const challengesOf = (userId: string) =>
  h.owner<{ method: string; ended: boolean }>(
    "SELECT method, ended_at IS NOT NULL AS ended FROM identity.sign_in_challenges WHERE user_id = $1 ORDER BY created_at",
    [userId],
  );
const sendsOf = async (userId: string) =>
  (
    await h.owner<{ sends: number; refunds: number; asked: boolean }>(
      `SELECT cardinality(email_code_sends) AS sends, cardinality(email_code_refunds) AS refunds,
              email_code_last_send_at IS NOT NULL AS asked FROM identity.credentials WHERE user_id = $1`,
      [userId],
    )
  )[0];

describe("UC2-01, one answer and one piece of work (§4.5)", () => {
  it("answers every wrong or unusable account alike, with the same statements and one comparison", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const invited = await h.user(companyId, "worker", { active: false });
    const gone = await h.user(companyId, "worker");
    await h.owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [gone.userId]);

    const cases: [string, string][] = [
      ["nobody@example.test", PASSWORD],
      [worker.email, "the wrong password"],
      [worker.email, "x".repeat(80)],
      [invited.email, PASSWORD],
      [gone.email, PASSWORD],
    ];
    const seen: string[][] = [];
    for (const [email, password] of cases) {
      const before = h.state.compares;
      seen.push(await h.statementsDuring(async () => expect(await refusal(attempt(email, password))).toBe("INVALID_CREDENTIALS")));
      expect(h.state.compares - before, email).toBe(1);
    }
    // The unit's company ID is written into its first statement.
    const shape = (statements: string[]) => statements.map((text) => text.replace(/'[0-9a-f-]{36}'/g, "'?'"));
    for (const statements of seen) expect(shape(statements)).toEqual(shape(seen[0]));
    expect(await h.counted(worker.email)).toBe(2);
    expect(h.audit(companyId)).toEqual([]);
  });

  it("refuses the sixth attempt without comparing, whether or not the address exists", async () => {
    const worker = await h.user(await h.company(), "worker");
    for (const email of [worker.email, `no-${worker.email}`]) {
      for (let i = 0; i < 5; i += 1) expect(await refusal(attempt(email, "wrong password!"))).toBe("INVALID_CREDENTIALS");
      const before = h.state.compares;
      await expect(attempt(email)).rejects.toMatchObject({ code: "TOO_MANY_ATTEMPTS", retryAfterSeconds: 900 });
      expect(h.state.compares).toBe(before);
    }
    expect(h.state.logs.filter((line) => line.includes("sign_in_blocked"))).toHaveLength(2);
  });

  it("names a suspended company only after the right password, and keeps the attempt counted", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    await h.owner("UPDATE tenant.companies SET status = 'suspended', lifecycle_version = 2, status_changed_at = now() WHERE company_id = $1", [companyId]);
    expect(await refusal(attempt(worker.email, "wrong password!"))).toBe("INVALID_CREDENTIALS");
    expect(await refusal(attempt(worker.email))).toBe("TENANT_SUSPENDED");
    expect(await h.counted(worker.email)).toBe(2);
    expect(await challengesOf(worker.userId)).toEqual([]);
  });

  it("holds no lock while it compares or sends, and lets the turn go when the client has gone", async () => {
    const worker = await h.user(await h.company(), "worker");
    const free: [boolean, number][] = [];
    const look = async () => void free.push([await h.isUnlocked(worker.userId), await h.idleInTransaction()]);
    h.state.duringCompare = look;
    h.state.duringSend = look;
    try {
      await attempt(worker.email);
      expect(free).toEqual([
        [true, 0],
        [true, 0],
      ]);
      // The one turn would stay taken if any of these kept it.
      for (let i = 0; i < 2; i += 1) {
        const client = fakeRequest();
        h.state.duringCompare = async () => client.close();
        expect(await refusal(attempt(worker.email, PASSWORD, client.req))).toBe("ContextExpiredError");
      }
      const gone = fakeRequest();
      gone.close();
      const counted = await h.counted(worker.email);
      expect(await refusal(attempt(worker.email, PASSWORD, gone.req))).toBe("ClientGoneError");
      expect(await h.counted(worker.email)).toBe(counted);
    } finally {
      h.state.duringCompare = undefined;
      h.state.duringSend = undefined;
    }
    expect(await refusal(attempt(worker.email, "wrong password!"))).toBe("INVALID_CREDENTIALS");
  });

  it.each([
    ["the password changes", "UPDATE identity.credentials SET password_hash = '$2b$12$' || repeat('a', 53) WHERE user_id = $1"],
    ["the user is archived", "UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1"],
  ])("refuses, and keeps the count, if %s while it compares", async (_case, change) => {
    const worker = await h.user(await h.company(), "worker");
    h.state.duringCompare = async () => void (await h.owner(change, [worker.userId]));
    try {
      expect(await refusal(attempt(worker.email))).toBe("INVALID_CREDENTIALS");
    } finally {
      h.state.duringCompare = undefined;
    }
    expect(await h.counted(worker.email)).toBe(1);
    expect(await challengesOf(worker.userId)).toEqual([]);
  });

  it("answers 503 and writes nothing if the role differs on both runs", async () => {
    const worker = await h.user(await h.company(), "worker");
    const { users } = h.deps();
    const real = users.readSignInFacts;
    let reads = 0;
    // The first read is the one before the comparison; each read under the lock finds another role.
    const spy = vi.spyOn(users, "readSignInFacts").mockImplementation(async (uow, userId) => {
      const facts = await real.call(users, uow, userId);
      reads += 1;
      return facts === null || reads === 1 ? facts : { ...facts, role: reads === 2 ? "pm" : "ceo" };
    });
    try {
      expect(await refusal(attempt(worker.email))).toBe("SERVICE_BUSY");
    } finally {
      spy.mockRestore();
    }
    expect(reads).toBe(3);
    expect(await h.counted(worker.email)).toBe(1);
    expect(await challengesOf(worker.userId)).toEqual([]);
  });

  it("answers for the role read under the lock", async () => {
    const worker = await h.user(await h.company(), "worker");
    h.state.duringCompare = async () =>
      void (await h.owner("UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [worker.userId]));
    try {
      expect(await attempt(worker.email)).toEqual({ next: "set_up_by_email" });
    } finally {
      h.state.duringCompare = undefined;
    }
  });
});

describe("UC2-01 for an app user (§4.13)", () => {
  it("gives an enrolled CEO a challenge and takes the count back", async () => {
    const companyId = await h.company();
    const ceo = await h.user(companyId, "ceo", { enrolled: true });
    const answer = await attempt(ceo.email);
    expect(answer).toMatchObject({ next: "code" });
    expect(await challengesOf(ceo.userId)).toEqual([{ method: "app", ended: false }]);
    expect(await h.counted(ceo.email)).toBe(0);
    expect(await sessionsOf(ceo.userId)).toEqual([]);
    expect(h.audit(companyId)).toEqual([]);
  });

  it("asks for one set-up link in five minutes, and answers the same either way", async () => {
    const companyId = await h.company();
    const pm = await h.user(companyId, "pm");
    for (let i = 0; i < 2; i += 1) expect(await attempt(pm.email)).toEqual({ next: "set_up_by_email" });
    expect(h.events(companyId)).toEqual([
      { eventType: "PasswordLinkRequested", payload: { userId: pm.userId, purpose: "two_factor" } },
    ]);
    expect(await h.counted(pm.email)).toBe(0);
    expect(await h.counted(pm.email, "two_factor")).toBe(1);
    expect(h.state.logs.some((line) => line.includes("link_limit_reached"))).toBe(true);
  });
});

describe("UC2-01 for a site worker (§4.15)", () => {
  it("sends a code for a challenge, which is stored sealed", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const answer = await attempt(worker.email);
    expect(answer).toMatchObject({ next: "email_code" });
    expect(h.state.sent.at(-1)).toMatchObject({ kind: "sign_in_code", to: worker.email });
    expect(await challengesOf(worker.userId)).toEqual([{ method: "email", ended: false }]);
    expect(await sendsOf(worker.userId)).toEqual({ sends: 1, refunds: 0, asked: true });
    expect(await h.counted(worker.email)).toBe(0);
    const [stored] = await h.owner<{ box: Buffer }>("SELECT code_box AS box FROM identity.sign_in_challenges WHERE user_id = $1", [
      worker.userId,
    ]);
    expect(stored.box.toString("latin1")).not.toContain(h.codeSent());

    // One a minute: refused, nothing written, the count taken back.
    await expect(attempt(worker.email)).rejects.toMatchObject({ code: "EMAIL_CODE_WAIT" });
    expect(await challengesOf(worker.userId)).toHaveLength(1);
    expect(await h.counted(worker.email)).toBe(0);
  });

  it.each([
    ["refused", { sends: 0, refunds: 1, asked: true }],
    ["unknown", { sends: 1, refunds: 0, asked: true }],
  ] as const)("ends the challenge after a %s send and counts it as §4.15 says", async (failure, sends) => {
    const worker = await h.user(await h.company(), "worker");
    h.state.send = failure;
    try {
      await expect(attempt(worker.email)).rejects.toMatchObject({ code: "EMAIL_UNAVAILABLE", retryAfterSeconds: 60 });
    } finally {
      h.state.send = "ok";
    }
    expect(await challengesOf(worker.userId)).toEqual([{ method: "email", ended: true }]);
    expect(await sendsOf(worker.userId)).toEqual(sends);
    // The one-a-minute spacing stays.
    expect(await refusal(attempt(worker.email))).toBe("EMAIL_CODE_WAIT");
  });

  it("finishes what follows a slow send after the client has gone", async () => {
    const worker = await h.user(await h.company(), "worker");
    const client = fakeRequest();
    h.state.send = "refused";
    h.state.duringSend = async () => {
      client.close();
      await new Promise((resolve) => setTimeout(resolve, 300));
    };
    try {
      expect(await refusal(attempt(worker.email, PASSWORD, client.req))).toBe("EMAIL_UNAVAILABLE");
    } finally {
      h.state.send = "ok";
      h.state.duringSend = undefined;
    }
    expect(await sendsOf(worker.userId)).toEqual({ sends: 0, refunds: 1, asked: true });
    expect(await challengesOf(worker.userId)).toEqual([{ method: "email", ended: true }]);
  });

  it("keeps a refused send counted after ten refunds in a day", async () => {
    const worker = await h.user(await h.company(), "worker");
    await h.owner(
      "UPDATE identity.credentials SET email_code_refunds = array_fill(now() - interval '1 hour', ARRAY[10]) WHERE user_id = $1",
      [worker.userId],
    );
    h.state.send = "refused";
    try {
      expect(await refusal(attempt(worker.email))).toBe("EMAIL_UNAVAILABLE");
    } finally {
      h.state.send = "ok";
    }
    expect(await sendsOf(worker.userId)).toEqual({ sends: 1, refunds: 10, asked: true });
  });

  it("refuses at the guess limit without sending", async () => {
    const worker = await h.user(await h.company(), "worker");
    await h.owner(
      "UPDATE identity.credentials SET email_code_failures = array_fill(now() - interval '1 minute', ARRAY[5]) WHERE user_id = $1",
      [worker.userId],
    );
    const sent = h.state.sent.length;
    await expect(attempt(worker.email)).rejects.toMatchObject({ code: "TOO_MANY_ATTEMPTS", emailCode: true });
    expect(h.state.sent).toHaveLength(sent);
    expect(await h.counted(worker.email)).toBe(0);
  });
});

describe("UC2-01 with no e-mail service", () => {
  const bare = identityHarness({ emailService: false });

  it("tells a worker only after the right password, and writes nothing but the count taken back", async () => {
    const worker = await bare.user(await bare.company(), "worker");
    const sign = (password: string) => signIn(bare.deps(), request(), { email: worker.email, password });
    expect(await refusal(sign("wrong password!"))).toBe("INVALID_CREDENTIALS");
    expect(await refusal(sign(PASSWORD))).toBe("EMAIL_NOT_SET_UP");
    expect(await bare.counted(worker.email)).toBe(1);
    expect(await bare.owner("SELECT 1 FROM identity.sign_in_challenges WHERE user_id = $1", [worker.userId])).toEqual([]);
  });
});

describe("making a session (§5.5)", () => {
  it("writes the session, its audit entry and event, and signs a token that names it", async () => {
    const companyId = await h.company();
    const pm = await h.user(companyId, "pm");
    const made = await session(pm);
    const answer = await sessionAnswer(h.deps(), made);
    expect(answer.user).toEqual({ userId: pm.userId, companyId, role: "pm", displayName: "Ada" });
    await expect(verifyPlatformToken(answer.accessToken, { publicKey: h.publicKey as never })).resolves.toMatchObject({
      sub: pm.userId, company_id: companyId, role: "pm", sid: made.sessionId,
    });
    expect(h.audit(companyId)).toEqual([
      expect.objectContaining({ entryType: "session_started", sourceObjectId: made.sessionId }),
    ]);
    expect((h.audit(companyId))[0].metadata).toMatchObject({ userId: pm.userId, method: "email_code" });
    expect(h.events(companyId)).toEqual([
      { eventType: "SessionStarted", payload: { userId: pm.userId, sessionId: made.sessionId } },
    ]);
  });

  it("ends the least recently refreshed of twenty, one at a time under the user's lock", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const first = await session(worker);
    const second = await session(worker);
    for (let i = 0; i < 18; i += 1) await session(worker);
    // Refreshing the first makes the second the least recently refreshed.
    await refresh(first.refresh.token.reveal());
    await Promise.all([session(worker), session(worker)]);
    const rows = await sessionsOf(worker.userId);
    expect(rows.filter((row) => row.revoke_reason === null)).toHaveLength(20);
    expect(rows.find((row) => row.session_id === second.sessionId)?.revoke_reason).toBe("session_limit");
    expect(rows.find((row) => row.session_id === first.sessionId)?.revoke_reason).toBeNull();
    const ended = (h.events(companyId)).filter((event) => event.eventType === "SessionRevoked");
    expect(ended.map((event) => event.payload.reason)).toEqual(["session_limit", "session_limit"]);
  }, 60_000);
});

describe("a session the cap chose that a sign-out ended first", () => {
  it("is not claimed by the new session's audit entry", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const old = await session(worker);
    await signOut(h.deps(), request(), old.refresh.token.reveal());
    await h.inUnit(companyId, async (uow) => {
      await h.deps().users.lockUsers(uow, [worker.userId]);
      await makeSession(h.deps(), uow, {
        userId: worker.userId,
        method: "email_code",
        lifecycleVersion: 1,
        mayReplaceAuthenticator: false,
        endedSessionId: old.sessionId,
      });
    });
    expect(h.audit(companyId).at(-1)?.metadata).not.toHaveProperty("endedSessionId");
    expect(h.events(companyId).filter((event) => event.eventType === "SessionRevoked")).toHaveLength(1);
  });
});

describe("UC2-02, refresh", () => {
  it("rotates, and tells a second tab to try again", async () => {
    const worker = await h.user(await h.company(), "worker");
    const cookie = await cookieOf(worker);
    const answer = await refresh(cookie);
    expect(answer.refresh.token.reveal()).not.toBe(cookie);
    expect(await refusal(refresh(cookie))).toBe("REFRESH_SUPERSEDED");
    expect((await refresh(answer.refresh.token.reveal())).user.userId).toBe(worker.userId);
    expect((await sessionsOf(worker.userId))[0].revoke_reason).toBeNull();
  });

  it("lets one of two simultaneous uses of a token through", async () => {
    const worker = await h.user(await h.company(), "worker");
    const cookie = await cookieOf(worker);
    const answers = await Promise.all([refusal(refresh(cookie)), refusal(refresh(cookie))]);
    expect(answers.sort()).toEqual(["REFRESH_SUPERSEDED", "ok"]);
    expect((await sessionsOf(worker.userId))[0].revoke_reason).toBeNull();
  });

  it("revokes the session when a rotated token comes back after ten seconds", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const cookie = await cookieOf(worker);
    const next = (await refresh(cookie)).refresh.token.reveal();
    await new Promise((resolve) => setTimeout(resolve, 10_500));
    expect(await refusal(refresh(cookie))).toBe("UNAUTHENTICATED");
    expect((await sessionsOf(worker.userId))[0].revoke_reason).toBe("token_reuse");
    expect(await refusal(refresh(next))).toBe("UNAUTHENTICATED");
    expect((h.audit(companyId)).at(-1)).toMatchObject({ entryType: "session_token_reused", actorRole: "system" });
    expect(h.state.logs.some((line) => line.includes("refresh_token_reused"))).toBe(true);
  }, 30_000);

  const set = (status: string, version: number) =>
    `UPDATE tenant.companies SET status = '${status}', lifecycle_version = ${version}, status_changed_at = clock_timestamp() WHERE company_id = $1`;
  it.each([
    ["a suspended company", [set("suspended", 2)], "TENANT_SUSPENDED"],
    ["a company suspended and back", [set("suspended", 2), set("active", 3)], "UNAUTHENTICATED"],
    ["an archived user", ["UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE company_id = $1"], "UNAUTHENTICATED"],
  ])("ends for %s", async (_case, changes, code) => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const cookie = await cookieOf(worker);
    for (const change of changes) await h.owner(change, [companyId]);
    expect(await refusal(refresh(cookie))).toBe(code);
  });

  it("refuses with no cookie", async () => {
    expect(await refusal(refresh(undefined))).toBe("UNAUTHENTICATED");
  });
});

describe("UC2-03, sign-out", () => {
  it("ends the session for the current token, as the user", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const cookie = await cookieOf(worker);
    await signOut(h.deps(), request(), cookie);
    await signOut(h.deps(), request(), cookie);
    await signOut(h.deps(), request(), "nonsense");
    await signOut(h.deps(), request(), undefined);
    expect((await sessionsOf(worker.userId))[0].revoke_reason).toBe("logout");
    const entries = (h.audit(companyId)).filter((entry) => entry.entryType === "session_revoked");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorRole: "worker", metadata: { reason: "logout", count: 1 } });
    expect(entries[0].metadata).not.toHaveProperty("userId");
    expect(await refusal(refresh(cookie))).toBe("UNAUTHENTICATED");
  });

  it("ends it for a rotated token too, as the system", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const cookie = await cookieOf(worker);
    await refresh(cookie);
    await signOut(h.deps(), request(), cookie);
    expect((await sessionsOf(worker.userId))[0].revoke_reason).toBe("logout");
    expect((h.audit(companyId)).at(-1)).toMatchObject({
      entryType: "session_revoked",
      actorRole: "system",
      metadata: { userId: worker.userId },
    });
  });
});

describe("UC2-04 and UC2-05, revoking", () => {
  it("ends every session and live challenge, with one entry and one event", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    await session(worker);
    await session(worker);
    await attempt(worker.email);
    await revokeOwnSessions(h.deps(), userContext(worker));
    expect((await sessionsOf(worker.userId)).map((row) => row.revoke_reason)).toEqual(["revoke_all", "revoke_all"]);
    expect(await challengesOf(worker.userId)).toEqual([{ method: "email", ended: true }]);
    expect((h.audit(companyId)).at(-1)).toMatchObject({ metadata: { reason: "revoke_all", count: 2 } });
    const revoked = (h.events(companyId)).filter((event) => event.eventType === "SessionRevoked");
    expect(revoked.map((event) => event.payload)).toEqual([
      { userId: worker.userId, sessionId: null, reason: "revoke_all", count: 2 },
    ]);
    const entries = (h.audit(companyId)).length;
    await revokeOwnSessions(h.deps(), userContext(worker));
    expect(h.audit(companyId)).toHaveLength(entries);
  });

  it("lets a CEO end their own sessions through UC2-05", async () => {
    const ceo = await h.user(await h.company(), "ceo", { enrolled: true });
    await session(ceo);
    await revokeUserSessions(h.deps(), userContext(ceo), ceo.userId);
    expect((await sessionsOf(ceo.userId)).map((row) => row.revoke_reason)).toEqual(["revoke_all"]);
  });

  it("is the CEO's for their own company only, and counts 0 where only a challenge ends", async () => {
    const companyId = await h.company();
    const ceo = await h.user(companyId, "ceo", { enrolled: true });
    const pm = await h.user(companyId, "pm");
    const worker = await h.user(companyId, "worker");
    const stranger = await h.user(await h.company(), "worker");
    await attempt(worker.email);
    expect(await refusal(revokeUserSessions(h.deps(), userContext(pm), worker.userId))).toBe("FORBIDDEN");
    expect(await refusal(revokeUserSessions(h.deps(), userContext({ ...pm, role: "ceo" }), worker.userId))).toBe("FORBIDDEN");
    expect(await refusal(revokeUserSessions(h.deps(), userContext(ceo), stranger.userId))).toBe("NOT_FOUND");
    await revokeUserSessions(h.deps(), userContext(ceo), worker.userId);
    expect((h.audit(companyId)).at(-1)).toMatchObject({ actorRole: "ceo", metadata: { count: 0 } });
    expect((h.events(companyId)).filter((event) => event.eventType === "SessionRevoked")).toEqual([]);
  });
});

describe("what is written down (INV2-4, INV2-5)", () => {
  it("has no address, password, code, token or hash in a log, an audit entry or an event", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    h.state.logs.length = 0;
    await refusal(attempt(worker.email, "a wrong password"));
    const answer = await attempt(worker.email);
    const made = await session(worker);
    const cookie = made.refresh.token.reveal();
    await refresh(cookie);
    await signOut(h.deps(), request(), cookie);
    const written = JSON.stringify([h.state.logs, h.audit(companyId), h.events(companyId)]);
    const secrets = [worker.email, PASSWORD, "a wrong password", h.codeSent(), "$2b$12$", cookie.split(".")[1]];
    if (answer.next !== "set_up_by_email") secrets.push(answer.challenge.reveal().split(".")[1]);
    for (const secret of secrets) expect(written.includes(secret), secret.slice(0, 4)).toBe(false);
  });
});
