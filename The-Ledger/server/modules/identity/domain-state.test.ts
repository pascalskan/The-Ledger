import { describe, expect, it } from "vitest";
import {
  InvalidValueError,
  LastActiveCeoError,
  NotACeoError,
  NotArchivedError,
  NotInvitedError,
  OperatorOnlyError,
  UserDeactivatedError,
} from "./domain/errors";
import { isLinkLive, linkExpiry, linkToSend, type LinkPurpose } from "./domain/password-link";
import {
  areChangesHeld,
  challengeExpiry,
  challengeExpiryState,
  challengeMethodFor,
  couldStillBeUsed,
  endsAfterRecoveryFailures,
  hasReplacementRight,
  holdAfterReplacement,
  isPendingSecretUsable,
  isTwoFactorEnabled,
  judgeChallenge,
  judgeResend,
  mayAskForNewCode,
  needsPasswordAndCode,
  needsTwoFactorSetUp,
  signInNextStep,
  type ChallengeFacts,
} from "./domain/second-factor";
import {
  isSessionLive,
  judgeRefresh,
  refreshTokenExpiry,
  sessionEndedByCap,
  sessionExpiry,
  type RefreshFacts,
} from "./domain/session";
import { DAY_MS, HOUR_MS, MINUTE_MS, after } from "./domain/time";
import {
  DOCTRINE_ROLES,
  afterPasswordSet,
  assertAwaitingInvitation,
  assertCeoMayResetTwoFactor,
  assertUnarchivedCeo,
  canReactivate,
  deactivatedKind,
  isActiveCeo,
  parseRole,
  planArchive,
  planReplacement,
  planRoleChange,
  statusAfterReactivation,
  type UserState,
} from "./domain/user";

// Phase 2 spec §4.2, §4.3, §4.6, §4.7, §4.12 to §4.15.

const T0 = new Date("2027-03-01T12:00:00.000Z");
const t = (ms: number) => after(T0, ms);

const user = (over: Partial<UserState> = {}): UserState => ({
  status: "active",
  role: "ceo",
  activatedAt: T0,
  addressHeld: true,
  ...over,
});
const invited = user({ status: "invited", activatedAt: null });
const archived = user({ status: "deactivated" });
const cancelled = user({ status: "deactivated", activatedAt: null, addressHeld: false });
const ended = user({ status: "deactivated", addressHeld: false });

describe("roles", () => {
  it("are ceo, pm and worker only", () => {
    for (const role of DOCTRINE_ROLES) expect(parseRole(role)).toBe(role);
    for (const bad of ["client", "CEO", "admin", "", null]) expect(() => parseRole(bad)).toThrow(InvalidValueError);
  });
});

describe("the last active CEO", () => {
  it("counts only an active CEO", () => {
    expect(isActiveCeo(user())).toBe(true);
    expect(isActiveCeo(invited)).toBe(false);
    expect(isActiveCeo(user({ role: "pm" }))).toBe(false);
  });

  it("is not demoted or archived", () => {
    expect(() => planRoleChange(user(), "pm", 0)).toThrow(LastActiveCeoError);
    expect(() => planArchive(user(), 0)).toThrow(LastActiveCeoError);
    expect(planRoleChange(user(), "pm", 1)).toEqual({ changed: true });
    expect(planArchive(user(), 1)).toEqual({ changed: true, releaseAddress: false });
    expect(planRoleChange(user(), "worker", 2)).toEqual({ changed: true });
  });

  it("does not protect an invited CEO or another role", () => {
    expect(planRoleChange(invited, "pm", 0)).toEqual({ changed: true });
    expect(planArchive(user({ role: "pm" }), 0).changed).toBe(true);
  });

  it("is replaced by the operator, even as the only one", () => {
    expect(planReplacement(user())).toEqual({ releaseAddress: false });
    expect(planReplacement(invited)).toEqual({ releaseAddress: true });
    expect(() => planReplacement(user({ role: "pm" }))).toThrow(NotACeoError);
    expect(() => planReplacement(archived)).toThrow(UserDeactivatedError);
  });

  it("writes nothing for the role already held, or a second archive", () => {
    expect(planRoleChange(user(), "ceo", 0)).toEqual({ changed: false });
    expect(planRoleChange(archived, "ceo", 0)).toEqual({ changed: false });
    expect(planArchive(archived, 0)).toEqual({ changed: false });
    expect(() => planRoleChange(archived, "pm", 1)).toThrow(UserDeactivatedError);
  });
});

