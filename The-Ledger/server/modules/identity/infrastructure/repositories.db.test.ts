import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  type TestPools,
  type UnitOfWork,
  type UnitOfWorkRunner,
} from "../../../platform/testing/index";
import { DisplayName } from "../domain/display-name";
import { EmailAddress } from "../domain/email-address";
import { countLinkRequest } from "../domain/link-limits";
import { Sensitive } from "../domain/sensitive";
import type { DoctrineRole } from "../domain/user";
import { attemptRepository as attempts } from "./attempt-repository";
import { credentialRepository as credentials } from "./credential-repository";
import { linkRepository as links } from "./link-repository";
import { sessionRepository as sessions } from "./session-repository";
import { twoFactorRepository as twoFactor } from "./two-factor-repository";
import { userRepository as users } from "./user-repository";

// The identity repositories inside real units of work: as ledger_app, and as ledger_worker for
// what a subscriber calls (§4.5, §4.15, §5.4, §5.6).

let pools: TestPools;
let runner: UnitOfWorkRunner;
let workerRunner: UnitOfWorkRunner;

beforeAll(() => {
  pools = createTestPools();
  runner = createUnitOfWorkRunner({ pool: pools.app });
  workerRunner = createUnitOfWorkRunner({ pool: pools.worker });
});
afterAll(async () => {
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

function inUnit<T>(companyId: string, work: (uow: UnitOfWork) => Promise<T>, using = runner): Promise<T> {
  return using.run("identity", createSystemContext(companyId, "identity-cli"), work);
}

async function company(): Promise<string> {
  const id = randomUUID();
  await seedCompanies(pools.owner, id);
  return id;
}

const hash = () => randomBytes(32);
const address = () => new EmailAddress(`u${randomBytes(8).toString("hex")}@example.test`);
const passwordHash = () => new Sensitive(`$2b$12$${"a".repeat(53)}`);
const sealed = (length = 36) => ({ keyId: "k1", nonce: randomBytes(12), ciphertext: randomBytes(length) });
const later = (ms: number, from = new Date()) => new Date(from.getTime() + ms);
const DAY = 24 * 3_600_000;

async function newUser(companyId: string, role: DoctrineRole = "worker", active = true) {
  const email = address();
  const userId = await inUnit(companyId, async (uow) => {
    const id = await users.insertUser(uow, { displayName: new DisplayName("Ada"), createdBy: null });
    await users.insertRole(uow, id, role);
    expect(await users.insertAddress(uow, id, email)).toBe(true);
    if (active) {
      const now = await users.readNow(uow);
      await users.activateUser(uow, id, now);
      await credentials.savePassword(uow, id, passwordHash(), now);
    }
    return id;
  });
  return { userId, email };
}

/**
 * Every statement sent on any connection while `work` runs, seen at the wire: a runtime pool's
 * clients have a `query` of their own, which a spy on the prototype would not see.
 */
async function statementsDuring(work: () => Promise<unknown>): Promise<{ text: string; values: unknown[] }[]> {
  interface Wire {
    query(text: string): void;
    parse(statement: { text: string }): void;
    bind(portal: { values?: unknown[] }): void;
  }
  const wire = await pools.owner.withClient(async (client) =>
    Object.getPrototypeOf((client as unknown as { connection: Wire }).connection) as Wire,
  );
  const { query, parse, bind } = wire;
  const sent: { text: string; values: unknown[] }[] = [];
  const spies = [
    vi.spyOn(wire, "query").mockImplementation(function (this: Wire, text) {
      sent.push({ text, values: [] });
      query.call(this, text);
    }),
    vi.spyOn(wire, "parse").mockImplementation(function (this: Wire, statement) {
      sent.push({ text: statement.text, values: [] });
      parse.call(this, statement);
    }),
    vi.spyOn(wire, "bind").mockImplementation(function (this: Wire, portal) {
      sent[sent.length - 1]!.values = portal.values ?? [];
      bind.call(this, portal);
    }),
  ];
  try {
    await work();
    return sent;
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe("users, roles and addresses", () => {
  it("creates a user with exactly what was given and reads it back", async () => {
    const companyId = await company();
    const { userId, email } = await newUser(companyId, "pm", false);
    await inUnit(companyId, async (uow) => {
      const user = await users.findUser(uow, userId);
      expect(user).toMatchObject({
        userId, displayName: "Ada", email: email.value, addressHeld: true, role: "pm", status: "invited",
        activatedAt: null, deactivatedAt: null, confirmedAt: null,
      });
      expect(user?.createdAt).toBeInstanceOf(Date);
      expect(await users.readSignInFacts(uow, userId)).toEqual({
        status: "invited", role: "pm", passwordHash: null, passwordSetAt: null, confirmedAt: null, changesHeldUntil: null,
      });
      expect(await users.findUser(uow, randomUUID())).toBeNull();
      expect(await users.readSignInFacts(uow, randomUUID())).toBeNull();
    });
  });

  it("answers a held address without a violation, and finds its account across companies", async () => {
    const companyId = await company();
    const { userId, email } = await newUser(companyId, "worker", false);
    await inUnit(companyId, async (uow) => {
      const second = await users.insertUser(uow, { displayName: new DisplayName("Bo"), createdBy: userId });
      expect(await users.insertAddress(uow, second, email)).toBe(false);
      expect(await users.findAddressHolder(uow, email)).toEqual({ userId, archived: false });
    });
    await inUnit(await company(), async (uow) => {
      expect(await users.findAccountByEmail(uow.tx, email)).toEqual({ companyId, userId });
      expect(await users.findAccountByEmail(uow.tx, address())).toBeNull();
      expect(await users.findAddressHolder(uow, email)).toBeNull();
    });
  });

  it("changes, archives, reactivates and releases", async () => {
    const companyId = await company();
    const ceo = await newUser(companyId, "ceo");
    const invited = await newUser(companyId, "worker", false);
    const worker = await newUser(companyId);
    const next = address();
    await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      await users.saveRole(uow, worker.userId, "pm");
      await users.changeAddress(uow, invited.userId, next);
      await users.insertAddressChange(uow, {
        userId: invited.userId, previousEmail: invited.email.value, newEmail: next, changedBy: ceo.userId,
      });
      await users.deactivateUser(uow, invited.userId, now);
      await users.releaseAddress(uow, invited.userId, now);
      await users.deactivateUser(uow, worker.userId, now);
      expect(await users.findAddressHolder(uow, worker.email)).toEqual({ userId: worker.userId, archived: true });
      await users.reactivateUser(uow, worker.userId);

      expect(await users.listAddressChanges(uow, invited.userId)).toEqual([
        { previousEmail: invited.email.value, newEmail: next.value, changedBy: ceo.userId, changedAt: expect.any(Date) },
      ]);
      expect(await users.findUser(uow, invited.userId)).toMatchObject({ status: "deactivated", addressHeld: false });
      expect(await users.findUser(uow, worker.userId)).toMatchObject({ status: "invited", role: "pm", deactivatedAt: null });
      expect(await users.findAccountByEmail(uow.tx, next)).toBeNull();
    });
  });

  it("lists, counts and names the company's own users", async () => {
    const companyId = await company();
    const ceo = await newUser(companyId, "ceo");
    const second = await newUser(companyId, "ceo", false);
    const pm = await newUser(companyId, "pm");
    const elsewhere = await newUser(await company(), "ceo");
    const ids = [ceo.userId, second.userId, pm.userId];
    await inUnit(companyId, async (uow) => {
      expect(await users.countOtherActiveCeos(uow, ceo.userId)).toBe(0);
      expect(await users.countOtherActiveCeos(uow, pm.userId)).toBe(1);
      expect((await users.listCeos(uow)).map((c) => [c.userId, c.status])).toEqual([
        [ceo.userId, "active"],
        [second.userId, "invited"],
      ]);
      // One at a time: the position carries the full precision of created_at.
      const seen: string[] = [];
      let after = null;
      for (;;) {
        const [next] = await users.listUsers(uow, after, 1);
        if (next === undefined) break;
        seen.push(next.userId);
        after = next;
      }
      expect(seen).toEqual(ids);

      const active = await users.listActiveUsers(uow, ["ceo", "pm"], null, 10);
      expect(active.map((u) => u.userId)).toEqual([ceo.userId, pm.userId].sort());
      expect(await users.listActiveUsers(uow, ["ceo", "pm"], active[0].userId, 10)).toEqual([active[1]]);
      expect(await users.listActiveUsers(uow, ["worker"], null, 10)).toEqual([]);

      const asked = [...ids, elsewhere.userId, randomUUID()];
      expect((await users.readNames(uow, asked)).map((u) => u.userId).sort()).toEqual([...ids].sort());
      expect((await users.readContexts(uow, asked)).map((u) => u.userId).sort()).toEqual([...ids].sort());
      expect(await users.readNames(uow, [])).toEqual([]);
      expect(await users.readContexts(uow, [])).toEqual([]);
    });
  });

  it("locks the asked users in one statement, in user_id order", async () => {
    const companyId = await company();
    const a = await newUser(companyId);
    const b = await newUser(companyId);
    const ids = [a.userId, b.userId].sort().reverse();
    let locked: unknown[] = [];
    const statements = await statementsDuring(() =>
      inUnit(companyId, async (uow) => {
        locked = (await users.lockUsers(uow, [...ids, randomUUID()])).map((user) => user.userId);
        expect(await users.lockUsers(uow, [])).toEqual([]);
      }),
    );
    expect(locked).toEqual([...ids].reverse());
    const locks = statements.filter((s) => s.text.endsWith("for no key update"));
    expect(locks).toHaveLength(1);
    const plan = await pools.app.withClient(async (client) =>
      (await client.query(`EXPLAIN (COSTS OFF) ${locks[0].text}`, locks[0].values)).rows.map(
        (row: Record<string, string>) => row["QUERY PLAN"],
      ),
    );
    // Rows are locked above whatever puts them in order.
    expect(plan[0]).toBe("LockRows");
    expect(plan.join("\n")).toMatch(/Sort Key: user_id|Index Scan using users_(pkey|company_id_user_id_key)/);
  });

  it("makes the company's guard once and locks it", async () => {
    const companyId = await company();
    await inUnit(companyId, (uow) => users.lockGuard(uow));
    await inUnit(companyId, async (uow) => {
      await users.lockGuard(uow);
      await expect(
        pools.owner.withClient((client) =>
          client.query("SELECT 1 FROM identity.company_guards WHERE company_id = $1 FOR UPDATE NOWAIT", [companyId]),
        ),
      ).rejects.toMatchObject({ code: "55P03" });
    });
  });
});

describe("the counts and time lists", () => {
  const counter = async (addressHash: Buffer, purpose = "sign_in") =>
    (
      await owner<{ failure_count: number; window_started_at: Date; blocked_until: Date | null }>(
        "SELECT * FROM identity.sign_in_attempts WHERE address_hash = $1 AND purpose = $2",
        [addressHash, purpose],
      )
    )[0];
  const unit = async <T>(work: (uow: UnitOfWork) => Promise<T>) => inUnit(await company(), work);

  it("lets five sign-ins be compared, blocks on the fifth and changes nothing after it", async () => {
    const addressHash = hash();
    for (let attempt = 1; attempt <= 7; attempt += 1) {
      const answer = await unit((uow) => attempts.countSignIn(uow.tx, addressHash));
      const row = await counter(addressHash);
      expect(answer.allowed, `attempt ${attempt}`).toBe(attempt <= 5);
      expect(row.failure_count).toBe(Math.min(attempt, 5));
      expect(row.blocked_until === null).toBe(attempt < 5);
      if (answer.allowed) expect(answer.newlyBlocked).toBe(attempt === 5);
      else expect(answer.blockedUntil).toEqual(row.blocked_until);
      if (attempt === 5) {
        const minutes = (row.blocked_until!.getTime() - Date.now()) / 60_000;
        expect(Math.round(minutes)).toBe(15);
      }
    }
  });

  it("starts again after 15 minutes or an ended block, but never while a block runs", async () => {
    const set = (addressHash: Buffer, count: number, window: string, blocked: string | null) =>
      owner(
        `INSERT INTO identity.sign_in_attempts VALUES ($1, 'sign_in', $2, now() - $3::interval, now() + $4::interval)`,
        [addressHash, count, window, blocked],
      );
    const cases = [
      { count: 3, window: "14 minutes", blocked: null, after: 4 },
      { count: 3, window: "15 minutes", blocked: null, after: 1 },
      { count: 5, window: "1 minute", blocked: "-1 second", after: 1 },
      { count: 5, window: "1 hour", blocked: "1 minute", after: 5 },
      // A block holds while it is no further ahead than twice its length.
      { count: 5, window: "0 seconds", blocked: "29 minutes", after: 5 },
      { count: 5, window: "0 seconds", blocked: "31 minutes", after: 1 },
      // The clock went back: neither an hour-ahead block nor such a window holds.
      { count: 5, window: "-1 hour", blocked: "1 hour", after: 1 },
      { count: 3, window: "-1 hour", blocked: null, after: 1 },
    ];
    for (const { count, window, blocked, after } of cases) {
      const addressHash = hash();
      await set(addressHash, count, window, blocked);
      await unit((uow) => attempts.countSignIn(uow.tx, addressHash));
      expect((await counter(addressHash)).failure_count, `${count} ${window} ${blocked}`).toBe(after);
    }
  });

  it("takes back one count in its own window only, unblocking below five", async () => {
    const addressHash = hash();
    const answers = [];
    for (let i = 0; i < 5; i += 1) answers.push(await unit((uow) => attempts.countSignIn(uow.tx, addressHash)));
    const [last] = answers.slice(-1);
    if (!last.allowed) throw new Error("the fifth is compared");
    await unit((uow) => attempts.takeBackSignIn(uow.tx, addressHash, last.window));
    expect(await counter(addressHash)).toMatchObject({ failure_count: 4, blocked_until: null });

    await unit(async (uow) => {
      await attempts.clearCounters(uow.tx, addressHash, ["sign_in"], await users.readNow(uow));
      await attempts.countSignIn(uow.tx, addressHash);
    });
    await unit((uow) => attempts.takeBackSignIn(uow.tx, addressHash, last.window));
    expect((await counter(addressHash)).failure_count).toBe(1);
  });

  it("takes back no lower than zero, and keeps the block of a count still at five", async () => {
    const window = new Date(Date.now() - 60_000);
    const blockedUntil = new Date(Date.now() + 60_000);
    for (const [count, after, blocked] of [
      [6, 5, blockedUntil],
      [0, 0, null],
    ] as const) {
      const addressHash = hash();
      await owner("INSERT INTO identity.sign_in_attempts VALUES ($1, 'sign_in', $2, $3, $4)", [addressHash, count, window, blocked]);
      await unit((uow) => attempts.takeBackSignIn(uow.tx, addressHash, window.toISOString()));
      expect(await counter(addressHash)).toMatchObject({ failure_count: after, blocked_until: blocked });
    }
  });

  it("lets exactly five of ten parallel attempts through, for an address and for a user", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId);
    const addressHash = hash();
    for (const count of [
      (uow: UnitOfWork) => attempts.countSignIn(uow.tx, addressHash),
      (uow: UnitOfWork) => credentials.countReentry(uow, userId),
    ]) {
      const answers = await Promise.all(Array.from({ length: 10 }, () => inUnit(companyId, count)));
      expect(answers.filter((answer) => answer.allowed)).toHaveLength(5);
      expect(answers.filter((answer) => answer.allowed && answer.newlyBlocked)).toHaveLength(1);
    }
    expect((await counter(addressHash)).failure_count).toBe(5);
  });

  it("locks and saves a link counter as countLinkRequest decides", async () => {
    const addressHash = hash();
    const request = () =>
      unit(async (uow) => {
        const now = await users.readNow(uow);
        const decision = countLinkRequest(await attempts.lockLinkCounter(uow.tx, addressHash, "reset"), now);
        if (decision.allowed) await attempts.saveLinkCounter(uow.tx, addressHash, "reset", decision.counter);
        return decision.allowed;
      });
    expect(await request()).toBe(true);
    expect(await request()).toBe(false);
    expect((await counter(addressHash, "reset")).failure_count).toBe(1);
    await unit(async (uow) =>
      attempts.clearCounters(uow.tx, addressHash, ["two_factor", "reset"], await users.readNow(uow)),
    );
    expect(await counter(addressHash, "reset")).toMatchObject({ failure_count: 0, blocked_until: null });
    expect(await counter(addressHash, "two_factor")).toBeUndefined();
  });

  it("counts, takes back and clears a user's reentry", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId);
    const count = () => inUnit(companyId, (uow) => credentials.countReentry(uow, userId));
    const stored = async () =>
      (await owner("SELECT reentry_count AS n, reentry_blocked_until AS until FROM identity.credentials WHERE user_id = $1", [userId]))[0];
    const answers = [];
    for (let i = 0; i < 5; i += 1) answers.push(await count());
    expect(answers.map((a) => a.allowed && a.newlyBlocked)).toEqual([false, false, false, false, true]);
    expect(await count()).toEqual({ allowed: false, blockedUntil: (await stored()).until });
    const [last] = answers.slice(-1);
    if (!last.allowed) throw new Error("the fifth is compared");
    await inUnit(companyId, (uow) => credentials.takeBackReentry(uow, userId, last.window));
    expect(await stored()).toEqual({ n: 4, until: null });
    await inUnit(companyId, async (uow) => credentials.clearReentry(uow, userId, await users.readNow(uow)));
    expect(await stored()).toEqual({ n: 0, until: null });
    await expect(inUnit(companyId, (uow) => credentials.countReentry(uow, randomUUID()))).rejects.toThrow();
  });

  it("records sends and failures, trims what is old, and refunds exactly the challenge's send", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId);
    await owner(
      `UPDATE identity.credentials SET email_code_sends = ARRAY[now() - interval '25 hours', now() - interval '23 hours'],
         email_code_failures = ARRAY[now() - interval '31 days', now() - interval '29 days'] WHERE user_id = $1`,
      [userId],
    );
    const challengeId = randomUUID();
    const record = () => inUnit(companyId, (uow) => credentials.lockCredential(uow, userId));
    await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      await twoFactor.insertChallenge(uow, {
        challengeId, userId, tokenHash: hash(), method: "email", passwordCheckedAt: now, code: sealed(22),
      });
      await credentials.recordEmailSend(uow, userId, now);
      await credentials.addEmailFailure(uow, userId, now);
    });
    const after = await record();
    expect(after?.sends).toHaveLength(2);
    expect(after?.failures).toHaveLength(2);
    expect(after?.lastSendAt).toBeInstanceOf(Date);

    await inUnit(companyId, async (uow) =>
      credentials.refundEmailSend(uow, userId, challengeId, await users.readNow(uow)),
    );
    const refunded = await record();
    expect(refunded?.sends).toHaveLength(1);
    expect(refunded?.refunds).toHaveLength(1);
    expect(refunded?.lastSendAt).toEqual(after?.lastSendAt);

    await owner(
      "UPDATE identity.credentials SET email_code_failures = ARRAY[now() + interval '31 days', now() + interval '1 second'] WHERE user_id = $1",
      [userId],
    );
    await inUnit(companyId, async (uow) => credentials.addEmailFailure(uow, userId, await users.readNow(uow)));
    expect((await record())?.failures).toHaveLength(2);

    await inUnit(companyId, (uow) => credentials.clearEmailRecords(uow, userId));
    expect(await record()).toEqual({ sends: [], lastSendAt: null, failures: [], refunds: [] });
    expect(await inUnit(companyId, (uow) => credentials.lockCredential(uow, randomUUID()))).toBeNull();
  });
});

