import { createHash, createHmac, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { bind, createExecutionContext, toCompanyId } from "../../../platform/testing/index";
import { totpCode, totpStep } from "../domain/totp";
import { identityHarness, PASSWORD, refusal, request } from "../use-case-harness.test";
import { changeRole, deactivateUser, getReactivationCheck, reactivateUser } from "./account-changes";
import { newToken } from "./context";
import { archivedEquipmentPort, archivedWorkPort, type ArchivedWork } from "./ports";
import { signIn } from "./sign-in";
import { createUser, getOwnContext, getUser, listUsers, resendInvitation } from "./users";
import { startTwoFactorSetup } from "./two-factor";

// UC2-08 to UC2-14, UC2-26 and UC2-27 against the real database.

const h = identityHarness();
const item = (n: number) => ({ assignmentId: `a${n}`, jobId: `j${n}`, jobName: `Job ${n}`, jobStatus: "completed", overrideRate: "12.50" });
const work: ArchivedWork = {
  profile: { type: "worker", classification: "Electrician", baseRate: "20.00" },
  assignments: { items: Array.from({ length: 201 }, (_, n) => ({ ...item(n), secret: "no" })), truncated: false },
  managedJobs: { items: [{ jobId: "m1", name: "Managed", status: "pending_closure" }], truncated: false },
  managedSites: { items: [], truncated: true },
  openShift: null,
};
const provided = identityHarness({
  providers: [
    {
      name: "operational",
      providesPorts: [
        bind(archivedWorkPort, () => ({ describe: async () => work })),
        bind(archivedEquipmentPort, () => ({
          describe: async () => ({
            assetAssignments: { items: [], truncated: false },
            vans: { items: [{ locationId: "v1", name: "Van 1" }], truncated: false },
          }),
        })),
      ],
    },
  ],
});
type Person = Awaited<ReturnType<typeof h.user>>;

beforeEach(() => {
  h.state.now = new Date();
});

const hmac = (key: Uint8Array, message: Uint8Array) => createHmac("sha1", key).update(message).digest();
const codeFor = (secret: Uint8Array) => totpCode(secret, totpStep(h.state.now!), hmac);
const tick = () => {
  h.state.now = new Date(h.state.now!.getTime() + 90_000);
};
const again = (ceo: Person) => {
  tick();
  return { currentPassword: PASSWORD, code: codeFor(ceo.secret) };
};
const contextOf = (user: Person) =>
  createExecutionContext({
    companyId: toCompanyId(user.companyId),
    actor: { kind: "user", userId: user.userId, role: user.role },
  });
const address = () => `n${randomUUID().slice(0, 12)}@example.test`;

async function company() {
  const companyId = await h.company();
  const ceo = await h.user(companyId, "ceo", { enrolled: true });
  return { companyId, ceo };
}

const create = (ceo: Person, fields: Record<string, unknown> = {}) =>
  createUser(h.deps(), request(), contextOf(ceo), { displayName: "Bo", email: address(), role: "worker", ...fields });
const archive = (ceo: Person, userId: string, body?: unknown) =>
  deactivateUser(h.deps(), request(), contextOf(ceo), userId, body);
const role = (ceo: Person, userId: string, to: string, body: object = again(ceo)) =>
  changeRole(h.deps(), request(), contextOf(ceo), userId, { role: to, ...body });
const reactivate = (ceo: Person, userId: string, fields: Record<string, unknown> = {}) =>
  reactivateUser(h.deps(), request(), contextOf(ceo), userId, { role: "worker", ...again(ceo), ...fields });

const row = async (userId: string) =>
  (
    await h.owner<Record<string, unknown>>(
      `SELECT u.status, r.role, a.email, a.released_at, c.password_hash,
              t.confirmed_at IS NOT NULL AS enrolled,
              (SELECT count(*)::int FROM identity.sessions s WHERE s.user_id = u.user_id AND s.revoked_at IS NULL) AS sessions
         FROM identity.users u
         JOIN identity.user_roles r USING (company_id, user_id)
         JOIN identity.sign_in_addresses a USING (company_id, user_id)
         LEFT JOIN identity.credentials c USING (company_id, user_id)
         LEFT JOIN identity.authenticators t USING (company_id, user_id)
        WHERE u.user_id = $1`,
      [userId],
    )
  )[0];
const users = async (companyId: string) =>
  (await h.owner<{ n: number }>("SELECT count(*)::int AS n FROM identity.users WHERE company_id = $1", [companyId]))[0].n;
const clearLimit = (email: string) =>
  h.owner("UPDATE identity.sign_in_attempts SET failure_count = 0, blocked_until = NULL WHERE address_hash = $1", [
    createHash("sha256").update(email).digest(),
  ]);

async function session(user: Person): Promise<void> {
  await h.inUnit(user.companyId, async (uow) => {
    const made = await h.deps().sessions.insertSession(uow, {
      userId: user.userId,
      lifecycleVersion: 1,
      absoluteExpiresAt: new Date(Date.now() + 3_600_000),
      mayReplaceAuthenticator: false,
    });
    await h.deps().sessions.insertRefreshToken(uow, made.sessionId, newToken(user.companyId).hash, new Date(Date.now() + 3_600_000));
  });
}

describe("createUser", () => {
  it("makes an invited user with its audit entry and both events, with no password work", async () => {
    const { companyId, ceo } = await company();
    const turns = h.state.turns;
    const email = address();
    const { userId } = await create(ceo, { email: `  ${email.toUpperCase()} ` });
    expect(h.state.turns).toBe(turns);
    expect(await row(userId)).toMatchObject({ status: "invited", role: "worker", email });
    expect(h.audit(companyId).at(-1)).toMatchObject({
      entryType: "user_created",
      sourceObjectId: userId,
      newValue: { role: "worker", status: "invited" },
    });
    expect(h.events(companyId).slice(-2)).toEqual([
      { eventType: "UserCreated", payload: { userId, role: "worker" } },
      { eventType: "PasswordLinkRequested", payload: { userId, purpose: "invitation" } },
    ]);
    expect(JSON.stringify([h.audit(companyId), h.events(companyId)])).not.toContain(email);
  });

  it("asks a new CEO's creator for the password and the code, and writes nothing without them", async () => {
    const { companyId, ceo } = await company();
    expect(await refusal(create(ceo, { role: "ceo" }))).toBe("PASSWORD_REQUIRED");
    expect(await refusal(create(ceo, { role: "ceo", currentPassword: PASSWORD }))).toBe("CODE_REQUIRED");
    expect(await refusal(create(ceo, { role: "ceo", ...again(ceo), currentPassword: "wrong" }))).toBe("PASSWORD_INCORRECT");
    expect(await users(companyId)).toBe(1);
    const { userId } = await create(ceo, { role: "ceo", ...again(ceo) });
    expect(await row(userId)).toMatchObject({ role: "ceo", status: "invited" });
  });

  it("refuses anyone but an active CEO, whatever the token says", async () => {
    const { companyId, ceo } = await company();
    const pm = await h.user(companyId, "pm");
    expect(await refusal(create(pm))).toBe("FORBIDDEN");
    expect(await refusal(create({ ...pm, role: "ceo" }))).toBe("FORBIDDEN");
    expect(await refusal(create(ceo, { role: "owner" }))).toBe("InvalidValueError");
    expect(await users(companyId)).toBe(2);
  });

  it("never queues a body of another shape for a password turn", async () => {
    const { ceo } = await company();
    const turns = h.state.turns;
    expect(await refusal(create(ceo, { role: "ceo", ...again(ceo), extra: 1 }))).toBe("VALIDATION_ERROR");
    expect(await refusal(create(ceo, { role: "ceo", ...again(ceo), displayName: "x".repeat(1001) }))).toBe("VALIDATION_ERROR");
    expect(h.state.turns).toBe(turns);
  });

  it("names an archived holder of the address only inside the company, and writes nothing", async () => {
    const { companyId, ceo } = await company();
    const other = await company();
    const leaver = await h.user(companyId, "worker");
    await archive(ceo, leaver.userId);
    const before = await users(companyId);
    const refused = await create(ceo, { email: leaver.email }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: "ADDRESS_ARCHIVED", userId: leaver.userId });
    const elsewhere = await create(other.ceo, { email: leaver.email }).catch((e: unknown) => e);
    expect(elsewhere).toMatchObject({ code: "ADDRESS_IN_USE", userId: undefined });
    expect(await refusal(create(ceo, { email: ceo.email }))).toBe("ADDRESS_IN_USE");
    expect(await users(companyId)).toBe(before);
    expect(await users(other.companyId)).toBe(1);
  });

  it("lets one of two creations with one address through", async () => {
    const { companyId, ceo } = await company();
    const email = address();
    const answers = await Promise.all([refusal(create(ceo, { email })), refusal(create(ceo, { email }))]);
    expect(answers.sort()).toEqual(["ADDRESS_IN_USE", "ok"]);
    expect(await users(companyId)).toBe(2);
  });

  it("counts invitations per address, so that create, cancel, create cannot flood an inbox", async () => {
    const { companyId, ceo } = await company();
    const email = address();
    const { userId } = await create(ceo, { email });
    await archive(ceo, userId);
    const refused = await create(ceo, { email }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: "INVITATION_LIMIT" });
    expect((refused as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(200);
    expect(await users(companyId)).toBe(2);
  });
});

describe("reading users", () => {
  it("lists a company's own users in pages, archived ones included", async () => {
    const { companyId, ceo } = await company();
    const made = [ceo.userId];
    for (let n = 0; n < 4; n += 1) made.push((await h.user(companyId, "worker")).userId);
    await archive(ceo, made[2]);
    await company();
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listUsers(h.deps(), contextOf(ceo), { limit: "2", cursor });
      seen.push(...page.data.map((user) => user.userId));
      cursor = page.pagination.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen).toEqual(made);
    const all = await listUsers(h.deps(), contextOf(ceo), {});
    expect(all.data[2]).toMatchObject({ status: "deactivated", canReactivate: true, twoFactorEnabled: false });
    expect(all.data[0]).toMatchObject({ twoFactorEnabled: true, canReactivate: false });
  });

  it.each([
    ["month 13", "2026-13-01 00:00:00+00"],
    ["30 February", "2026-02-30 00:00:00+00"],
    ["text", "soon"],
  ])("refuses a cursor with %s before it reaches the database", async (_label, createdAt) => {
    const { ceo } = await company();
    const cursor = Buffer.from(JSON.stringify({ createdAt, userId: ceo.userId })).toString("base64url");
    expect(await refusal(listUsers(h.deps(), contextOf(ceo), { cursor }))).toBe("VALIDATION_ERROR");
  });

  it("answers another company's user as an unknown one", async () => {
    const { ceo } = await company();
    const other = await company();
    for (const id of [other.ceo.userId, randomUUID(), "nonsense"]) {
      expect(await refusal(getUser(h.deps(), contextOf(ceo), id))).toBe("NOT_FOUND");
    }
    await expect(getUser(h.deps(), contextOf(ceo), ceo.userId.toUpperCase())).resolves.toMatchObject({
      userId: ceo.userId,
      addressHistory: [],
    });
  });

  it("tells a signed-in person who they are", async () => {
    const { companyId, ceo } = await company();
    await expect(getOwnContext(h.deps(), contextOf(ceo))).resolves.toEqual({
      userId: ceo.userId,
      companyId,
      role: "ceo",
      displayName: "Ada",
      twoFactorEnabled: true,
    });
  });

  it("answers a caller archived since the platform checked them that their session has ended", async () => {
    const { ceo, companyId } = await company();
    const worker = await h.user(companyId, "worker");
    await archive(ceo, worker.userId, undefined);
    expect(await refusal(getOwnContext(h.deps(), contextOf(worker)))).toBe("UNAUTHENTICATED");
  });
});