describe("archive and reactivation", () => {
  it("releases the address only of an invitation never accepted", () => {
    expect(planArchive(invited, 0)).toEqual({ changed: true, releaseAddress: true });
    // A reactivated person is `invited` again and keeps the address.
    expect(planArchive(user({ status: "invited" }), 0)).toEqual({ changed: true, releaseAddress: false });
  });

  it("knows the three kinds of deactivated user", () => {
    expect(deactivatedKind(archived)).toBe("archived");
    expect(deactivatedKind(cancelled)).toBe("cancelled_invitation");
    expect(deactivatedKind(ended)).toBe("ended");
    expect(deactivatedKind(user())).toBeNull();
  });

  it("reactivates only an archived account, to invited", () => {
    expect(canReactivate(archived)).toBe(true);
    expect(statusAfterReactivation(archived)).toBe("invited");
    for (const other of [user(), invited, cancelled, ended]) {
      expect(() => statusAfterReactivation(other)).toThrow(NotArchivedError);
    }
  });

  it("sets activated_at with the first password only", () => {
    expect(afterPasswordSet(invited, t(1))).toEqual({ status: "active", activatedAt: t(1) });
    expect(afterPasswordSet(user({ status: "invited" }), t(1))).toEqual({ status: "active", activatedAt: T0 });
    expect(afterPasswordSet(user(), t(1))).toEqual({ status: "active", activatedAt: T0 });
    expect(() => afterPasswordSet(archived, t(1))).toThrow(UserDeactivatedError);
  });

  it("guards resend and the two-factor resets", () => {
    expect(() => assertAwaitingInvitation(invited)).not.toThrow();
    for (const other of [user(), archived]) expect(() => assertAwaitingInvitation(other)).toThrow(NotInvitedError);
    expect(() => assertCeoMayResetTwoFactor(user({ role: "pm" }))).not.toThrow();
    expect(() => assertCeoMayResetTwoFactor(user({ role: "worker", status: "invited" }))).not.toThrow();
    expect(() => assertCeoMayResetTwoFactor(user())).toThrow(OperatorOnlyError);
    expect(() => assertCeoMayResetTwoFactor(user({ role: "pm", status: "deactivated" }))).toThrow(
      UserDeactivatedError,
    );
    expect(() => assertUnarchivedCeo(user())).not.toThrow();
    expect(() => assertUnarchivedCeo(user({ role: "pm" }))).toThrow(NotACeoError);
    expect(() => assertUnarchivedCeo(archived)).toThrow(UserDeactivatedError);
  });
});

describe("the second step is decided by role", () => {
  it("app for CEO and PM, e-mail for a worker, whatever is stored", () => {
    expect(DOCTRINE_ROLES.map(challengeMethodFor)).toEqual(["app", "app", "email"]);
    expect(DOCTRINE_ROLES.map((r) => signInNextStep(r, true))).toEqual(["code", "code", "email_code"]);
    expect(DOCTRINE_ROLES.map((r) => signInNextStep(r, false))).toEqual([
      "set_up_by_email",
      "set_up_by_email",
      "email_code",
    ]);
    expect(DOCTRINE_ROLES.map((r) => needsTwoFactorSetUp(r, false))).toEqual([true, true, false]);
    expect(DOCTRINE_ROLES.map((r) => needsTwoFactorSetUp(r, true))).toEqual([false, false, false]);
    expect(DOCTRINE_ROLES.map((r) => isTwoFactorEnabled(r, true))).toEqual([true, true, false]);
    expect(isTwoFactorEnabled("ceo", false)).toBe(false);
  });

  it("asks for the password and code where §4.12 says", () => {
    expect(needsPasswordAndCode({ kind: "create_user", role: "ceo" })).toBe(true);
    expect(needsPasswordAndCode({ kind: "create_user", role: "pm" })).toBe(false);
    expect(needsPasswordAndCode({ kind: "create_user", role: "worker" })).toBe(false);
    expect(needsPasswordAndCode({ kind: "archive", targetRole: "ceo" })).toBe(true);
    expect(needsPasswordAndCode({ kind: "archive", targetRole: "pm" })).toBe(false);
    expect(needsPasswordAndCode({ kind: "change_role" })).toBe(true);
    expect(needsPasswordAndCode({ kind: "reactivate" })).toBe(true);
    expect(needsPasswordAndCode({ kind: "reset_two_factor" })).toBe(true);
  });
});