describe("two-factor storage", () => {
  it("holds a pending secret, confirms it, accepts a step once, reseals and clears", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId, "ceo");
    const first = sealed();
    const next = sealed();
    await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      expect(await twoFactor.lockAuthenticator(uow, userId)).toBeNull();
      await twoFactor.savePendingSecret(uow, userId, sealed(), false, now);
      await twoFactor.savePendingSecret(uow, userId, first, true, now);
      expect(await twoFactor.lockAuthenticator(uow, userId)).toEqual({
        secret: null, confirmedAt: null, pending: first, pendingCreatedAt: now, pendingFromRecovery: true,
        changesHeldUntil: null, failures: [],
      });
      const heldUntil = later(DAY, now);
      await twoFactor.confirmSecret(uow, userId, { step: 100, holdUntil: heldUntil, now });
      expect(await twoFactor.lockAuthenticator(uow, userId)).toMatchObject({
        secret: first, confirmedAt: now, pending: null, pendingCreatedAt: null, pendingFromRecovery: null,
        changesHeldUntil: heldUntil,
      });
      expect(await twoFactor.acceptStep(uow, userId, 100)).toBe(false);
      expect(await twoFactor.acceptStep(uow, userId, 101)).toBe(true);
      expect(await twoFactor.acceptStep(uow, userId, 99)).toBe(false);
      await twoFactor.addCodeFailure(uow, userId, later(-31 * DAY, now));
      await twoFactor.addCodeFailure(uow, userId, now);
      expect((await twoFactor.lockAuthenticator(uow, userId))?.failures).toEqual([now]);
      await twoFactor.resealSecret(uow, userId, { ...next, keyId: "k2" }, now);
      await twoFactor.savePendingSecret(uow, userId, sealed(), false, now);
      expect(await twoFactor.listKeyUses(uow)).toEqual([
        { userId, keyId: "k2" },
        { userId, keyId: "k1" },
      ]);
      await twoFactor.clearAuthenticator(uow, userId, now);
      expect(await twoFactor.lockAuthenticator(uow, userId)).toEqual({
        secret: null, confirmedAt: null, pending: null, pendingCreatedAt: null, pendingFromRecovery: null,
        changesHeldUntil: heldUntil, failures: [],
      });
      expect(await twoFactor.listKeyUses(uow)).toEqual([]);
    });
  });

  it("never shortens a hold when a secret is confirmed", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId, "ceo");
    await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      const confirm = async (holdUntil: Date | null, step: number) => {
        await twoFactor.savePendingSecret(uow, userId, sealed(), false, now);
        await twoFactor.confirmSecret(uow, userId, { step, holdUntil, now });
        return (await twoFactor.lockAuthenticator(uow, userId))?.changesHeldUntil;
      };
      expect(await confirm(null, 1)).toBeNull();
      expect(await confirm(later(DAY, now), 2)).toEqual(later(DAY, now));
      expect(await confirm(null, 3)).toEqual(later(DAY, now));
      expect(await confirm(later(DAY / 2, now), 4)).toEqual(later(DAY, now));
      expect(await confirm(later(2 * DAY, now), 5)).toEqual(later(2 * DAY, now));
    });
  });

  it("uses a recovery code once and revokes the rest", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId, "pm");
    const codes = [hash(), hash(), hash()];
    await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      await twoFactor.insertRecoveryCodes(uow, userId, codes);
      expect(await twoFactor.useRecoveryCode(uow, userId, codes[0], now)).toBe(true);
      expect(await twoFactor.useRecoveryCode(uow, userId, codes[0], now)).toBe(false);
      expect(await twoFactor.countRecoveryCodes(uow, userId)).toBe(2);
      await twoFactor.revokeRecoveryCodes(uow, userId, now);
      expect(await twoFactor.countRecoveryCodes(uow, userId)).toBe(0);
      expect(await twoFactor.useRecoveryCode(uow, userId, codes[1], now)).toBe(false);
    });
  });

  it("gives a challenge the user's two times to the microsecond", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId, "ceo");
    const tokenHash = hash();
    await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      await twoFactor.savePendingSecret(uow, userId, sealed(), false, now);
      await twoFactor.confirmSecret(uow, userId, { step: 1, holdUntil: null, now });
    });
    await owner("UPDATE identity.credentials SET password_set_at = '2027-01-02 03:04:05.123456+00' WHERE user_id = $1", [userId]);
    await owner("UPDATE identity.authenticators SET confirmed_at = '2027-01-02 03:04:05.654321+00' WHERE user_id = $1", [userId]);
    await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      await twoFactor.insertChallenge(uow, {
        challengeId: randomUUID(), userId, tokenHash, method: "app", passwordCheckedAt: now, code: null,
      });
      // And two readings through JavaScript agree, which is how §4 compares them.
      const challenge = await twoFactor.findChallenge(uow, tokenHash);
      const facts = await users.readSignInFacts(uow, userId);
      expect([challenge?.passwordSetAt, challenge?.enrolledAt]).toEqual([facts?.passwordSetAt, facts?.confirmedAt]);
    });
    const [row] = await owner<{ password: string; enrolled: string }>(
      `SELECT to_char(password_set_at AT TIME ZONE 'UTC', 'SS.US') AS password,
              to_char(enrolled_at AT TIME ZONE 'UTC', 'SS.US') AS enrolled
         FROM identity.sign_in_challenges WHERE token_hash = $1`,
      [tokenHash],
    );
    expect(row).toEqual({ password: "05.123456", enrolled: "05.654321" });
  });

  it("makes, finds, counts on and ends challenges", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId, "ceo");
    const tokenHash = hash();
    const challengeId = randomUUID();
    await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      await twoFactor.savePendingSecret(uow, userId, sealed(), false, now);
      await twoFactor.confirmSecret(uow, userId, { step: 1, holdUntil: null, now });
      const app = { userId, method: "app" as const, passwordCheckedAt: now, code: null };
      await twoFactor.insertChallenge(uow, { ...app, challengeId, tokenHash });
      const found = await twoFactor.findChallenge(uow, tokenHash);
      expect(found).toMatchObject({ challengeId, userId, method: "app", enrolledAt: now, code: null, endedAt: null });
      expect(await twoFactor.addRecoveryFailure(uow, challengeId)).toBe(1);
      expect(await twoFactor.addRecoveryFailure(uow, challengeId)).toBe(2);
      expect(await twoFactor.endChallenge(uow, challengeId, now)).toBe(true);
      expect(await twoFactor.endChallenge(uow, challengeId, now)).toBe(false);

      const code = sealed(22);
      const emailHash = hash();
      await twoFactor.insertChallenge(uow, { ...app, challengeId: randomUUID(), tokenHash: emailHash, method: "email", code });
      expect(await twoFactor.findChallenge(uow, emailHash)).toMatchObject({ code, enrolledAt: null });
      await twoFactor.insertChallenge(uow, { ...app, challengeId: randomUUID(), tokenHash: hash() });
      // At 20 minutes the app challenge is dead, while the e-mail one can still be asked again.
      expect(await twoFactor.endUserChallenges(uow, userId, later(20 * 60_000, now))).toBe(1);
      expect(await twoFactor.endUserChallenges(uow, userId, now)).toBe(1);
    });
  });
});