describe("resendInvitation", () => {
  it("counts, records and audits, and refuses the second one inside five minutes with nothing written", async () => {
    const { companyId, ceo } = await company();
    const invited = await h.user(companyId, "worker", { active: false });
    await resendInvitation(h.deps(), contextOf(ceo), invited.userId);
    expect(h.audit(companyId).at(-1)).toMatchObject({ entryType: "user_invitation_requested", sourceObjectId: invited.userId });
    const written = h.events(companyId).length;
    expect(await refusal(resendInvitation(h.deps(), contextOf(ceo), invited.userId))).toBe("INVITATION_LIMIT");
    expect(h.events(companyId)).toHaveLength(written);
    const lines = () => h.state.logs.filter((line) => line.includes("link_limit_reached"));
    // Once a minute for the process, whichever use case the limit refused.
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).not.toContain(invited.email);
    expect(lines()[0]).not.toContain(createHash("sha256").update(invited.email).digest("hex"));
    expect(await refusal(resendInvitation(h.deps(), contextOf(ceo), invited.userId))).toBe("INVITATION_LIMIT");
    expect(lines()).toHaveLength(1);
    expect(await h.counted(invited.email, "invitation")).toBe(1);
    expect(await refusal(resendInvitation(h.deps(), contextOf(ceo), ceo.userId))).toBe("NotInvitedError");
  });
});

