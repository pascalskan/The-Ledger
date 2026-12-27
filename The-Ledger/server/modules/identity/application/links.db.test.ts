import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { identityHarness, PASSWORD, refusal, request } from "../use-case-harness.test";
import { boxAad, newToken, sha256 } from "./context";
import { requestPasswordReset, setPasswordByLink } from "./links";
import { createResetBucket } from "./reset-bucket";
import { signIn } from "./sign-in";
import { startTwoFactorSetup } from "./two-factor";

// UC2-06, UC2-07, UC2-19 and UC2-20 against the real database: the API's units as ledger_app and
// the subscribers' as ledger_worker.

const h = identityHarness();
const unconfigured = identityHarness({ emailService: false });
type Person = Awaited<ReturnType<typeof h.user>>;
const NEW_PASSWORD = "another long password";

beforeEach(() => {
  h.state.now = new Date();
  h.state.send = "ok";
  h.state.duringSend = undefined;
});

const invited = (companyId: string, role: "ceo" | "pm" | "worker" = "worker") =>
  h.user(companyId, role, { active: false });
const deliver = (user: Person, purpose: "invitation" | "reset" | "two_factor" = "invitation") =>
  h.deliver("PasswordLinkRequested", user.companyId, { userId: user.userId, purpose });
const sentTo = (email: string) =>
  h.state.sent.filter((message) => "link" in message && message.to === email) as unknown as {
    kind: string;
    link: string;
  }[];
const lastToken = (email: string) => sentTo(email).at(-1)!.link.split("#token=")[1];
const tokens = (userId: string) =>
  h.owner<{ purpose: string; live: boolean; used: boolean }>(
    `SELECT purpose, used_at IS NULL AND superseded_at IS NULL AS live, used_at IS NOT NULL AS used
       FROM identity.password_tokens WHERE user_id = $1 ORDER BY created_at, purpose`,
    [userId],
  );
const liveTokens = async (userId: string) => (await tokens(userId)).filter((token) => token.live);
const set = (token: string, password = NEW_PASSWORD) => setPasswordByLink(h.deps(), request(), { token, password });
const account = async (userId: string) =>
  (
    await h.owner<{ status: string; password_hash: string | null; sessions: number }>(
      `SELECT u.status, c.password_hash,
          (SELECT count(*)::int FROM identity.sessions s WHERE s.user_id = u.user_id AND s.revoked_at IS NULL) AS sessions
         FROM identity.users u LEFT JOIN identity.credentials c USING (company_id, user_id) WHERE u.user_id = $1`,
      [userId],
    )
  )[0];
const linkEvents = (companyId: string) =>
  h.events(companyId).filter((event) => event.eventType === "PasswordLinkRequested");
const archive = (userId: string) =>
  h.owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [userId]);
const suspend = (companyId: string) =>
  h.owner(
    "UPDATE tenant.companies SET status = 'suspended', status_changed_at = now(), lifecycle_version = lifecycle_version + 1 WHERE company_id = $1",
    [companyId],
  );

async function session(user: Person, lifecycleVersion = 1): Promise<void> {
  await h.inUnit(user.companyId, async (uow) => {
    const expiry = new Date(Date.now() + 3_600_000);
    const made = await h.deps().sessions.insertSession(uow, {
      userId: user.userId,
      lifecycleVersion,
      absoluteExpiresAt: expiry,
      mayReplaceAuthenticator: false,
    });
    await h.deps().sessions.insertRefreshToken(uow, made.sessionId, newToken(user.companyId).hash, expiry);
  });
}

/** `after` runs once, after the use case's first unit. */
function afterFirstUnit(after: () => Promise<unknown>) {
  const { run } = h.deps();
  let done = false;
  return {
    ...h.deps(),
    run: (async (context, work) => {
      const result = await run(context, work);
      if (!done) {
        done = true;
        await after();
      }
      return result;
    }) as typeof run,
  };
}