describe("sessions and links", () => {
  async function newSession(uow: UnitOfWork, userId: string, lifecycleVersion = 1) {
    const now = await users.readNow(uow);
    const made = await sessions.insertSession(uow, {
      userId, lifecycleVersion, absoluteExpiresAt: later(30 * DAY, now), mayReplaceAuthenticator: true,
    });
    const tokenHash = hash();
    await sessions.insertRefreshToken(uow, made.sessionId, tokenHash, later(7 * DAY, now));
    return { ...made, tokenHash, now };
  }

  it("makes a session, rotates its token once and revokes it once", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId, "pm");
    await inUnit(companyId, async (uow) => {
      const { sessionId, tokenHash, now, createdAt } = await newSession(uow, userId, 4);
      expect(await sessions.readSession(uow, userId, sessionId)).toEqual({ createdAt: expect.any(Date), mayReplaceAuthenticator: true });
      expect(createdAt).toBeInstanceOf(Date);
      await sessions.withdrawReplacementRight(uow, sessionId);
      expect((await sessions.readSession(uow, userId, sessionId))?.mayReplaceAuthenticator).toBe(false);
      await sessions.lockSession(uow, sessionId);
      const found = await sessions.findRefreshToken(uow, tokenHash);
      expect(found).toMatchObject({ sessionId, userId, rotatedAt: null, sessionRevokedAt: null, lifecycleVersion: 4 });
      expect(await sessions.listLiveSessions(uow, userId, now)).toEqual([{ sessionId, tokenIssuedAt: expect.any(Date) }]);
      expect(await sessions.rotateRefreshToken(uow, found!.tokenId, now)).toBe(true);
      expect(await sessions.rotateRefreshToken(uow, found!.tokenId, now)).toBe(false);
      expect(await sessions.readAuthority(uow, userId, sessionId)).toEqual({
        status: "active", role: "pm", sessionLive: true, lifecycleVersion: 4,
      });
      expect(await sessions.revokeSession(uow, sessionId, "logout", now)).toBe(true);
      expect(await sessions.revokeSession(uow, sessionId, "logout", now)).toBe(false);
      expect((await sessions.readAuthority(uow, userId, sessionId))?.sessionLive).toBe(false);
      expect(await sessions.readAuthority(uow, userId, randomUUID())).toMatchObject({ sessionLive: false, lifecycleVersion: null });
      expect(await sessions.readAuthority(uow, randomUUID(), sessionId)).toBeNull();
    });
  });

  it("never gives one user another's session", async () => {
    const companyId = await company();
    const [a, b] = [await newUser(companyId), await newUser(companyId)];
    await inUnit(companyId, async (uow) => {
      const { sessionId } = await newSession(uow, a.userId);
      expect(await sessions.readAuthority(uow, b.userId, sessionId)).toMatchObject({ sessionLive: false, lifecycleVersion: null });
    });
  });

  it("treats a session past its absolute expiry as ended", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId);
    await inUnit(companyId, async (uow) => {
      const { sessionId } = await sessions.insertSession(uow, {
        userId, lifecycleVersion: 1, absoluteExpiresAt: later(1, await users.readNow(uow)), mayReplaceAuthenticator: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      const now = await users.readNow(uow);
      expect(await sessions.readAuthority(uow, userId, sessionId)).toMatchObject({ sessionLive: false });
      expect(await sessions.listLiveSessions(uow, userId, now)).toEqual([]);
      expect(await sessions.revokeUserSessions(uow, userId, "revoke_all", now)).toBe(0);
    });
  });

  it("sets activated_at with the first password and keeps it for a later one", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId, "worker", false);
    await inUnit(companyId, async (uow) => {
      const activatedAt = async () => (await users.findUser(uow, userId))?.activatedAt;
      const first = await users.readNow(uow);
      await users.activateUser(uow, userId, first);
      expect(await activatedAt()).toEqual(first);
      await users.deactivateUser(uow, userId, first);
      await users.reactivateUser(uow, userId);
      await users.activateUser(uow, userId, later(DAY, first));
      expect(await activatedAt()).toEqual(first);
    });
  });

  it("revokes a user's sessions but the one excepted", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId);
    await inUnit(companyId, async (uow) => {
      const kept = await newSession(uow, userId);
      await newSession(uow, userId);
      await newSession(uow, userId);
      const now = await users.readNow(uow);
      expect(await sessions.revokeUserSessions(uow, userId, "two_factor_changed", now, { exceptSessionId: kept.sessionId })).toBe(2);
      expect(await sessions.revokeUserSessions(uow, userId, "revoke_all", now)).toBe(1);
      expect(await sessions.revokeUserSessions(uow, userId, "revoke_all", now)).toBe(0);
    });
  });

  it("revokes, as ledger_worker, only the sessions of an older lifecycle version", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId);
    const made = await inUnit(companyId, async (uow) => [await newSession(uow, userId, 1), await newSession(uow, userId, 3)]);
    const revoke = () =>
      inUnit(
        companyId,
        async (uow) => sessions.revokeStaleSessions(uow, 3, "tenant_suspended", await users.readNow(uow)),
        workerRunner,
      );
    expect(await revoke()).toBe(1);
    expect(await revoke()).toBe(0);
    await inUnit(companyId, async (uow) => {
      expect((await sessions.readAuthority(uow, userId, made[1].sessionId))?.sessionLive).toBe(true);
    });
  });

  it("writes a link, uses it once, and expires it after the purpose's lifetime", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId, "ceo");
    const [tokenHash, addressHash] = [hash(), hash()];
    await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      await links.insertLinkToken(uow, { userId, purpose: "invitation", tokenHash, addressHash });
      const found = await links.findLinkToken(uow, tokenHash);
      expect(found).toMatchObject({ userId, purpose: "invitation", addressHash, usedAt: null, supersededAt: null });
      expect(found!.expiresAt.getTime() - now.getTime()).toBeGreaterThan(71 * 3_600_000);
      expect(await links.markLinkUsed(uow, found!.tokenId, now)).toBe(true);
      expect(await links.markLinkUsed(uow, found!.tokenId, now)).toBe(false);
      expect(await links.findLinkToken(uow, hash())).toBeNull();
    });
  });

  it("reads the recipient, supersedes password links and writes the new one as ledger_worker", async () => {
    const companyId = await company();
    const { userId, email } = await newUser(companyId, "pm");
    const [setUp, older, newer] = [hash(), hash(), hash()];
    const link = (tokenHash: Buffer, purpose: "reset" | "two_factor") => ({ userId, purpose, tokenHash, addressHash: hash() });
    await inUnit(
      companyId,
      async (uow) => {
        expect(await users.readRecipient(uow, userId)).toEqual({ status: "active", role: "pm", email: email.value });
        await links.insertLinkToken(uow, link(setUp, "two_factor"));
        await links.insertLinkToken(uow, link(older, "reset"));
        await links.supersedeLinks(uow, userId, "password", await users.readNow(uow));
        await links.insertLinkToken(uow, link(newer, "reset"));
      },
      workerRunner,
    );
    await inUnit(companyId, async (uow) => {
      expect((await links.findLinkToken(uow, older))?.supersededAt).toBeInstanceOf(Date);
      expect((await links.findLinkToken(uow, newer))?.supersededAt).toBeNull();
      expect((await links.findLinkToken(uow, setUp))?.supersededAt).toBeNull();
      await links.supersedeLinks(uow, userId, "two_factor", await users.readNow(uow));
      expect((await links.findLinkToken(uow, setUp))?.supersededAt).toBeInstanceOf(Date);
      expect((await links.findLinkToken(uow, newer))?.supersededAt).toBeNull();
      await links.supersedeLinks(uow, userId, "all", await users.readNow(uow));
      expect((await links.findLinkToken(uow, newer))?.supersededAt).toBeInstanceOf(Date);
    });
  });
});