describe("changeRole", () => {
  it("needs the password and code for every change, and nothing for no change", async () => {
    const { companyId, ceo } = await company();
    const worker = await h.user(companyId, "worker");
    const turns = h.state.turns;
    await expect(role(ceo, worker.userId, "worker", {})).resolves.toMatchObject({ changed: false });
    expect(await refusal(role(ceo, worker.userId, "pm", {}))).toBe("PASSWORD_REQUIRED");
    expect(await refusal(role(ceo, randomUUID(), "pm", {}))).toBe("NOT_FOUND");
    expect(await refusal(role(ceo, ceo.userId, "pm", {}))).toBe("LastActiveCeoError");
    expect(h.state.turns).toBe(turns);
    expect(await row(worker.userId)).toMatchObject({ role: "worker" });
  });

  it("ends the sessions, and leaves a new project manager to set up the app", async () => {
    const { companyId, ceo } = await company();
    const worker = await h.user(companyId, "worker");
    await session(worker);
    await expect(role(ceo, worker.userId, "pm")).resolves.toMatchObject({ changed: true });
    expect(await row(worker.userId)).toMatchObject({ role: "pm", sessions: 0, enrolled: false });
    expect(h.audit(companyId).at(-1)).toMatchObject({
      entryType: "user_role_changed",
      previousValue: { role: "worker" },
      newValue: { role: "pm" },
      metadata: { revokedSessions: 1 },
    });
    expect(h.events(companyId).slice(-2)).toEqual([
      { eventType: "UserRoleChanged", payload: { userId: worker.userId, previousRole: "worker", newRole: "pm" } },
      {
        eventType: "SessionRevoked",
        payload: { userId: worker.userId, sessionId: null, reason: "role_changed", count: 1 },
      },
    ]);
  });

  it("leaves a project manager made a worker no way in through the app", async () => {
    const { companyId, ceo } = await company();
    const pm = await h.user(companyId, "pm", { enrolled: true });
    await session(pm);
    const app = await signIn(h.deps(), request(), { email: pm.email, password: PASSWORD });
    const setUp = newToken(companyId);
    await h.inUnit(companyId, (uow) =>
      h.deps().links.insertLinkToken(uow, {
        userId: pm.userId,
        purpose: "two_factor",
        tokenHash: setUp.hash,
        addressHash: createHash("sha256").update(pm.email).digest(),
      }),
    );
    await role(ceo, pm.userId, "worker");
    expect(await row(pm.userId)).toMatchObject({ role: "worker", sessions: 0, enrolled: true });
    const live = await h.owner(
      "SELECT 1 FROM identity.sign_in_challenges WHERE user_id = $1 AND ended_at IS NULL",
      [pm.userId],
    );
    expect(app.next).toBe("code");
    expect(live).toHaveLength(0);
    expect(
      await refusal(startTwoFactorSetup(h.deps(), request(), { setupToken: setUp.token.reveal(), password: PASSWORD })),
    ).toBe("INVALID_LINK");
  });

  it("keeps one active CEO when two demote each other", async () => {
    const { companyId, ceo } = await company();
    const second = await h.user(companyId, "ceo", { enrolled: true });
    tick();
    const bodies = [again(ceo), { currentPassword: PASSWORD, code: codeFor(second.secret) }];
    const answers = await Promise.all([
      refusal(role(ceo, second.userId, "pm", bodies[0])),
      refusal(role(second, ceo.userId, "pm", bodies[1])),
    ]);
    expect(answers.filter((answer) => answer === "ok")).toHaveLength(1);
    const active = await h.owner(
      `SELECT 1 FROM identity.users u JOIN identity.user_roles r USING (company_id, user_id)
        WHERE u.company_id = $1 AND u.status = 'active' AND r.role = 'ceo'`,
      [companyId],
    );
    expect(active).toHaveLength(1);
  });
});