describe("challenges", () => {
  const checkedAt = T0;
  const app = { method: "app" as const, expiresAt: challengeExpiry("app", T0), passwordCheckedAt: checkedAt };
  const mail = { method: "email" as const, expiresAt: challengeExpiry("email", T0), passwordCheckedAt: checkedAt };

  it("last 5 minutes for the app and 10 by e-mail", () => {
    expect(app.expiresAt).toEqual(t(5 * MINUTE_MS));
    expect(mail.expiresAt).toEqual(t(10 * MINUTE_MS));
    expect(challengeExpiryState(app, t(5 * MINUTE_MS - 1))).toBe("live");
    expect(challengeExpiryState(app, t(5 * MINUTE_MS))).toBe("invalid");
    expect(challengeExpiryState(app, t(5 * MINUTE_MS + 1))).toBe("invalid");
    expect(challengeExpiryState(mail, t(10 * MINUTE_MS - 1))).toBe("live");
    expect(challengeExpiryState(mail, t(10 * MINUTE_MS))).toBe("code_expired");
    expect(challengeExpiryState(mail, t(10 * MINUTE_MS + 1))).toBe("code_expired");
  });

  it("allow a new code for under 30 minutes from the password", () => {
    expect(mayAskForNewCode(checkedAt, t(30 * MINUTE_MS - 1))).toBe(true);
    expect(mayAskForNewCode(checkedAt, t(30 * MINUTE_MS))).toBe(false);
    expect(mayAskForNewCode(checkedAt, t(30 * MINUTE_MS + 1))).toBe(false);
    expect(challengeExpiryState(mail, t(30 * MINUTE_MS - 1))).toBe("code_expired");
    expect(challengeExpiryState(mail, t(30 * MINUTE_MS))).toBe("invalid");
    // A code asked for late keeps its 10 minutes.
    const late = { ...mail, expiresAt: challengeExpiry("email", t(29 * MINUTE_MS)) };
    expect(challengeExpiryState(late, t(38 * MINUTE_MS))).toBe("live");
  });

  it("are ended only if they could still be used", () => {
    expect(couldStillBeUsed({ ...app, endedAt: null }, t(1))).toBe(true);
    expect(couldStillBeUsed({ ...app, endedAt: T0 }, t(1))).toBe(false);
    expect(couldStillBeUsed({ ...app, endedAt: null }, t(6 * MINUTE_MS))).toBe(false);
    expect(couldStillBeUsed({ ...mail, endedAt: null }, t(20 * MINUTE_MS))).toBe(true);
    expect(couldStillBeUsed({ ...mail, endedAt: null }, t(30 * MINUTE_MS))).toBe(false);
  });

  it("end at the fifth wrong recovery code", () => {
    expect([4, 5, 6].map(endsAfterRecoveryFailures)).toEqual([false, true, true]);
  });
});

describe("whether a challenge still holds", () => {
  const app: ChallengeFacts = {
    method: "app",
    expiresAt: t(5 * MINUTE_MS),
    passwordCheckedAt: T0,
    endedAt: null,
    passwordSetAt: t(-DAY_MS),
    currentPasswordSetAt: t(-DAY_MS),
    enrolledAt: t(-HOUR_MS),
    currentConfirmedAt: t(-HOUR_MS),
    role: "pm",
    userStatus: "active",
    tenantStatus: "active",
  };
  const mail: ChallengeFacts = {
    ...app,
    method: "email",
    expiresAt: t(10 * MINUTE_MS),
    enrolledAt: null,
    currentConfirmedAt: null,
    role: "worker",
  };

  it("when nothing has changed", () => {
    expect(judgeChallenge(app, t(1))).toBe("live");
    expect(judgeChallenge({ ...app, role: "ceo" }, t(1))).toBe("live");
    expect(judgeChallenge(mail, t(1))).toBe("live");
    // A worker's stored authenticator plays no part.
    expect(judgeChallenge({ ...mail, currentConfirmedAt: T0 }, t(1))).toBe("live");
  });

  it.each<[string, ChallengeFacts, Partial<ChallengeFacts>]>([
    ["ended", app, { endedAt: T0 }],
    ["an app challenge for a worker", app, { role: "worker" }],
    ["an e-mail challenge for a CEO", mail, { role: "ceo" }],
    ["an e-mail challenge for a PM", mail, { role: "pm" }],
    ["a new password", app, { currentPasswordSetAt: t(1) }],
    ["no password", mail, { currentPasswordSetAt: null }],
    ["a replaced authenticator", app, { currentConfirmedAt: t(1) }],
    ["a reset authenticator", app, { currentConfirmedAt: null }],
    ["an archived user", app, { userStatus: "deactivated" }],
    ["an invited user", mail, { userStatus: "invited" }],
  ])("not after: %s", (_, challenge, change) => {
    expect(judgeChallenge({ ...challenge, ...change }, t(1))).toBe("invalid");
    expect(judgeChallenge({ ...challenge, ...change, tenantStatus: "suspended" }, t(1))).toBe("invalid");
  });

  it("names the company's status before the expiry", () => {
    expect(judgeChallenge({ ...app, tenantStatus: "suspended" }, t(HOUR_MS))).toBe("tenant_suspended");
    expect(judgeChallenge({ ...mail, tenantStatus: "terminated" }, t(1))).toBe("tenant_terminated");
    expect(judgeChallenge(app, t(5 * MINUTE_MS))).toBe("invalid");
    expect(judgeChallenge(mail, t(10 * MINUTE_MS))).toBe("code_expired");
  });

  it("can be asked again by e-mail only, for under 30 minutes", () => {
    expect(judgeResend(mail, t(30 * MINUTE_MS - 1))).toBe("resend");
    expect(judgeResend(mail, t(30 * MINUTE_MS))).toBe("invalid");
    expect(judgeResend(mail, t(30 * MINUTE_MS + 1))).toBe("invalid");
    expect(judgeResend(app, t(1))).toBe("invalid");
    expect(judgeResend({ ...mail, endedAt: T0 }, t(1))).toBe("invalid");
    expect(judgeResend({ ...mail, role: "pm" }, t(1))).toBe("invalid");
    expect(judgeResend({ ...mail, tenantStatus: "suspended" }, t(1))).toBe("tenant_suspended");
  });
});