describe("ending a user's challenges (§3.4)", () => {
  it("ends those that could still be used and scans no further back than that", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId);
    const ids = { app: randomUUID(), appExpired: randomUUID(), mail: randomUUID(), mailOld: randomUUID(), ended: randomUUID() };
    // Minutes ago: when the password was compared, and when the challenge expires.
    const add = (challengeId: string, method: "app" | "email", checked: number, expired: number) =>
      owner(
        `INSERT INTO identity.sign_in_challenges (challenge_id, company_id, user_id, token_hash, method, password_set_at,
            enrolled_at, password_checked_at, code_box, code_nonce, code_key_id, expires_at)
          SELECT $1, $2, $3, $4, $5::text, now(), CASE WHEN $5::text = 'app' THEN now() END, now() - make_interval(mins => $6),
            CASE WHEN $5::text = 'email' THEN $7::bytea END, CASE WHEN $5::text = 'email' THEN $8::bytea END,
            CASE WHEN $5::text = 'email' THEN 'k1' END, now() - make_interval(mins => $9)`,
        [challengeId, companyId, userId, hash(), method, checked, sealed().ciphertext, sealed().nonce, expired],
      );
    await add(ids.app, "app", 1, -4);
    await add(ids.appExpired, "app", 10, 5);
    await add(ids.mail, "email", 29, 19);
    await add(ids.mailOld, "email", 30, 20);
    await add(ids.ended, "app", 1, -4);
    const endedAt = new Date(Date.now() - 30_000);
    await owner("UPDATE identity.sign_in_challenges SET ended_at = $2 WHERE challenge_id = $1", [ids.ended, endedAt.toISOString()]);
    const statements = await statementsDuring(() =>
      inUnit(companyId, async (uow) => twoFactor.endUserChallenges(uow, userId, await users.readNow(uow))),
    );
    const rows = await owner<{ challenge_id: string; ended_at: Date }>(
      "SELECT challenge_id, ended_at FROM identity.sign_in_challenges WHERE user_id = $1 AND ended_at IS NOT NULL",
      [userId],
    );
    expect(rows.map((row) => row.challenge_id).sort()).toEqual([ids.app, ids.mail, ids.ended].sort());
    // One that had already ended keeps the time it ended.
    expect(rows.find((row) => row.challenge_id === ids.ended)?.ended_at).toEqual(endedAt);

    const scan = statements.find((s) => s.text.startsWith("select") && s.text.endsWith("for no key update"))!;
    const plan = await pools.app.withClient(async (client) => {
      // A table this small would be read whole otherwise.
      await client.query("SET enable_seqscan = off");
      try {
        const { rows } = await client.query(`EXPLAIN (COSTS OFF) ${scan.text}`, scan.values);
        return (rows as Record<string, string>[]).map((row) => row["QUERY PLAN"]).join("\n");
      } finally {
        await client.query("RESET enable_seqscan");
      }
    });
    expect(plan).toMatch(/Index Cond: .*expires_at >/);
  });
});