describe("deactivateUser", () => {
  it("ends every way in and nothing else, and keeps the address", async () => {
    const { companyId, ceo } = await company();
    const pm = await h.user(companyId, "pm", { enrolled: true });
    await session(pm);
    const turns = h.state.turns;
    await expect(archive(ceo, pm.userId)).resolves.toMatchObject({ changed: true });
    expect(h.state.turns).toBe(turns);
    expect(await row(pm.userId)).toMatchObject({
      status: "deactivated",
      role: "pm",
      email: pm.email,
      released_at: null,
      password_hash: null,
      enrolled: false,
      sessions: 0,
    });
    expect(h.audit(companyId).at(-1)).toMatchObject({
      entryType: "user_deactivated",
      previousValue: { status: "active" },
      newValue: { status: "deactivated" },
      metadata: { revokedSessions: 1, addressHeld: true },
    });
    expect(h.events(companyId).slice(-2).map((event) => event.eventType)).toEqual(["UserDeactivated", "SessionRevoked"]);
    await expect(archive(ceo, pm.userId)).resolves.toMatchObject({ changed: false });
    expect(await refusal(signIn(h.deps(), request(), { email: pm.email, password: PASSWORD }))).toBe("INVALID_CREDENTIALS");
  });

  it("frees the address of an invitation that was never accepted, and only that", async () => {
    const { companyId, ceo } = await company();
    const invited = await h.user(companyId, "worker", { active: false });
    await archive(ceo, invited.userId);
    expect((await row(invited.userId)).released_at).not.toBeNull();
    await clearLimit(invited.email);
    await expect(create(ceo, { email: invited.email })).resolves.toHaveProperty("userId");
    expect(await refusal(reactivate(ceo, invited.userId))).toBe("NotArchivedError");
  });

  it("asks for the password and code for a CEO, and refuses the last one first", async () => {
    const { companyId, ceo } = await company();
    expect(await refusal(archive(ceo, ceo.userId))).toBe("LastActiveCeoError");
    const second = await h.user(companyId, "ceo", { enrolled: true });
    expect(await refusal(archive(ceo, second.userId))).toBe("PASSWORD_REQUIRED");
    await expect(archive(ceo, second.userId, again(ceo))).resolves.toMatchObject({ changed: true });
  });

  it("keeps one active CEO when two archive each other", async () => {
    const { companyId, ceo } = await company();
    const second = await h.user(companyId, "ceo", { enrolled: true });
    tick();
    const answers = await Promise.all([
      refusal(archive(ceo, second.userId, { currentPassword: PASSWORD, code: codeFor(ceo.secret) })),
      refusal(archive(second, ceo.userId, { currentPassword: PASSWORD, code: codeFor(second.secret) })),
    ]);
    expect(answers.filter((answer) => answer === "ok")).toHaveLength(1);
    const active = await h.owner(
      "SELECT 1 FROM identity.users WHERE company_id = $1 AND status = 'active'",
      [companyId],
    );
    expect(active).toHaveLength(1);
  });

  it("does nothing without the proof to a target who became a CEO meanwhile", async () => {
    const { companyId, ceo } = await company();
    const pm = await h.user(companyId, "pm");
    const { run } = h.deps();
    let units = 0;
    const deps = {
      ...h.deps(),
      run: (async (context, work) => {
        const result = await run(context, work);
        if ((units += 1) === 1) {
          await h.owner("UPDATE identity.user_roles SET role = 'ceo' WHERE user_id = $1", [pm.userId]);
        }
        return result;
      }) as typeof run,
    };
    expect(await refusal(deactivateUser(deps, request(), contextOf(ceo), pm.userId, undefined))).toBe("PASSWORD_REQUIRED");
    expect(await row(pm.userId)).toMatchObject({ status: "active" });
  });
});