describe("authenticator rights and the hold", () => {
  it("gives a recovery-code session 15 minutes", () => {
    const session = { mayReplaceAuthenticator: true, createdAt: T0 };
    expect(hasReplacementRight(session, t(15 * MINUTE_MS - 1))).toBe(true);
    expect(hasReplacementRight(session, t(15 * MINUTE_MS))).toBe(false);
    expect(hasReplacementRight(session, t(15 * MINUTE_MS + 1))).toBe(false);
    expect(hasReplacementRight({ ...session, mayReplaceAuthenticator: false }, t(1))).toBe(false);
  });

  it("keeps a pending secret for one hour", () => {
    expect(isPendingSecretUsable(T0, t(HOUR_MS - 1))).toBe(true);
    expect(isPendingSecretUsable(T0, t(HOUR_MS))).toBe(true);
    expect(isPendingSecretUsable(T0, t(HOUR_MS + 1))).toBe(false);
    expect(isPendingSecretUsable(null, T0)).toBe(false);
  });

  it("holds for 24 hours after a replacement made with recovery, the later time kept", () => {
    const until = holdAfterReplacement(null, true, T0)!;
    expect(until).toEqual(t(DAY_MS));
    expect(areChangesHeld(until, t(DAY_MS - 1))).toBe(true);
    expect(areChangesHeld(until, t(DAY_MS))).toBe(false);
    expect(areChangesHeld(until, t(DAY_MS + 1))).toBe(false);
    expect(areChangesHeld(null, T0)).toBe(false);
    expect(holdAfterReplacement(t(2 * DAY_MS), true, T0)).toEqual(t(2 * DAY_MS));
    expect(holdAfterReplacement(t(HOUR_MS), true, T0)).toEqual(t(DAY_MS));
    expect(holdAfterReplacement(t(HOUR_MS), false, T0)).toEqual(t(HOUR_MS));
    expect(holdAfterReplacement(null, false, T0)).toBeNull();
  });
});