describe("requestPasswordReset", () => {
  const ask = (email: string, deps = h.deps()) => requestPasswordReset(deps, request(), { email });

  it("records an event for a user who may sign in, and answers the same for every other address", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const archived = await h.user(companyId, "worker");
    await archive(archived.userId);
    await expect(ask(worker.email.toUpperCase())).resolves.toBeUndefined();
    await expect(ask(archived.email)).resolves.toBeUndefined();
    await expect(ask(`nobody-${randomUUID()}@example.test`)).resolves.toBeUndefined();
    expect(linkEvents(companyId)).toEqual([
      { eventType: "PasswordLinkRequested", payload: { userId: worker.userId, purpose: "reset" } },
    ]);
    expect(h.audit(companyId).filter((entry) => entry.sourceObjectId === worker.userId)).toEqual([]);
  });

  it("does nothing over the address's limit, and nothing for a suspended company", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    await ask(worker.email);
    await expect(ask(worker.email)).resolves.toBeUndefined();
    expect(linkEvents(companyId)).toHaveLength(1);
    expect(await h.counted(worker.email, "reset")).toBe(1);
    expect(await h.counted(worker.email, "invitation")).toBeUndefined();

    const other = await h.user(await h.company(), "worker");
    await suspend(other.companyId);
    await ask(other.email);
    expect(linkEvents(other.companyId)).toEqual([]);
  });

  it("refuses the process's thirty-first request before any database work", async () => {
    const deps = { ...h.deps(), resetBucket: createResetBucket() };
    const email = `flood-${randomUUID()}@example.test`;
    for (let i = 0; i < 30; i += 1) await ask(email, deps);
    const sent = await h.statementsDuring(async () => {
      expect(await refusal(ask(email, deps))).toBe("SERVICE_BUSY");
    });
    expect(sent).toEqual([]);
  });

  it("refuses a body of another shape", async () => {
    expect(await refusal(ask("not an address"))).toBe("InvalidValueError");
    expect(await refusal(requestPasswordReset(h.deps(), request(), {}))).toBe("VALIDATION_ERROR");
  });
});