describe("reactivateUser", () => {
  it("makes the account invited again with nothing from before, and a new address if given", async () => {
    const { companyId, ceo } = await company();
    const pm = await h.user(companyId, "pm", { enrolled: true });
    await archive(ceo, pm.userId);
    const email = address();
    expect(await refusal(reactivate(ceo, pm.userId, { role: "pm", currentPassword: undefined }))).toBe("PASSWORD_REQUIRED");
    await reactivate(ceo, pm.userId, { email });
    expect(await row(pm.userId)).toMatchObject({ status: "invited", role: "worker", email, password_hash: null, enrolled: false });
    expect(h.audit(companyId).at(-1)).toMatchObject({
      entryType: "user_reactivated",
      metadata: { addressChanged: true },
    });
    expect(h.events(companyId).slice(-2)).toEqual([
      { eventType: "UserReactivated", payload: { userId: pm.userId, role: "worker" } },
      { eventType: "PasswordLinkRequested", payload: { userId: pm.userId, purpose: "invitation" } },
    ]);
    await expect(getUser(h.deps(), contextOf(ceo), pm.userId)).resolves.toMatchObject({
      addressHistory: [{ previousEmail: pm.email, newEmail: email, changedBy: ceo.userId }],
    });
    expect(await refusal(reactivate(ceo, pm.userId))).toBe("NotArchivedError");
  });

  it("answers a target that cannot be reactivated before any password work", async () => {
    const { companyId, ceo } = await company();
    const worker = await h.user(companyId, "worker");
    const turns = h.state.turns;
    expect(await refusal(reactivate(ceo, worker.userId))).toBe("NotArchivedError");
    expect(await refusal(reactivate(ceo, randomUUID()))).toBe("NOT_FOUND");
    expect(h.state.turns).toBe(turns);
  });

  it("writes nothing over the invitation limit, or for an address that is held", async () => {
    const { companyId, ceo } = await company();
    const worker = await h.user(companyId, "worker");
    await archive(ceo, worker.userId);
    expect(await refusal(reactivate(ceo, worker.userId, { email: ceo.email }))).toBe("ADDRESS_IN_USE");
    await h.inUnit(companyId, (uow) =>
      h.deps().attempts.lockLinkCounter(uow.tx, createHash("sha256").update(worker.email).digest(), "invitation"),
    );
    await h.owner(
      "UPDATE identity.sign_in_attempts SET failure_count = 1, blocked_until = now() + interval '5 minutes' WHERE address_hash = $1",
      [createHash("sha256").update(worker.email).digest()],
    );
    expect(await refusal(reactivate(ceo, worker.userId))).toBe("INVITATION_LIMIT");
    expect(await row(worker.userId)).toMatchObject({ status: "deactivated", email: worker.email });
  });
});