describe("sessions", () => {
  it("live to their absolute expiry unless revoked", () => {
    const session = { revokedAt: null, absoluteExpiresAt: sessionExpiry(T0) };
    expect(session.absoluteExpiresAt).toEqual(t(30 * DAY_MS));
    expect(isSessionLive(session, t(30 * DAY_MS - 1))).toBe(true);
    expect(isSessionLive(session, t(30 * DAY_MS))).toBe(false);
    expect(isSessionLive(session, t(30 * DAY_MS + 1))).toBe(false);
    expect(isSessionLive({ ...session, revokedAt: T0 }, t(1))).toBe(false);
  });

  it("give a token 7 days, never past the session", () => {
    const end = sessionExpiry(T0);
    expect(refreshTokenExpiry(t(0), end)).toEqual(t(7 * DAY_MS));
    expect(refreshTokenExpiry(t(23 * DAY_MS - 1), end)).toEqual(t(30 * DAY_MS - 1));
    expect(refreshTokenExpiry(t(23 * DAY_MS), end)).toEqual(end);
    expect(refreshTokenExpiry(t(23 * DAY_MS + 1), end)).toEqual(end);
  });

  const facts: RefreshFacts = {
    sessionRevokedAt: null,
    sessionExpiresAt: t(30 * DAY_MS),
    sessionLifecycleVersion: 3,
    tokenRotatedAt: null,
    tokenExpiresAt: t(7 * DAY_MS),
    userStatus: "active",
    tenantStatus: "active",
    companyLifecycleVersion: 3,
  };
  const judge = (over: Partial<RefreshFacts>, ms = 1) => judgeRefresh({ ...facts, ...over }, t(ms));

  it("rotates only when everything holds", () => {
    expect(judge({})).toBe("rotate");
    expect(judge({}, 7 * DAY_MS - 1)).toBe("rotate");
    expect(judge({}, 7 * DAY_MS)).toBe("ended");
    expect(judge({}, 7 * DAY_MS + 1)).toBe("ended");
    expect(judge({ sessionExpiresAt: t(5) }, 5)).toBe("ended");
    expect(judge({ sessionRevokedAt: T0 })).toBe("ended");
    expect(judge({ userStatus: "invited" })).toBe("ended");
    expect(judge({ userStatus: "deactivated" })).toBe("ended");
    expect(judge({ tenantStatus: "suspended" })).toBe("tenant_suspended");
    expect(judge({ tenantStatus: "terminated" })).toBe("tenant_terminated");
    expect(judge({ companyLifecycleVersion: 4 })).toBe("ended");
    expect(judge({ companyLifecycleVersion: 2 })).toBe("ended");
  });

  it("treats a rotated token as a second tab for 10 seconds, then as theft", () => {
    expect(judge({ tokenRotatedAt: T0 }, 9999)).toBe("superseded");
    expect(judge({ tokenRotatedAt: T0 }, 10_000)).toBe("superseded");
    expect(judge({ tokenRotatedAt: T0 }, 10_001)).toBe("reused");
    expect(judge({ tokenRotatedAt: T0, sessionRevokedAt: T0 }, 20_000)).toBe("ended");
    expect(judge({ tokenRotatedAt: T0, tokenExpiresAt: t(1) }, 20_000)).toBe("reused");
  });

  it("ends the least recently refreshed session at the twentieth", () => {
    const live = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ sessionId: `s${i}`, tokenIssuedAt: t(i === 7 ? -1 : i) }));
    expect(sessionEndedByCap(live(19))).toBeNull();
    expect(sessionEndedByCap(live(20))).toBe("s7");
    expect(sessionEndedByCap(live(21))).toBe("s7");
  });
});

describe("links", () => {
  it("last 72 hours for an invitation and 1 hour otherwise", () => {
    expect(linkExpiry("invitation", T0)).toEqual(t(72 * HOUR_MS));
    expect(linkExpiry("reset", T0)).toEqual(t(HOUR_MS));
    expect(linkExpiry("two_factor", T0)).toEqual(t(HOUR_MS));
  });

  it("are live until used, superseded or expired", () => {
    const token = { usedAt: null, supersededAt: null, expiresAt: t(HOUR_MS) };
    expect(isLinkLive(token, t(HOUR_MS - 1))).toBe(true);
    expect(isLinkLive(token, t(HOUR_MS))).toBe(false);
    expect(isLinkLive(token, t(HOUR_MS + 1))).toBe(false);
    expect(isLinkLive({ ...token, usedAt: T0 }, T0)).toBe(false);
    expect(isLinkLive({ ...token, supersededAt: T0 }, T0)).toBe(false);
  });

  it.each<[LinkPurpose, "invited" | "active" | "deactivated", "ceo" | "worker", LinkPurpose | null]>([
    ["invitation", "invited", "worker", "invitation"],
    ["reset", "invited", "worker", "invitation"],
    ["two_factor", "invited", "ceo", "invitation"],
    ["invitation", "active", "ceo", null],
    ["reset", "active", "ceo", "reset"],
    ["two_factor", "active", "ceo", "two_factor"],
    ["two_factor", "active", "worker", null],
    ["reset", "deactivated", "ceo", null],
    ["invitation", "deactivated", "ceo", null],
  ])("%s for a %s %s sends %s", (requested, status, role, expected) => {
    expect(linkToSend(requested, status, role)).toBe(expected);
  });
});