describe("the delivery of a link (UC2-19)", () => {
  it("sends first, then writes the token, and a second delivery supersedes the first", async () => {
    const user = await invited(await h.company());
    h.state.duringSend = async () => expect(await tokens(user.userId)).toEqual([]);
    await deliver(user, "reset");
    h.state.duringSend = undefined;
    expect(sentTo(user.email)[0].kind).toBe("invitation");
    await deliver(user);
    expect(await tokens(user.userId)).toEqual([
      { purpose: "invitation", live: false, used: false },
      { purpose: "invitation", live: true, used: false },
    ]);
  });

  it("keeps one live link when two deliveries run at once, with and without an older one", async () => {
    const user = await invited(await h.company());
    for (let round = 0; round < 2; round += 1) {
      const outcomes = await Promise.allSettled([deliver(user), deliver(user)]);
      expect(outcomes.some((outcome) => outcome.status === "fulfilled")).toBe(true);
      expect(await liveTokens(user.userId)).toHaveLength(1);
    }
  });

  it("writes nothing for a send that fails", async () => {
    const user = await invited(await h.company());
    h.state.send = "unknown";
    await expect(deliver(user)).rejects.toThrow();
    expect(await tokens(user.userId)).toEqual([]);
  });

  it.each([
    ["was archived", (user: Person) => archive(user.userId)],
    [
      "moved to another address",
      (user: Person) =>
        h.owner("UPDATE identity.sign_in_addresses SET email = $2 WHERE user_id = $1", [
          user.userId,
          `moved-${user.email}`,
        ]),
    ],
  ])("writes nothing if the user %s during the send", async (_label, change) => {
    const user = await invited(await h.company());
    h.state.duringSend = async () => void (await change(user));
    await deliver(user);
    expect(sentTo(user.email)).toHaveLength(1);
    expect(await tokens(user.userId)).toEqual([]);
  });

  it("chooses the kind by the status now, and sends nothing no longer wanted", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const pm = await h.user(companyId, "pm");
    await deliver(worker, "invitation");
    await deliver(worker, "two_factor");
    expect(sentTo(worker.email)).toEqual([]);
    await deliver(pm, "two_factor");
    await deliver(pm, "reset");
    expect(sentTo(pm.email).map((message) => message.kind)).toEqual(["two_factor", "reset"]);
    expect(await liveTokens(pm.userId)).toHaveLength(2);
  });

  it("makes no token where there is no e-mail service, and says which user in one line", async () => {
    const companyId = await unconfigured.company();
    const user = await unconfigured.user(companyId, "worker", { active: false });
    await unconfigured.deliver("PasswordLinkRequested", companyId, { userId: user.userId, purpose: "invitation" });
    expect(await unconfigured.owner("SELECT 1 FROM identity.password_tokens WHERE user_id = $1", [user.userId])).toEqual(
      [],
    );
    const lines = unconfigured.state.logs.filter((line) => line.includes("password_link_not_sent"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(user.userId);
    expect(lines[0]).not.toContain(user.email);
  });
});

describe("setPasswordByLink", () => {
  it("activates an invited person once, without signing them in", async () => {
    const user = await invited(await h.company());
    await deliver(user);
    const token = lastToken(user.email);
    await expect(set(token)).resolves.toEqual({ next: null });
    expect(await account(user.userId)).toMatchObject({ status: "active", sessions: 0 });
    expect(h.audit(user.companyId).at(-1)).toMatchObject({
      entryType: "password_set",
      sourceObjectId: user.userId,
      previousValue: { status: "invited" },
      newValue: { status: "active" },
    });
    expect(await refusal(set(token))).toBe("INVALID_LINK");
    await expect(signIn(h.deps(), request(), { email: user.email, password: NEW_PASSWORD })).resolves.toMatchObject({
      next: "email_code",
    });
    expect(JSON.stringify([h.audit(user.companyId), h.events(user.companyId)])).not.toContain(token);
  });

  it("lets one of two uses of a link at once through", async () => {
    const user = await invited(await h.company());
    await deliver(user);
    const token = lastToken(user.email);
    const answers = await Promise.all([refusal(set(token)), refusal(set(token, "a third long password"))]);
    expect(answers.sort()).toEqual(["INVALID_LINK", "ok"]);
  });

  it("ends the sessions on a reset and clears the sign-in block", async () => {
    const user = await h.user(await h.company(), "worker");
    await session(user);
    await h.owner(
      `INSERT INTO identity.sign_in_attempts (address_hash, purpose, failure_count, window_started_at, blocked_until)
       VALUES ($1, 'sign_in', 5, now(), now() + interval '15 minutes')`,
      [sha256(user.email)],
    );
    await deliver(user, "reset");
    await set(lastToken(user.email));
    expect(await account(user.userId)).toMatchObject({ status: "active", sessions: 0 });
    expect(await h.counted(user.email)).toBe(0);
    expect(h.audit(user.companyId).at(-1)).toMatchObject({
      entryType: "password_reset_completed",
      metadata: { revokedSessions: 1 },
    });
    expect(h.events(user.companyId).at(-1)).toMatchObject({
      eventType: "SessionRevoked",
      payload: { userId: user.userId, reason: "password_reset", count: 1 },
    });
    expect(await refusal(signIn(h.deps(), request(), { email: user.email, password: PASSWORD }))).toBe(
      "INVALID_CREDENTIALS",
    );
  });

  it("hands a CEO or project manager with no app a set-up token that works", async () => {
    const user = await invited(await h.company(), "pm");
    await deliver(user);
    const answer = await set(lastToken(user.email));
    if (answer.next === null) throw new Error("expected a set-up token");
    await expect(
      startTwoFactorSetup(h.deps(), request(), { setupToken: answer.setupToken.reveal(), password: NEW_PASSWORD }),
    ).resolves.toHaveProperty("secret");

    const enrolled = await h.user(await h.company(), "ceo", { enrolled: true });
    await deliver(enrolled, "reset");
    await expect(set(lastToken(enrolled.email))).resolves.toEqual({ next: null });
  });

  it("answers a bad password, a bad token and a set-up link with no password work", async () => {
    const user = await h.user(await h.company(), "pm");
    await deliver(user, "two_factor");
    const turns = h.state.turns;
    expect(await refusal(set(lastToken(user.email)))).toBe("INVALID_LINK");
    expect(await refusal(set("nonsense"))).toBe("INVALID_LINK");
    expect(await refusal(set(newToken(randomUUID()).token.reveal()))).toBe("INVALID_LINK");
    expect(await refusal(set(newToken(user.companyId).token.reveal(), "short"))).toBe("InvalidValueError");
    expect(h.state.turns).toBe(turns);
  });

  it.each([
    [
      "a newer link took its place",
      (user: Person) =>
        h.owner("UPDATE identity.password_tokens SET superseded_at = now() WHERE user_id = $1", [user.userId]),
    ],
    ["the user was archived", (user: Person) => archive(user.userId)],
    [
      "the address changed",
      (user: Person) =>
        h.owner("UPDATE identity.sign_in_addresses SET email = $2 WHERE user_id = $1", [
          user.userId,
          `new-${user.email}`,
        ]),
    ],
  ])("writes nothing if, since the first read, %s", async (_label, change) => {
    const user = await invited(await h.company());
    await deliver(user);
    const token = lastToken(user.email);
    const deps = afterFirstUnit(() => change(user));
    expect(await refusal(setPasswordByLink(deps, request(), { token, password: NEW_PASSWORD }))).toBe("INVALID_LINK");
    expect(await account(user.userId)).toMatchObject({ password_hash: null });
  });

  it("keeps the link of a suspended company for later", async () => {
    const user = await invited(await h.company());
    await deliver(user);
    await suspend(user.companyId);
    expect(await refusal(set(lastToken(user.email)))).toBe("TENANT_SUSPENDED");
    expect(await liveTokens(user.userId)).toHaveLength(1);
    expect(await account(user.userId)).toMatchObject({ status: "invited", password_hash: null });
  });
});

describe("an invitation once the account is active", () => {
  const written = async (user: Person) => ({
    account: await account(user.userId),
    audit: h.audit(user.companyId).length,
    events: h.events(user.companyId).length,
  });

  it("answers as a bad link and writes nothing", async () => {
    const user = await h.user(await h.company(), "worker");
    const { token, hash } = newToken(user.companyId);
    await h.inUnit(user.companyId, (uow) =>
      h.deps().links.insertLinkToken(uow, { userId: user.userId, purpose: "invitation", tokenHash: hash, addressHash: sha256(user.email) }),
    );
    await session(user);
    const before = await written(user);
    expect(await refusal(set(token.reveal()))).toBe("INVALID_LINK");
    expect(await written(user)).toEqual(before);
    expect(await liveTokens(user.userId)).toHaveLength(1);
  });

  it("is still what brings a reactivated person back", async () => {
    const user = await h.user(await h.company(), "worker");
    await h.inUnit(user.companyId, async (uow) => {
      const deps = h.deps();
      await deps.users.deactivateUser(uow, user.userId, await deps.users.readNow(uow));
      await deps.users.reactivateUser(uow, user.userId);
    });
    await deliver(user);
    await expect(set(lastToken(user.email))).resolves.toEqual({ next: null });
    expect(await account(user.userId)).toMatchObject({ status: "active" });
  });

  it("is what a resend delivered while the password was being set leaves behind", async () => {
    const user = await invited(await h.company());
    await deliver(user);
    const first = lastToken(user.email);
    await h.owner(
      `INSERT INTO identity.sign_in_attempts (address_hash, purpose, failure_count, window_started_at)
       VALUES ($1, 'sign_in', 1, now())`,
      [sha256(user.email)],
    );
    const waiting = async () =>
      (await h.owner("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"))
        .length;
    const { setting, delivering } = await h.withOwner(async (holder) => {
      await holder("BEGIN");
      // The password's unit stops here, its link already marked used and not yet committed.
      await holder("SELECT 1 FROM identity.sign_in_attempts WHERE address_hash = $1 FOR UPDATE", [sha256(user.email)]);
      const setting = set(first);
      await expect.poll(waiting).toBe(1);
      // Reads `invited`, then waits for the used link's row before writing its own.
      const delivering = deliver(user);
      await expect.poll(waiting).toBe(2);
      await holder("COMMIT");
      return { setting, delivering };
    });
    await setting;
    await delivering;
    expect(await liveTokens(user.userId)).toEqual([{ purpose: "invitation", live: true, used: false }]);
    const before = await written(user);
    expect(await refusal(set(lastToken(user.email), "a third long password"))).toBe("INVALID_LINK");
    expect(await written(user)).toEqual(before);
  });
});

describe("the challenges open when a password is set (§4.12)", () => {
  it("are ended, not only left to fail on the new password", async () => {
    const user = await h.user(await h.company(), "worker");
    const { token, hash } = newToken(user.companyId);
    await h.inUnit(user.companyId, async (uow) => {
      const deps = h.deps();
      await deps.twoFactor.insertChallenge(uow, {
        challengeId: randomUUID(),
        userId: user.userId,
        tokenHash: randomBytes(32),
        method: "email",
        passwordCheckedAt: await deps.users.readNow(uow),
        code: deps.auth.seal(randomBytes(6), boxAad(user.userId)),
      });
      await deps.links.insertLinkToken(uow, { userId: user.userId, purpose: "reset", tokenHash: hash, addressHash: sha256(user.email) });
    });
    await set(token.reveal());
    expect(
      await h.owner("SELECT ended_at IS NOT NULL AS ended FROM identity.sign_in_challenges WHERE user_id = $1", [user.userId]),
    ).toEqual([{ ended: true }]);
  });
});

describe("the sessions of a suspended company (UC2-20)", () => {
  const suspended = (companyId: string, lifecycleVersion: number) =>
    h.deliver("TenantSuspended", companyId, { companyId, lifecycleVersion });

  it("revokes those made before the event's version, once", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    await session(worker, 1);
    await session(worker, 1);
    await session(worker, 3);
    await suspended(companyId, 2);
    expect(await account(worker.userId)).toMatchObject({ sessions: 1 });
    const written = () => [h.audit(companyId).length, h.events(companyId).length];
    expect(h.audit(companyId).at(-1)).toMatchObject({
      entryType: "tenant_sessions_revoked",
      sourceObjectType: "Company",
      metadata: { count: 2, lifecycleVersion: 2 },
    });
    expect(h.events(companyId).at(-1)).toEqual({
      eventType: "SessionRevoked",
      payload: { userId: null, sessionId: null, reason: "tenant_suspended", count: 2 },
    });
    const before = written();
    await suspended(companyId, 2);
    expect(written()).toEqual(before);
  });
});