describe("getReactivationCheck", () => {
  it("says what is not available rather than that there is nothing", async () => {
    const { companyId, ceo } = await company();
    const worker = await h.user(companyId, "worker");
    expect(await refusal(getReactivationCheck(h.deps(), contextOf(ceo), worker.userId))).toBe("NotArchivedError");
    await archive(ceo, worker.userId);
    await expect(getReactivationCheck(h.deps(), contextOf(ceo), worker.userId)).resolves.toEqual({
      role: "worker",
      email: worker.email,
      work: { available: false },
      equipment: { available: false },
    });
  });

  it("answers the providers' fields only, capped, and writes nothing", async () => {
    const companyId = await provided.company();
    const ceo = await provided.user(companyId, "ceo");
    const worker = await provided.user(companyId, "worker");
    await deactivateUser(provided.deps(), request(), contextOf(ceo), worker.userId, undefined);
    let answer!: Awaited<ReturnType<typeof getReactivationCheck>>;
    const sent = await provided.statementsDuring(async () => {
      answer = await getReactivationCheck(provided.portDeps(), contextOf(ceo), worker.userId);
    });
    if (!answer.work.available || !answer.equipment.available) throw new Error("expected both");
    expect(answer.work.assignments.items).toHaveLength(200);
    expect(answer.work.assignments.truncated).toBe(true);
    expect(answer.work.managedSites.truncated).toBe(true);
    expect(answer.work.assignments.items[0]).toEqual({ ...item(0) });
    expect(answer.work.managedJobs.items).toEqual([{ jobId: "m1", name: "Managed", status: "pending_closure" }]);
    expect(answer.equipment.vans.items).toEqual([{ locationId: "v1", name: "Van 1" }]);
    expect(sent.filter((statement) => /^\s*(insert|update)\b/i.test(statement))).toEqual([]);
    expect(sent.length).toBeGreaterThan(0);
  });
});