describe("another company", () => {
  it("can neither read nor change this company's rows", async () => {
    const companyId = await company();
    const { userId } = await newUser(companyId, "ceo");
    const [challengeHash, linkHash, codeHash] = [hash(), hash(), hash()];
    const challengeId = randomUUID();
    const sessionId = await inUnit(companyId, async (uow) => {
      const now = await users.readNow(uow);
      await twoFactor.savePendingSecret(uow, userId, sealed(), false, now);
      await twoFactor.confirmSecret(uow, userId, { step: 1, holdUntil: null, now });
      // One still pending, or the other company's confirmSecret would be refused for that alone.
      await twoFactor.savePendingSecret(uow, userId, sealed(), false, now);
      await twoFactor.insertRecoveryCodes(uow, userId, [codeHash]);
      await twoFactor.insertChallenge(uow, {
        challengeId, userId, tokenHash: challengeHash, method: "app", passwordCheckedAt: now, code: null,
      });
      await links.insertLinkToken(uow, { userId, purpose: "reset", tokenHash: linkHash, addressHash: hash() });
      return (await sessions.insertSession(uow, {
        userId, lifecycleVersion: 1, absoluteExpiresAt: later(DAY, now), mayReplaceAuthenticator: true,
      })).sessionId;
    });
    const snapshot = () =>
      owner(
        `SELECT to_jsonb(u) AS u, to_jsonb(r) AS r, to_jsonb(c) AS c, to_jsonb(a) AS a, to_jsonb(k) AS k,
                to_jsonb(h) AS h, to_jsonb(s) AS s, to_jsonb(p) AS p
           FROM identity.users u
           JOIN identity.user_roles r USING (user_id)
           JOIN identity.credentials c USING (user_id)
           JOIN identity.authenticators a USING (user_id)
           JOIN identity.recovery_codes k USING (user_id)
           JOIN identity.sign_in_challenges h USING (user_id)
           JOIN identity.sessions s USING (user_id)
           JOIN identity.password_tokens p USING (user_id)
          WHERE u.user_id = $1`,
        [userId],
      );
    const before = await snapshot();
    expect(before).toHaveLength(1);

    await inUnit(await company(), async (uow) => {
      const now = await users.readNow(uow);
      expect(await users.lockUsers(uow, [userId])).toEqual([]);
      expect(await users.findUser(uow, userId)).toBeNull();
      expect(await users.listUsers(uow, null, 10)).toEqual([]);
      expect(await users.readRecipient(uow, userId)).toBeNull();
      expect(await users.listAddressChanges(uow, userId)).toEqual([]);
      expect(await credentials.lockCredential(uow, userId)).toBeNull();
      await credentials.clearPassword(uow, userId);
      await credentials.clearReentry(uow, userId, now);
      await credentials.clearEmailRecords(uow, userId);
      expect(await twoFactor.lockAuthenticator(uow, userId)).toBeNull();
      await twoFactor.clearAuthenticator(uow, userId, now);
      expect(await twoFactor.useRecoveryCode(uow, userId, codeHash, now)).toBe(false);
      await twoFactor.revokeRecoveryCodes(uow, userId, now);
      expect(await twoFactor.findChallenge(uow, challengeHash)).toBeNull();
      expect(await twoFactor.endChallenge(uow, challengeId, now)).toBe(false);
      expect(await twoFactor.endUserChallenges(uow, userId, now)).toBe(0);
      expect(await sessions.readSession(uow, userId, sessionId)).toBeNull();
      expect(await sessions.revokeSession(uow, sessionId, "logout", now)).toBe(false);
      expect(await sessions.revokeUserSessions(uow, userId, "logout", now)).toBe(0);
      expect(await sessions.readAuthority(uow, userId, sessionId)).toBeNull();
      expect(await links.findLinkToken(uow, linkHash)).toBeNull();
      await links.supersedeLinks(uow, userId, "all", now);
    });
    // What writes exactly one row refuses; each in its own unit, since the refusal ends it.
    const otherCompany = await company();
    const writes: ((uow: UnitOfWork, now: Date) => Promise<unknown>)[] = [
      (uow, now) => credentials.savePassword(uow, userId, passwordHash(), now),
      (uow, now) => twoFactor.savePendingSecret(uow, userId, sealed(), true, now),
      (uow, now) => twoFactor.confirmSecret(uow, userId, { step: 1, holdUntil: null, now }),
      (uow, now) => twoFactor.addCodeFailure(uow, userId, now),
      (uow) => users.saveRole(uow, userId, "worker"),
      (uow) => users.changeAddress(uow, userId, address()),
      (uow, now) => users.deactivateUser(uow, userId, now),
      (uow, now) => users.releaseAddress(uow, userId, now),
      (uow, now) => credentials.recordEmailSend(uow, userId, now),
    ];
    for (const write of writes) {
      await expect(inUnit(otherCompany, async (uow) => write(uow, await users.readNow(uow)))).rejects.toThrow();
    }
    expect(await inUnit(otherCompany, (uow) => twoFactor.acceptStep(uow, userId, 5))).toBe(false);
    expect(await snapshot()).toEqual(before);
  });
});
